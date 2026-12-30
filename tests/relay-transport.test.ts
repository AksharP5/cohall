import { testDevice } from "../apps/relay/src/test-fixtures.ts"
import { startRelay, stop } from "../apps/relay/src/test-process.ts"
import { exchangePairing, RelayClient } from "../packages/client/src/index.ts"
import {
  BotId,
  Device,
  makeDeviceId,
  maxSocketPayloadBytes,
  PairingCredential,
} from "../packages/protocol/src/index.ts"
import { Effect, Schema } from "effect"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { get } from "node:http"
import { connect } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { WebSocket } from "ws"

it("rejects duplicate credentials and limits pairing requests by UTF-8 bytes", async ({
  onTestFinished,
}) => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-http-"))
  const token = "http-owner".padEnd(64, "0")
  const { relay, baseUrl } = await startRelay(directory, token)
  onTestFinished(async () => {
    await stop(relay)
    await rm(directory, { recursive: true, force: true })
  })

  // Node normally keeps just the first Authorization value.
  const status = await new Promise<number | undefined>((resolve, reject) => {
    const headers = [
      "Host",
      "localhost",
      "Authorization",
      `Bearer ${token}`,
      "Authorization",
      "Bearer other",
    ]
    get(`${baseUrl}/api/auth/sessions`, { headers }, (response) => {
      response.resume()
      resolve(response.statusCode)
    }).on("error", reject)
  })
  expect(status).toBe(401)

  const post = (body: BodyInit) =>
    fetch(`${baseUrl}/api/auth/pairings`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body,
    })
  const pairing = await post('\uFEFF{"label":"Zürich","roles":["client"]}')
  expect(pairing.status).toBe(201)
  expect(pairing.headers.get("cache-control")).toBe("no-store")
  expect(pairing.headers.get("x-content-type-options")).toBe("nosniff")
  expect(pairing.headers.get("content-type")).toBe("application/json")
  const invite = Schema.decodeUnknownSync(PairingCredential)(await pairing.json())
  const { credentials } = await Effect.runPromise(exchangePairing(baseUrl, { token: invite.token }))
  expect(credentials[0]?.session.label).toBe("Zürich")
  // Some proxies forward a body in chunks, without its size.
  const pair = (body: string) => {
    const chunked = { method: "POST", body: new Blob([body]).stream(), duplex: "half" }
    return fetch(`${baseUrl}/api/auth/pair`, chunked)
  }
  const second = Schema.decodeUnknownSync(PairingCredential)(
    await (await post('{"label":"Proxy","roles":["client"]}')).json(),
  )
  expect((await pair(JSON.stringify({ token: second.token }))).status).toBe(201)
  expect((await pair("x".repeat(65 * 1024))).status).toBe(413)
  const malformed = Buffer.from('{"label":"Zürich","roles":["client"]}', "latin1")
  expect((await post(malformed)).status).toBe(400)
  expect((await post("{")).status).toBe(400)
  expect((await post("ü".repeat(131_073))).status).toBe(413)
})

it("lets a worker connect while strangers hold every connection open", async ({
  onTestFinished,
}) => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-idle-sockets-"))
  const token = "idle-owner".padEnd(64, "0")
  const { relay, baseUrl, port } = await startRelay(directory, token)
  const strangers = Array.from({ length: 1_024 }, () => connect(port, "127.0.0.1"))
  onTestFinished(async () => {
    for (const stranger of strangers) stranger.destroy()
    await stop(relay)
    await rm(directory, { recursive: true, force: true })
  })
  await Promise.all(
    strangers.map((stranger) => {
      stranger.on("error", () => undefined)
      stranger.write(
        "GET /ws/device HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==\r\n\r\n",
      )
      return once(stranger, "data")
    }),
  )
  const worker = new WebSocket(`${baseUrl.replace("http", "ws")}/ws/device`)
  onTestFinished(() => worker.terminate())
  await once(worker, "open")
  const connected = once(worker, "message", { signal: AbortSignal.timeout(5_000) })
  worker.send(JSON.stringify({ _tag: "Authenticate", token }))
  const [reply] = await connected
  expect(JSON.parse(String(reply))).toMatchObject({ _tag: "Connected" })
})

it("refuses a stranger's large upload before receiving it", async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-upload-"))
  const { relay, port } = await startRelay(directory, "upload-owner".padEnd(64, "0"))
  onTestFinished(async () => {
    await stop(relay)
    await rm(directory, { recursive: true, force: true })
  })
  for (const size of ["Content-Length: 3000000", "Transfer-Encoding: chunked"]) {
    const upload = connect(port, "127.0.0.1")
    onTestFinished(() => void upload.destroy())
    upload.write(
      `POST /api/tasks HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer wrong\r\n${size}\r\n\r\n`,
    )
    const [reply] = await once(upload, "data", { signal: AbortSignal.timeout(2_000) })
    expect(String(reply), size).toMatch(/^HTTP\/1\.1 401 /)
  }
})

it("isolates invalid connections and requeues work when a device connection fails", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-transport-"))
  const token = "\\".repeat(512)
  const { relay, baseUrl, port: relayPort } = await startRelay(directory, token)
  const sockets: Array<WebSocket> = []
  const client = RelayClient.make({ baseUrl, token })
  const openSocket = async () => {
    const socket = new WebSocket(`${baseUrl.replace("http", "ws")}/ws/device`)
    sockets.push(socket)
    await once(socket, "open")
    return socket
  }
  const healthy = async () => {
    expect(relay.exitCode).toBeNull()
    expect((await fetch(`${baseUrl}/api/health`)).ok).toBe(true)
  }
  try {
    await healthy()

    const invalidUpgrade = connect(relayPort, "127.0.0.1")
    let response = ""
    invalidUpgrade.on("data", (chunk) => {
      response += chunk.toString()
    })
    invalidUpgrade.write(
      "GET http://[ HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
    )
    await once(invalidUpgrade, "close")
    expect(response).toMatch(/^HTTP\/1\.1 400 /)
    await healthy()

    const oversized = await openSocket()
    const oversizedClosed = once(oversized, "close")
    oversized.send(Buffer.alloc(maxSocketPayloadBytes + 1))
    await oversizedClosed
    await healthy()

    const device = testDevice({
      name: "transport-device",
    })
    const worker = await openSocket()
    const connected = once(worker, "message", { signal: AbortSignal.timeout(5_000) })
    worker.send(JSON.stringify({ _tag: "Authenticate", token }))
    const [authenticated] = await connected
    expect(JSON.parse(String(authenticated))).toMatchObject({ _tag: "Connected" })
    worker.send(JSON.stringify({ _tag: "DeviceHello", device }))
    await vi.waitFor(async () => {
      expect((await Effect.runPromise(client.devices()))[0]?.status).toBe("online")
    })
    expect((await fetch(`${baseUrl}/api/devices/overview`)).status).toBe(401)
    expect(await Effect.runPromise(client.deviceOverview())).toEqual([
      expect.objectContaining({
        id: device.id,
        queued: 0,
        active: 0,
        needsInput: 0,
        cancelling: 0,
      }),
    ])
    const task = await Effect.runPromise(
      client.createTask({ targetDeviceId: device.id, prompt: "Connection recovery" }),
    )
    expect(task.status).toBe("assigned")
    worker.send(JSON.stringify({ _tag: "TaskAccepted", taskId: task.id }))
    await vi.waitFor(async () => {
      expect((await Effect.runPromise(client.getTask(task.id))).status).toBe("running")
    })
    const workerClosed = once(worker, "close")
    worker.send(Buffer.from([0xff]), { binary: false })
    await workerClosed
    await vi.waitFor(async () => {
      expect((await Effect.runPromise(client.devices()))[0]?.status).toBe("offline")
      expect((await Effect.runPromise(client.getTask(task.id))).status).toBe("queued")
    })
    await healthy()

    const botId = BotId.make("transport-bot")
    const botDevice = Device.make({
      ...device,
      id: makeDeviceId(),
      name: "bot-transport-device",
      providers: ["grok-bot"],
      bots: [{ id: botId, name: "Transport Bot" }],
    })
    const botWorker = await openSocket()
    const botConnected = once(botWorker, "message")
    botWorker.send(JSON.stringify({ _tag: "Authenticate", token }))
    await botConnected
    botWorker.send(JSON.stringify({ _tag: "DeviceHello", device: botDevice }))
    await vi.waitFor(async () => {
      expect(
        (await Effect.runPromise(client.devices())).find(({ id }) => id === botDevice.id)?.status,
      ).toBe("online")
    })
    const uncertain = await Effect.runPromise(
      client.createTask({ targetDeviceId: botDevice.id, botId, prompt: "Acceptance may be lost" }),
    )
    expect(uncertain.status).toBe("assigned")
    const botClosed = once(botWorker, "close")
    botWorker.terminate()
    await botClosed
    await vi.waitFor(async () => {
      expect((await Effect.runPromise(client.getTask(uncertain.id))).status).toBe("queued")
    })
    await expect(Effect.runPromise(client.cancelTask(uncertain.id))).rejects.toMatchObject({
      message:
        "The worker on this bot's computer is too old to cancel a request the bot may have received; upgrade it first",
    })
    const unsent = await Effect.runPromise(
      client.createTask({
        targetDeviceId: botDevice.id,
        botId,
        prompt: "Never sent to an offline worker",
      }),
    )
    expect((await Effect.runPromise(client.cancelTask(unsent.id))).status).toBe("cancelled")
  } finally {
    for (const socket of sockets) socket.terminate()
    await stop(relay)
    await rm(directory, { recursive: true, force: true })
  }
})
