import type { ChildProcess } from "node:child_process"
import { testDevice } from "../apps/relay/src/test-fixtures.ts"
import { startRelay, stop } from "../apps/relay/src/test-process.ts"
import { RelayClient } from "../packages/client/src/index.ts"
import { SocketEvent } from "../packages/protocol/src/index.ts"
import { RelayStore } from "../apps/relay/src/store.ts"
import { Effect, ManagedRuntime, Schema } from "effect"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { WebSocket } from "ws"

it("stops delegated child work when its parent task is cancelled", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-child-cancel-"))
  const runtime = ManagedRuntime.make(RelayStore.layer(join(directory, "cohall.db")))
  let relay: ChildProcess | undefined
  let socket: WebSocket | undefined
  try {
    const store = await runtime.runPromise(RelayStore.Service)
    const worker = (name: string) =>
      testDevice({
        name,
        version: "0.12.12",
      })
    const parentWorker = worker("parent-worker")
    const childWorker = worker("child-worker")
    await Effect.runPromise(store.upsertDevice(parentWorker))
    await Effect.runPromise(store.upsertDevice(childWorker))
    const parent = await Effect.runPromise(
      store.createDelegation({ prompt: "Parent" }, parentWorker.id, "owner"),
    )
    const { work: assigned } = await Effect.runPromise(store.assignTask(parent.id))
    await Effect.runPromise(store.acceptTask(parent.id, parentWorker.id, assigned.runId))
    const child = await Effect.runPromise(
      store.createDelegation(
        { prompt: "Child", parentTaskId: parent.id, threadId: parent.threadId },
        childWorker.id,
        "owner",
      ),
    )
    const grandchild = await Effect.runPromise(
      store.createDelegation(
        { prompt: "Grandchild", parentTaskId: child.id, threadId: parent.threadId },
        childWorker.id,
        "owner",
      ),
    )
    await runtime.dispose()

    const token = "child-cancellation-owner-token".padEnd(64, "0")
    const { relay: server, baseUrl } = await startRelay(directory, token)
    relay = server
    const client = RelayClient.make({ baseUrl, token })
    const connection = new WebSocket(`${baseUrl.replace("http", "ws")}/ws/device`)
    socket = connection
    const send = (event: SocketEvent) => connection.send(JSON.stringify(event))
    const receive = async () => {
      const [data] = await once(connection, "message", { signal: AbortSignal.timeout(5_000) })
      return Schema.decodeUnknownSync(SocketEvent)(JSON.parse(String(data)))
    }
    await once(connection, "open")
    const connected = receive()
    send({ _tag: "Authenticate", token })
    expect((await connected)._tag).toBe("Connected")

    const assignment = receive()
    send({ _tag: "DeviceHello", device: childWorker })
    const event = await assignment
    if (event._tag !== "TaskAssigned") throw new Error(`Expected assignment, got ${event._tag}`)
    expect(event.task.id).toBe(child.id)
    send({
      _tag: "TaskAccepted",
      taskId: event.task.id,
      ...(event.task.runId && { runId: event.task.runId }),
    })
    await vi.waitFor(async () => {
      expect((await Effect.runPromise(client.getTask(child.id))).status).toBe("running")
    })

    const [cancel] = await Promise.all([receive(), Effect.runPromise(client.cancelTask(parent.id))])
    expect(cancel).toMatchObject({ _tag: "CancelTask", taskId: child.id })
    expect((await Effect.runPromise(client.getTask(child.id))).status).toBe("cancelling")
    expect((await Effect.runPromise(client.getTask(grandchild.id))).status).toBe("cancelled")
    await expect(
      Effect.runPromise(client.createTask({ prompt: "Late child", parentTaskId: parent.id })),
    ).rejects.toMatchObject({ status: 409, message: "The parent task has been cancelled" })
  } finally {
    socket?.terminate()
    await stop(relay)
    await runtime.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})
