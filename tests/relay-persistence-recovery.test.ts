import type { ChildProcess } from "node:child_process"
import { testDevice } from "../apps/relay/src/test-fixtures.ts"
import { startRelay, stop } from "../apps/relay/src/test-process.ts"
import { RelayClient } from "../packages/client/src/index.ts"
import {
  BotId,
  Device,
  SocketEvent,
  TaskRequestId,
  makeDeviceId,
  now,
  version,
} from "../packages/protocol/src/index.ts"
import { Database } from "../apps/relay/src/database.ts"
import { Effect, Schema } from "effect"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { WebSocket } from "ws"

it("reconnects to replay terminal replies after temporary persistence failures", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-persistence-recovery-"))
  const sockets: Array<WebSocket> = []
  let relay: ChildProcess | undefined
  let database: Database | undefined
  try {
    const token = "persistence-recovery-owned-test-token".padEnd(64, "0")
    const { relay: child, baseUrl } = await startRelay(directory, token)
    relay = child
    const client = RelayClient.make({ baseUrl, token })
    const botId = BotId.make("research")
    const device = testDevice({
      name: "persistence-worker",
      providers: ["codex", "grok-bot"],
      bots: [{ id: botId, name: "Research" }],
      capabilities: [{ id: "task-clarification", label: "Clarification" }],
    })
    const events: Array<SocketEvent> = []
    const connectWorker = async () => {
      const socket = new WebSocket(`${baseUrl.replace("http", "ws")}/ws/device`)
      sockets.push(socket)
      const connected = Promise.withResolvers<void>()
      socket.on("message", (data) => {
        const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(data.toString()))
        events.push(event)
        if (event._tag === "Connected") {
          socket.send(JSON.stringify({ _tag: "DeviceHello", device }))
          connected.resolve()
        }
      })
      await once(socket, "open")
      socket.send(JSON.stringify({ _tag: "Authenticate", token }))
      await connected.promise
      await vi.waitFor(async () => {
        expect((await Effect.runPromise(client.devices()))[0]?.status).toBe("online")
      })
      return socket
    }
    let worker = await connectWorker()
    const task = await Effect.runPromise(
      client.createTask({ targetDeviceId: device.id, prompt: "Finish despite a storage outage" }),
    )
    worker.send(JSON.stringify({ _tag: "TaskAccepted", taskId: task.id, runId: task.runId }))
    await vi.waitFor(async () => {
      expect((await Effect.runPromise(client.getTask(task.id))).status).toBe("running")
    })
    const followup = await Effect.runPromise(
      client.createTask({
        targetDeviceId: device.id,
        prompt: "Continue in the saved session",
        threadId: task.threadId,
      }),
    )
    expect(followup.status).toBe("queued")
    database = new Database(join(directory, "cohall.db"))
    database.exec("PRAGMA busy_timeout = 5000")
    database.exec(`CREATE TRIGGER fail_task_result BEFORE INSERT ON messages
      WHEN NEW.role = 'agent' BEGIN
        SELECT RAISE(FAIL, 'injected temporary persistence failure');
      END`)
    const completion = {
      _tag: "TaskFinished",
      taskId: task.id,
      runId: task.runId,
      result: "Saved after reconnecting",
      providerSessionId: "recovered-session",
    } as const
    worker.send(JSON.stringify(completion))
    await vi.waitFor(() => {
      expect(events).toContainEqual({
        _tag: "Error",
        code: "event_failed",
        message: "injected temporary persistence failure",
      })
    })
    database.exec("DROP TRIGGER fail_task_result")
    expect(events).not.toContainEqual({ _tag: "TaskSettled", taskId: task.id, runId: task.runId })
    expect((await Effect.runPromise(client.inbox())).items).toEqual([])
    expect(database.query("SELECT 1 FROM messages WHERE role = 'agent'").get()).toBeNull()
    expect(
      database.query("SELECT 1 FROM task_trace_events WHERE kind = 'completed'").get(),
    ).toBeNull()
    await vi.waitFor(() => expect(worker.readyState).toBe(WebSocket.CLOSED), { timeout: 1_500 })
    worker = await connectWorker()
    database.exec(`CREATE TRIGGER fail_followup_dispatch BEFORE UPDATE ON tasks
      WHEN NEW.id <> '${task.id}' AND NEW.status = 'assigned' BEGIN
        SELECT RAISE(FAIL, 'injected temporary persistence failure');
      END`)
    worker.send(JSON.stringify(completion))
    await vi.waitFor(async () => {
      expect((await Effect.runPromise(client.getTask(task.id))).status).toBe("completed")
      expect(events.filter((event) => event._tag === "Error")).toHaveLength(2)
    })
    database.exec("DROP TRIGGER fail_followup_dispatch")
    expect(events).toContainEqual({ _tag: "TaskSettled", taskId: task.id, runId: task.runId })
    expect((await Effect.runPromise(client.getTask(followup.id))).status).toBe("queued")
    await vi.waitFor(() => expect(worker.readyState).toBe(WebSocket.CLOSED), { timeout: 1_500 })
    worker = await connectWorker()
    await vi.waitFor(async () => {
      expect((await Effect.runPromise(client.getTask(followup.id))).status).toBe("assigned")
    })
    expect((await Effect.runPromise(client.getTask(followup.id))).providerSessionId).toBe(
      "recovered-session",
    )
    expect((await Effect.runPromise(client.inbox())).items).toEqual([
      expect.objectContaining({ id: task.id, resultPreview: completion.result }),
    ])
    expect(database.query("SELECT content FROM messages WHERE role = 'agent'").all()).toEqual([
      { content: completion.result },
    ])
    expect(
      database.query("SELECT kind FROM task_trace_events WHERE kind = 'completed'").all(),
    ).toEqual([{ kind: "completed" }])
    worker.send(JSON.stringify(completion))
    worker.send(JSON.stringify({ _tag: "TaskFinished", taskId: followup.id, result: "Done" }))
    await vi.waitFor(async () => {
      expect((await Effect.runPromise(client.getTask(followup.id))).status).toBe("completed")
    })
    const [operation] = await Effect.runPromise(
      client.createUpgradeOperations({ target: "latest", restart: false }),
    )
    if (operation === undefined) throw new Error("Expected an upgrade operation")
    database.exec(`CREATE TRIGGER fail_operation_result BEFORE UPDATE ON device_operations
      WHEN NEW.status = 'completed' BEGIN
        SELECT RAISE(FAIL, 'injected temporary persistence failure');
      END`)
    const errors = events.filter((event) => event._tag === "Error").length
    const operationReply = {
      _tag: "OperationFinished",
      operationId: operation.id,
      result: "Upgrade completed",
    } as const
    worker.send(JSON.stringify(operationReply))
    await vi.waitFor(() => {
      expect(events.filter((event) => event._tag === "Error")).toHaveLength(errors + 1)
    })
    database.exec("DROP TRIGGER fail_operation_result")
    expect(events).not.toContainEqual({ _tag: "OperationSettled", operationId: operation.id })
    await vi.waitFor(() => expect(worker.readyState).toBe(WebSocket.CLOSED), { timeout: 1_500 })
    worker = await connectWorker()
    worker.send(JSON.stringify(operationReply))
    await vi.waitFor(async () => {
      expect(await Effect.runPromise(client.operations())).toContainEqual(
        expect.objectContaining({
          id: operation.id,
          status: "completed",
          result: operationReply.result,
        }),
      )
      expect(events).toContainEqual({ _tag: "OperationSettled", operationId: operation.id })
    })

    const questionTask = await Effect.runPromise(
      client.createTask({ targetDeviceId: device.id, prompt: "Ask before continuing" }),
    )
    worker.send(
      JSON.stringify({ _tag: "TaskAccepted", taskId: questionTask.id, runId: questionTask.runId }),
    )
    await vi.waitFor(async () => {
      expect((await Effect.runPromise(client.getTask(questionTask.id))).status).toBe("running")
    })
    database.exec(`CREATE TRIGGER fail_question BEFORE INSERT ON task_trace_events
      WHEN NEW.kind = 'input_requested' BEGIN
        SELECT RAISE(FAIL, 'injected temporary persistence failure');
      END`)
    const questionReply = {
      _tag: "TaskInputRequested",
      taskId: questionTask.id,
      runId: questionTask.runId,
      question: "Which branch?",
    } as const
    worker.send(JSON.stringify(questionReply))
    await vi.waitFor(() => {
      expect(events.filter((event) => event._tag === "Error")).toHaveLength(errors + 2)
    })
    database.exec("DROP TRIGGER fail_question")
    expect(
      (await Effect.runPromise(client.getTask(questionTask.id))).clarifications,
    ).toBeUndefined()
    await vi.waitFor(() => expect(worker.readyState).toBe(WebSocket.CLOSED), { timeout: 1_500 })
    worker = await connectWorker()
    worker.send(JSON.stringify(questionReply))
    await vi.waitFor(async () => {
      expect((await Effect.runPromise(client.getTask(questionTask.id))).status).toBe("needs_input")
      expect((await Effect.runPromise(client.inbox())).items).toContainEqual(
        expect.objectContaining({
          id: questionTask.id,
          inputRequest: expect.objectContaining({ question: questionReply.question }),
        }),
      )
    })

    const input = {
      requestId: TaskRequestId.make(crypto.randomUUID()),
      targetDeviceId: device.id,
      prompt: "Run when storage recovers",
    }
    database.exec(`CREATE TRIGGER fail_create BEFORE INSERT ON tasks BEGIN
      SELECT RAISE(FAIL, 'injected task creation failure');
    END`)
    await expect(Effect.runPromise(client.createTask(input))).rejects.toMatchObject({
      status: 500,
      message: expect.stringContaining("The relay may have accepted this task"),
    })
    database.exec("DROP TRIGGER fail_create")
    database.exec(`CREATE TRIGGER fail_api_assignment BEFORE UPDATE ON tasks
      WHEN NEW.status = 'assigned' AND NEW.provider = 'codex' BEGIN
        SELECT RAISE(FAIL, 'injected task assignment failure');
      END`)
    const saved = await Effect.runPromise(client.createTask(input))
    expect(saved.status).toBe("queued")
    await expect(Effect.runPromise(client.createTask(input))).resolves.toMatchObject({
      id: saved.id,
      status: "queued",
    })
    // Retrying the failed CLI slot must not make an unrelated bot submission look unsuccessful.
    const bot = await Effect.runPromise(
      client.createTask({ targetDeviceId: device.id, botId, prompt: "Research independently" }),
    )
    expect(bot.status).toBe("assigned")
    await vi.waitFor(() => expect(events).toContainEqual({ _tag: "TaskAssigned", task: bot }))
    database.exec("DROP TRIGGER fail_api_assignment")
    await vi.waitFor(
      () => {
        expect(events).toContainEqual({
          _tag: "TaskAssigned",
          task: expect.objectContaining({ id: saved.id, status: "assigned" }),
        })
      },
      { timeout: 3_000 },
    )
  } finally {
    for (const socket of sockets) socket.terminate()
    await stop(relay)
    database?.close()
    await rm(directory, { recursive: true, force: true })
  }
})

it("recovers task and upgrade dispatch after assignment and disconnect failures", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-disconnect-recovery-"))
  const sockets: Array<WebSocket> = []
  let relay: ChildProcess | undefined
  let database: Database | undefined
  try {
    const token = "disconnect-recovery-owned-test-token".padEnd(64, "0")
    let errors = ""
    const { relay: child, baseUrl } = await startRelay(directory, token, {
      onError: (chunk) => {
        errors += chunk
      },
    })
    relay = child
    const client = RelayClient.make({ baseUrl, token })
    const device = Device.make({
      id: makeDeviceId(),
      name: "disconnect-worker",
      hostname: "localhost",
      platform: "linux",
      architecture: "arm64",
      status: "online",
      providers: ["codex"],
      capabilities: [],
      workspaces: [],
      version,
      lastSeenAt: now(),
    })
    const connectWorker = async () => {
      const socket = new WebSocket(`${baseUrl.replace("http", "ws")}/ws/device`)
      sockets.push(socket)
      const events: Array<SocketEvent> = []
      socket.on("message", (data) => {
        const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(data.toString()))
        events.push(event)
        if (event._tag === "Connected") socket.send(JSON.stringify({ _tag: "DeviceHello", device }))
      })
      await once(socket, "open")
      socket.send(JSON.stringify({ _tag: "Authenticate", token }))
      await vi.waitFor(async () => {
        expect(events.some((event) => event._tag === "Connected")).toBe(true)
        expect((await Effect.runPromise(client.devices()))[0]?.status).toBe("online")
      })
      return { socket, events }
    }
    let worker = await connectWorker()
    const task = await Effect.runPromise(
      client.createTask({ targetDeviceId: device.id, prompt: "Recover active turn" }),
    )
    worker.socket.send(JSON.stringify({ _tag: "TaskAccepted", taskId: task.id, runId: task.runId }))
    await vi.waitFor(async () =>
      expect((await Effect.runPromise(client.getTask(task.id))).status).toBe("running"),
    )
    const running = await Effect.runPromise(client.getTask(task.id))
    const followup = await Effect.runPromise(
      client.createTask({ targetDeviceId: device.id, prompt: "Wait for recovery" }),
    )
    expect(followup.status).toBe("queued")
    database = new Database(join(directory, "cohall.db"))
    const disconnectDuringFailure = async (db: Database, table: "tasks" | "device_operations") => {
      db.exec(`CREATE TRIGGER fail_disconnect BEFORE UPDATE ON ${table}
        WHEN OLD.status = 'running' AND NEW.status = 'queued' BEGIN
          SELECT RAISE(FAIL, 'injected ${table} disconnect persistence failure');
        END`)
      const closed = once(worker.socket, "close")
      worker.socket.terminate()
      await closed
      await vi.waitFor(() =>
        expect(errors).toContain(`injected ${table} disconnect persistence failure`),
      )
      db.exec("DROP TRIGGER fail_disconnect")
    }
    await disconnectDuringFailure(database, "tasks")
    expect((await Effect.runPromise(client.getTask(task.id))).status).toBe("running")
    worker = await connectWorker()
    await vi.waitFor(() =>
      expect(worker.events).toContainEqual({
        _tag: "TaskAssigned",
        task: expect.objectContaining({
          id: task.id,
          runId: task.runId,
          startedAt: running.startedAt,
        }),
      }),
    )
    expect((await Effect.runPromise(client.getTask(followup.id))).status).toBe("queued")
    worker.socket.send(JSON.stringify({ _tag: "TaskAccepted", taskId: task.id, runId: task.runId }))
    await vi.waitFor(async () =>
      expect(await Effect.runPromise(client.getTask(task.id))).toMatchObject({
        status: "running",
        startedAt: running.startedAt,
      }),
    )
    worker.socket.send(
      JSON.stringify({
        _tag: "TaskFinished",
        taskId: task.id,
        runId: task.runId,
        result: "Recovered",
      }),
    )
    await vi.waitFor(async () =>
      expect((await Effect.runPromise(client.getTask(followup.id))).status).toBe("assigned"),
    )
    const assigned = await Effect.runPromise(client.getTask(followup.id))
    await Effect.runPromise(client.cancelTask(followup.id))
    worker.socket.send(
      JSON.stringify({ _tag: "TaskCancelled", taskId: followup.id, runId: assigned.runId }),
    )
    await vi.waitFor(async () =>
      expect((await Effect.runPromise(client.getTask(followup.id))).status).toBe("cancelled"),
    )

    database.exec(`CREATE TRIGGER fail_upgrade_claim BEFORE UPDATE ON device_operations
      WHEN NEW.status = 'assigned' BEGIN
        SELECT RAISE(ABORT, 'injected upgrade assignment failure');
      END`)
    const [operation] = await Effect.runPromise(
      client.createUpgradeOperations({ target: "latest", restart: false }, device.id),
    )
    if (operation === undefined) throw new Error("Expected an upgrade operation")
    expect(operation.status).toBe("queued")
    const queued = await Effect.runPromise(
      client.createTask({ targetDeviceId: device.id, prompt: "After maintenance" }),
    )
    expect(queued.status).toBe("queued")
    database.exec("DROP TRIGGER fail_upgrade_claim")
    await vi.waitFor(
      () =>
        expect(worker.events.filter((event) => event._tag === "OperationAssigned")).toEqual([
          expect.objectContaining({ operation: expect.objectContaining({ id: operation.id }) }),
        ]),
      { timeout: 5_000 },
    )
    worker.socket.send(JSON.stringify({ _tag: "OperationAccepted", operationId: operation.id }))
    await vi.waitFor(async () =>
      expect(await Effect.runPromise(client.operations())).toContainEqual(
        expect.objectContaining({ id: operation.id, status: "running" }),
      ),
    )
    await disconnectDuringFailure(database, "device_operations")
    worker = await connectWorker()
    await vi.waitFor(() =>
      expect(worker.events).toContainEqual({
        _tag: "OperationAssigned",
        operation: expect.objectContaining({ id: operation.id }),
      }),
    )
    expect((await Effect.runPromise(client.getTask(queued.id))).status).toBe("queued")
    worker.socket.send(
      JSON.stringify({ _tag: "OperationFinished", operationId: operation.id, result: "Recovered" }),
    )
    await vi.waitFor(async () =>
      expect((await Effect.runPromise(client.getTask(queued.id))).status).toBe("assigned"),
    )
    expect(await Effect.runPromise(client.operations())).toContainEqual(
      expect.objectContaining({ id: operation.id, status: "completed" }),
    )
    expect((await Effect.runPromise(client.getTask(task.id))).status).toBe("completed")
    expect((await Effect.runPromise(client.getTask(followup.id))).status).toBe("cancelled")
  } finally {
    for (const socket of sockets) socket.terminate()
    await stop(relay)
    database?.close()
    await rm(directory, { recursive: true, force: true })
  }
})
