import { testDevice } from "../apps/relay/src/test-fixtures.ts"
import { availablePort, startRelay, stop } from "./relay-fixture.ts"
import { RelayClient } from "../packages/client/src/index.ts"
import {
  BotId,
  Device,
  makeDeviceId,
  maxSocketPayloadBytes,
} from "../packages/protocol/src/index.ts"
import { Effect } from "effect"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { connect } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { WebSocket } from "ws"

it("isolates invalid connections and requeues work when a device connection fails", async () => {
  const relayPort = await availablePort()
  const directory = await mkdtemp(join(tmpdir(), "cohall-transport-"))
  const token = "\\".repeat(512)
  const baseUrl = `http://127.0.0.1:${relayPort}`
  const relay = startRelay(directory, relayPort, token)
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
    await vi.waitFor(healthy, { timeout: 10_000 })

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
