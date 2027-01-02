import { Database } from "../apps/relay/src/database.ts"
import { testDevice } from "../apps/relay/src/test-fixtures.ts"
import { relayTimerArgs, startRelay, stop } from "../apps/relay/src/test-process.ts"
import { RelayClient } from "../packages/client/src/index.ts"
import { Effect } from "effect"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { connect } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, type TestContext, vi } from "vitest"
import { WebSocket } from "ws"

const listeningRelay = async (
  onTestFinished: TestContext["onTestFinished"],
  options?: {
    readonly onError?: (chunk: string) => void
    readonly timers?: Readonly<Record<number, number>>
  },
) => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-relay-disconnects-"))
  const token = "relay-disconnects-owner-token".padEnd(64, "0")
  const { relay, baseUrl, port } = await startRelay(directory, token, {
    ...(options?.onError === undefined ? {} : { onError: options.onError }),
    ...(options?.timers === undefined ? {} : { args: relayTimerArgs(options.timers) }),
  })
  onTestFinished(async () => {
    await stop(relay)
    await rm(directory, { recursive: true, force: true })
  })
  return { baseUrl, token, directory, port, relay }
}

const connectedRelay = async (
  onTestFinished: TestContext["onTestFinished"],
  options?: {
    readonly onError?: (chunk: string) => void
    readonly timers?: Readonly<Record<number, number>>
  },
) => {
  const { baseUrl, token, directory, port, relay } = await listeningRelay(onTestFinished, options)
  const client = RelayClient.make({ baseUrl, token })
  const device = testDevice()
  const worker = new WebSocket(`${baseUrl.replace("http", "ws")}/ws/device`)
  onTestFinished(() => worker.terminate())
  await once(worker, "open")
  const connected = once(worker, "message")
  worker.send(JSON.stringify({ _tag: "Authenticate", token }))
  await connected
  worker.send(JSON.stringify({ _tag: "DeviceHello", device }))
  await vi.waitFor(async () =>
    expect(await Effect.runPromise(client.devices())).toMatchObject([{ status: "online" }]),
  )
  return { client, device, directory, port, relay, worker }
}

it.concurrent("records connected workers as offline and requeues their tasks before the relay exits", async ({
  onTestFinished,
}) => {
  const { client, device, directory, relay } = await connectedRelay(onTestFinished)
  await Effect.runPromise(client.createTask({ prompt: "Still running", targetDeviceId: device.id }))
  const exited = once(relay, "exit", { signal: AbortSignal.timeout(5_000) })
  relay.kill("SIGTERM")
  await exited

  const database = new Database(join(directory, "cohall.db"))
  onTestFinished(() => database.close())
  expect(database.query("SELECT status FROM devices").get()).toEqual({ status: "offline" })
  expect(database.query("SELECT status FROM tasks").get()).toEqual({ status: "queued" })
})

it.concurrent("stops within seconds while a worker sleeps and another connection stays silent", async ({
  onTestFinished,
}) => {
  const { port, relay, worker } = await connectedRelay(onTestFinished, {
    timers: { 2_000: 150 },
  })
  // A paused socket never answers the relay's close, like a laptop with its lid shut.
  worker.pause()
  const silent = connect(port, "127.0.0.1")
  onTestFinished(() => {
    silent.destroy()
  })
  await once(silent, "connect")

  const exited = once(relay, "exit", { signal: AbortSignal.timeout(10_000) })
  relay.kill("SIGTERM")
  expect(await exited).toEqual([0, null])
})

it.concurrent("records a departed worker as offline once storage recovers", async ({
  onTestFinished,
}) => {
  let errors = ""
  const { client, device, directory, worker } = await connectedRelay(onTestFinished, {
    onError: (chunk) => {
      errors += chunk
    },
    timers: { 5_000: 250 },
  })
  const task = await Effect.runPromise(
    client.createTask({ prompt: "Interrupted", targetDeviceId: device.id }),
  )
  const database = new Database(join(directory, "cohall.db"))
  onTestFinished(() => database.close())
  database.exec(`CREATE TRIGGER disk_full BEFORE UPDATE ON tasks BEGIN
    SELECT RAISE(FAIL, 'injected full disk');
  END`)
  const closed = once(worker, "close")
  worker.close()
  await closed
  await vi.waitFor(() => expect(errors).toContain("injected full disk"), { timeout: 5_000 })
  expect((await Effect.runPromise(client.getTask(task.id))).status).toBe("assigned")
  database.exec("DROP TRIGGER disk_full")

  await vi.waitFor(
    async () =>
      expect(await Effect.runPromise(client.devices())).toMatchObject([{ status: "offline" }]),
    { timeout: 10_000 },
  )
  expect((await Effect.runPromise(client.getTask(task.id))).status).toBe("queued")
})

it.concurrent("closes an authenticated connection that never registers a device", async ({
  onTestFinished,
}) => {
  const { baseUrl, token } = await listeningRelay(onTestFinished, { timers: { 5_000: 250 } })
  const socket = new WebSocket(baseUrl.replace("http", "ws") + "/ws/device")
  onTestFinished(() => socket.terminate())
  await once(socket, "open")
  const connected = once(socket, "message")
  const closed = once(socket, "close")
  socket.send(JSON.stringify({ _tag: "Authenticate", token }))
  expect(JSON.parse(String((await connected)[0]))).toMatchObject({ _tag: "Connected" })
  expect((await closed)[0]).toBe(4003)
})
