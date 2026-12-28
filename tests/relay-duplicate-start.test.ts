import { testDevice } from "../apps/relay/src/test-fixtures.ts"
import { availablePort, spawnRelay, startRelay, stop } from "../apps/relay/src/test-process.ts"
import { RelayClient } from "../packages/client/src/index.ts"
import { TaskProgressInput } from "../packages/protocol/src/index.ts"
import { Effect } from "effect"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { WebSocket } from "ws"

it("protects running work when a second relay uses the same port or data directory", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-duplicate-relay-"))
  const token = "duplicate-relay-owner-token".padEnd(64, "0")
  const { relay, baseUrl, port: relayPort } = await startRelay(directory, token)
  const client = RelayClient.make({ baseUrl, token })
  const device = testDevice()
  let socket: WebSocket | undefined
  let duplicate: ReturnType<typeof spawnRelay> | undefined
  try {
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

    // The running relay answers health checks but cannot confirm the other process started.
    await expect(startRelay(join(directory, "other"), token, { port: relayPort })).rejects.toThrow(
      "EADDRINUSE",
    )
    for (const port of [relayPort, await availablePort()]) {
      duplicate = spawnRelay(directory, port, token)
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
