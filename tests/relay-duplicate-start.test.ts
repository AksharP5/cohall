import { testDevice } from "../apps/relay/src/test-fixtures.ts"
import { availablePort, startRelay, stop } from "./relay-fixture.ts"
import { RelayClient } from "../packages/client/src/index.ts"
import { TaskProgressInput } from "../packages/protocol/src/index.ts"
import { Effect } from "effect"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { WebSocket } from "ws"

it("protects running work when a second relay uses the same data directory on either port", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-duplicate-relay-"))
  const relayPort = await availablePort()
  const token = "duplicate-relay-owner-token".padEnd(64, "0")
  const baseUrl = `http://127.0.0.1:${relayPort}`
  const relay = startRelay(directory, relayPort, token)
  const client = RelayClient.make({ baseUrl, token })
  const device = testDevice()
  let socket: WebSocket | undefined
  let duplicate: ReturnType<typeof startRelay> | undefined
  try {
    await vi.waitFor(async () => expect((await fetch(`${baseUrl}/api/health`)).ok).toBe(true), {
      timeout: 10_000,
    })
    const worker = new WebSocket(`${baseUrl.replace("http", "ws")}/ws/device`)
    socket = worker
    await once(worker, "open")
    const connected = once(worker, "message")
    worker.send(JSON.stringify({ _tag: "Authenticate", token }))
    await connected
    worker.send(JSON.stringify({ _tag: "DeviceHello", device }))
    await vi.waitFor(async () =>
      expect(await Effect.runPromise(client.devices())).toMatchObject([{ status: "online" }]),
    )
    const task = await Effect.runPromise(
      client.createTask({ targetDeviceId: device.id, prompt: "Run the long build" }),
    )
    worker.send(JSON.stringify({ _tag: "TaskAccepted", taskId: task.id, runId: task.runId }))
    await vi.waitFor(async () =>
      expect((await Effect.runPromise(client.getTask(task.id))).status).toBe("running"),
    )

    for (const port of [relayPort, await availablePort()]) {
      duplicate = startRelay(directory, port, token)
      const [code] = await once(duplicate, "exit", { signal: AbortSignal.timeout(5_000) })
      expect(code).toBe(1)
    }

    expect(await Effect.runPromise(client.devices())).toMatchObject([{ status: "online" }])
    const note = TaskProgressInput.fields.note.make("Linking")
    await Effect.runPromise(client.reportTaskProgress(task.id, { note }))
    expect(await Effect.runPromise(client.getTask(task.id))).toMatchObject({
      status: "running",
      progress: { note: "Linking" },
    })
  } finally {
    socket?.terminate()
    await stop(duplicate)
    await stop(relay)
    await rm(directory, { recursive: true, force: true })
  }
})
