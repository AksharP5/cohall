import { testDevice } from "../apps/relay/src/test-fixtures.ts"
import { availablePort, startRelay, stop } from "./relay-fixture.ts"
import { RelayClient } from "../packages/client/src/index.ts"
import { Device, SocketEvent, TaskRunId, makeDeviceId } from "../packages/protocol/src/index.ts"
import { RelayStore } from "../apps/relay/src/store.ts"
import { Effect, ManagedRuntime, Schema } from "effect"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { WebSocket } from "ws"

it("settles replayed terminal replies after history pruning while retaining device and run guards", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-terminal-replay-"))
  const runtime = ManagedRuntime.make(RelayStore.layer(join(directory, "cohall.db"), 1))
  let relay: ReturnType<typeof startRelay> | undefined
  let socket: WebSocket | undefined
  try {
    const store = await runtime.runPromise(RelayStore.Service)
    const device = testDevice({
      name: "replay-worker",
      version: "0.9.0",
    })
    await Effect.runPromise(store.upsertDevice(device))
    const completeTask = async () => {
      const task = await Effect.runPromise(
        store.createDelegation({ prompt: "Complete before pruning" }, device.id, "owner"),
      )
      const { work: assigned } = await Effect.runPromise(store.assignTask(task.id))
      await Effect.runPromise(store.acceptTask(task.id, device.id, assigned.runId))
      return Effect.runPromise(
        store.finishTask(task.id, device.id, "Done", undefined, undefined, assigned.runId),
      )
    }
    const prunedTask = await completeTask()
    await completeTask()
    const completeOperation = async () => {
      const [operation] = await Effect.runPromise(
        store.createUpgradeOperations({ target: "latest", restart: false }),
      )
      if (operation === undefined) throw new Error("Expected an upgrade operation")
      return Effect.runPromise(store.finishOperation(operation.id, device.id, "Updated"))
    }
    const prunedOperation = await completeOperation()
    await completeOperation()
    await expect(Effect.runPromise(store.getTask(prunedTask.id))).rejects.toMatchObject({
      message: `Unknown task ${prunedTask.id}`,
    })
    expect(await Effect.runPromise(store.listOperations())).not.toContainEqual(
      expect.objectContaining({ id: prunedOperation.id }),
    )

    const retainedTask = await Effect.runPromise(
      store.createDelegation({ prompt: "Keep running" }, device.id, "owner"),
    )
    const otherDevice = Device.make({ ...device, id: makeDeviceId(), name: "other-worker" })
    await Effect.runPromise(store.upsertDevice(otherDevice))
    const otherTask = await Effect.runPromise(
      store.createDelegation({ prompt: "Another worker's task" }, otherDevice.id, "owner"),
    )
    await runtime.dispose()

    const relayPort = await availablePort()
    const token = "terminal-replay-owned-test-token".padEnd(64, "0")
    const baseUrl = `http://127.0.0.1:${relayPort}`
    relay = startRelay(directory, relayPort, token)
    await vi.waitFor(async () => expect((await fetch(`${baseUrl}/api/health`)).ok).toBe(true), {
      timeout: 10_000,
    })
    const client = RelayClient.make({ baseUrl, token })
    const events: Array<SocketEvent> = []
    const worker = new WebSocket(`${baseUrl.replace("http", "ws")}/ws/device`)
    socket = worker
    const send = (event: SocketEvent) => worker.send(JSON.stringify(event))
    worker.on("message", (data) => {
      const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(data.toString()))
      events.push(event)
      if (event._tag === "Connected") send({ _tag: "DeviceHello", device })
    })
    await once(worker, "open")
    send({ _tag: "Authenticate", token })
    await vi.waitFor(async () => {
      expect((await Effect.runPromise(client.getTask(retainedTask.id))).status).toBe("assigned")
    })

    // These replies stayed pending on the worker when their original settlement was lost.
    const turn = { taskId: prunedTask.id, ...(prunedTask.runId && { runId: prunedTask.runId }) }
    send({
      _tag: "TaskFinished",
      ...turn,
      result: "Done",
    })
    send({ _tag: "OperationFinished", operationId: prunedOperation.id, result: "Updated" })
    await vi.waitFor(() => {
      expect(events).toContainEqual({
        _tag: "TaskSettled",
        ...turn,
      })
      expect(events).toContainEqual({
        _tag: "OperationSettled",
        operationId: prunedOperation.id,
      })
    })
    expect(events.filter((event) => event._tag === "Error")).toEqual([])
    await expect(Effect.runPromise(client.getTask(prunedTask.id))).rejects.toMatchObject({
      status: 404,
    })

    send({ _tag: "TaskFinished", taskId: otherTask.id, result: "Wrong worker" })
    send({ _tag: "TaskAccepted", ...turn })
    await vi.waitFor(() => {
      expect(events.filter((event) => event._tag === "Error")).toHaveLength(2)
    })
    expect(events).not.toContainEqual(
      expect.objectContaining({
        _tag: "TaskSettled",
        taskId: otherTask.id,
      }),
    )
    expect((await Effect.runPromise(client.getTask(otherTask.id))).status).toBe("queued")

    const staleRunId = TaskRunId.make(crypto.randomUUID())
    send({ _tag: "TaskFinished", taskId: retainedTask.id, runId: staleRunId, result: "Stale" })
    await vi.waitFor(() => {
      expect(events).toContainEqual({
        _tag: "TaskSettled",
        taskId: retainedTask.id,
        runId: staleRunId,
      })
    })
    const unchanged = await Effect.runPromise(client.getTask(retainedTask.id))
    expect(unchanged.status).toBe("assigned")
    expect(unchanged.result).toBeUndefined()
  } finally {
    socket?.terminate()
    await stop(relay)
    await runtime.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})
