import { openTestRelay, testDevice } from "./test-fixtures.ts"
import {
  AttachmentName,
  Bot,
  BotId,
  Device,
  DeviceId,
  makeAuthSessionId,
  makeDeviceId,
  makeThreadId,
  version,
  maxAttachmentBytes,
  maxDevicePageResponseBytes,
  maxDevicePageDevices,
  maxInventoryPageDevices,
  defaultDevicePageSize,
  maxSocketPayloadBytes,
  AnswerTaskInput,
  RequestTaskInput,
  type Task,
  TaskProgressInput,
  TaskRequestId,
  Timestamp,
  taskDeadlineError,
} from "@cohall/protocol"
import { Effect, ManagedRuntime, Schema } from "effect"
import { getEventListeners } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { SQLInputValue } from "node:sqlite"
import { expect, it, onTestFinished, vi } from "vitest"
import { Database, lockRelay } from "./database.ts"
import { resolveDelegation } from "./main.ts"
import { RelayStore, type CancellationTarget } from "./store.ts"

const queryPlan = (database: Database, sql: string, ...parameters: Array<SQLInputValue>) =>
  database
    .query<{ readonly detail: string }>(`EXPLAIN QUERY PLAN ${sql}`)
    .all(...parameters)
    .map((row) => row.detail)

const temporaryStore = async (retainedTerminalTasks?: number) => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-store-"))
  const path = join(directory, "relay.db")
  let runtime:
    | ManagedRuntime.ManagedRuntime<RelayStore.Service, RelayStore.PersistenceError>
    | undefined
  onTestFinished(async () => {
    try {
      await runtime?.dispose()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
  // Reopening closes the previous SQLite connection before reading the same file.
  const open = async () => {
    await runtime?.dispose()
    runtime = ManagedRuntime.make(RelayStore.layer(path, retainedTerminalTasks))
    return runtime.runPromise(RelayStore.Service)
  }
  return { path, open }
}

it("releases the database and its lock on every failed migration", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-failed-migration-"))
  const file = join(directory, "relay.db")
  const legacy = new Database(file)
  legacy.exec("CREATE TABLE tasks (id TEXT PRIMARY KEY)")
  legacy.close()
  const close = vi.spyOn(Database.prototype, "close")
  try {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const runtime = ManagedRuntime.make(RelayStore.layer(file))
      try {
        await expect(runtime.runPromise(RelayStore.Service)).rejects.toMatchObject({
          operation: "RelayStore.migrate",
        })
      } finally {
        await runtime.dispose()
      }
      expect(close).toHaveBeenCalledTimes(attempt)
      lockRelay(file).close()
    }
  } finally {
    close.mockRestore()
    await rm(directory, { recursive: true, force: true })
  }
})

it.each(["parent cancellation", "deadline"] as const)(
  "delivers both stops when storage fails partway through a %s batch",
  async (reason) => {
    const database = new Database(":memory:")
    const runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2030-01-01T00:00:00Z") })
    try {
      const store = runtime.runSync(RelayStore.Service)
      const run = Effect.runSync
      const parent = testDevice()
      run(store.upsertDevice(parent))
      const root = run(store.createDelegation({ prompt: "Parent" }, parent.id, "owner"))
      const children = ["First", "Second"].map((prompt) => {
        const worker = testDevice({ name: prompt })
        run(store.upsertDevice(worker))
        const task = run(
          store.createDelegation(
            {
              prompt,
              parentTaskId: root.id,
              threadId: root.threadId,
              ...(reason === "deadline"
                ? { expiresAt: Timestamp.make("2030-01-01T00:00:01.000Z") }
                : {}),
            },
            worker.id,
            "owner",
          ),
        )
        const { work } = run(store.assignTask(task.id, { markDispatched: true }))
        return run(store.acceptTask(task.id, worker.id, work.runId))
      })
      const sent: Array<CancellationTarget> = []
      vi.setSystemTime("2030-01-01T00:00:02Z")
      const notify = (task: CancellationTarget) => sent.push(task)
      const stop = () =>
        reason === "deadline"
          ? store.expireTasks(notify).pipe(Effect.asVoid)
          : store.requestCancellation(root.id, notify).pipe(Effect.asVoid)
      database.exec(`CREATE TEMP TRIGGER fail_second BEFORE UPDATE OF status ON tasks
        WHEN (SELECT count(*) FROM tasks WHERE status = 'cancelling') = 1
        BEGIN SELECT RAISE(FAIL, 'storage unavailable'); END`)
      expect(run(Effect.flip(stop())).message).toBe("storage unavailable")
      expect(sent).toEqual([])
      expect(run(store.getTask(root.id)).status).toBe("queued")
      expect(children.map((task) => run(store.getTask(task.id)).status)).toEqual([
        "running",
        "running",
      ])
      database.exec("DROP TRIGGER fail_second")
      run(stop())
      expect(sent).toHaveLength(children.length)
      for (const { id, targetDeviceId, runId } of children) {
        expect(sent).toContainEqual(expect.objectContaining({ id, targetDeviceId, runId }))
        const task = run(store.getTask(id))
        expect(task.status).toBe("cancelling")
        expect(task.completedAt).toBeUndefined()
        expect(task.error).toBe(reason === "deadline" ? taskDeadlineError : undefined)
      }
      run(store.expireTasks(notify))
      expect(sent).toHaveLength(2)
    } finally {
      vi.useRealTimers()
      await runtime.dispose()
      database.close()
    }
  },
)

it("trims expired queued work without losing stops for dispatched tasks in the same batch", () => {
  const runtime = ManagedRuntime.make(RelayStore.layer(":memory:", 1))
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2030-01-01T00:00:00Z") })
  onTestFinished(async () => {
    vi.useRealTimers()
    await runtime.dispose()
  })
  const store = runtime.runSync(RelayStore.Service)
  const run = Effect.runSync
  const device = testDevice()
  run(store.upsertDevice(device))
  const expiresAt = Timestamp.make("2030-01-01T00:00:01.000Z")
  const queue = (prompt: string) =>
    run(store.createDelegation({ prompt, expiresAt }, device.id, "owner"))
  const active = queue("Active")
  run(store.assignTask(active.id, { markDispatched: true }))
  queue("First")
  queue("Second")
  vi.setSystemTime("2030-01-01T00:00:04Z")
  const stops: CancellationTarget[] = []
  const expire = () => run(store.expireTasks((task) => stops.push(task)))
  expire()
  expect(stops.map((task) => task.id)).toEqual([active.id])
  expect(run(store.getTask(active.id)).status).toBe("cancelling")
  expect(run(store.inboxFor("owner")).items).toHaveLength(1)
  expire()
  expect(stops).toHaveLength(1)
})

it("checks connected workers and the newest offline candidates in index order", async () => {
  const database = new Database(":memory:")
  const runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
  try {
    const store = runtime.runSync(RelayStore.Service)
    const worker = testDevice({ status: "offline" })
    Effect.runSync(store.upsertDevice(worker))
    const queries = vi.spyOn(database, "query")
    expect(runtime.runSync(resolveDelegation({ prompt: "Test" })).targetDeviceId).toBe(worker.id)
    const [connected, offline] = queries.mock.calls
      .map(([sql]) => sql)
      .filter((sql) => sql.includes("AS queue_depth"))
    queries.mockRestore()
    if (!connected || !offline) throw new Error("Expected both worker searches")
    expect(queryPlan(database, connected, 0, 1, "codex")).toContainEqual(
      expect.stringContaining("devices_connected"),
    )
    expect(queryPlan(database, offline, 0, 1, "codex")).not.toContainEqual(
      expect.stringContaining("TEMP B-TREE"),
    )
  } finally {
    await runtime.dispose()
    database.close()
  }
})

it("prunes history without scanning retained task and message bodies", async () => {
  const database = new Database(":memory:")
  const runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
  try {
    const store = await runtime.runPromise(RelayStore.Service)
    const device = testDevice({ name: "history-worker" })
    await Effect.runPromise(store.upsertDevice(device))
    const task = await Effect.runPromise(
      store.createDelegation({ prompt: "Inspect" }, device.id, "owner"),
    )
    await Effect.runPromise(store.assignTask(task.id))
    await Effect.runPromise(store.acceptTask(task.id, device.id))
    const queries = vi.spyOn(database, "query")
    let pruning: Array<string>
    try {
      await Effect.runPromise(store.finishTask(task.id, device.id, "Done"))
      pruning = queries.mock.calls
        .map(([sql]) => sql)
        .filter((sql) => sql.startsWith("DELETE FROM tasks WHERE id IN"))
    } finally {
      queries.mockRestore()
    }
    expect(pruning).toHaveLength(1)
    for (const sql of pruning) {
      const plan = queryPlan(database, sql, task.id, 1_000)
      expect(plan).not.toContain("SCAN messages")
      expect(plan).not.toContain("SCAN tasks")
      expect(plan).not.toContain("USE TEMP B-TREE FOR ORDER BY")
    }
  } finally {
    await runtime.dispose()
    database.close()
  }
})

it("prunes incrementally behind unprunable roots and unblocks them when children settle", async () => {
  const database = new Database(":memory:")
  const runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(database, 2))
  vi.useFakeTimers({ toFake: ["Date"] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  try {
    const store = runtime.runSync(RelayStore.Service)
    const run = Effect.runSync
    const worker = testDevice({ name: "incremental-prune-worker" })
    run(store.upsertDevice(worker))
    let clock = Date.parse("2026-06-01T00:00:00.000Z")
    const tick = () => {
      clock += 1_000
      vi.setSystemTime(clock)
    }

    tick()
    const root = run(
      store.createDelegation({ prompt: "Root with active child" }, worker.id, "owner"),
    )
    tick()
    const child = run(
      store.createDelegation(
        { prompt: "Still active child", threadId: root.threadId, parentTaskId: root.id },
        worker.id,
        "owner",
      ),
    )
    tick()
    run(store.finishTask(root.id, worker.id, "Root done"))

    const finishSolo = (prompt: string) => {
      tick()
      const task = run(store.createDelegation({ prompt }, worker.id, "owner"))
      tick()
      run(store.finishTask(task.id, worker.id, `Done ${prompt}`))
      return task
    }
    const first = finishSolo("Solo 1")
    const second = finishSolo("Solo 2")
    const third = finishSolo("Solo 3")
    const fourth = finishSolo("Solo 4")

    expect(run(store.getTask(root.id)).id).toBe(root.id)
    expect(run(Effect.flip(store.getTask(first.id))).missingRecord).toBe("task")
    expect(run(Effect.flip(store.getTask(second.id))).missingRecord).toBe("task")
    expect(run(store.getTask(third.id)).id).toBe(third.id)
    expect(run(store.getTask(fourth.id)).id).toBe(fourth.id)

    tick()
    run(store.finishTask(child.id, worker.id, "Child done"))
    expect(run(store.getTask(root.id)).id).toBe(root.id)

    finishSolo("Solo 5")
    finishSolo("Solo 6")
    expect(run(Effect.flip(store.getTask(root.id))).missingRecord).toBe("task")
    expect(run(Effect.flip(store.getTask(child.id))).missingRecord).toBe("task")
  } finally {
    await runtime.dispose()
    database.close()
  }
})

it("uses partial indexes for active session listing and offline tool routing", async () => {
  const database = new Database(":memory:")
  const runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
  try {
    const store = runtime.runSync(RelayStore.Service)
    const queries = vi.spyOn(database, "query")
    let calls: Array<string>
    try {
      Effect.runSync(store.listAuthSessions())
      Effect.runSync(store.toolTargets("codex", "offline", ["xcode"]))
      calls = queries.mock.calls.map(([sql]) => sql)
    } finally {
      queries.mockRestore()
    }
    const activeSessionsSql = calls.find((sql) =>
      sql.includes("FROM auth_sessions WHERE revoked_at IS NULL"),
    )
    const offlineToolsSql = calls.find((sql) => sql.includes("devices_offline_routing"))
    expect(activeSessionsSql).toBeDefined()
    expect(offlineToolsSql).toBeDefined()
    expect(
      queryPlan(database, activeSessionsSql!, "2027-01-01T00:00:00.000Z", 1_000),
    ).toContainEqual(expect.stringContaining("auth_sessions_active"))
    expect(queryPlan(database, offlineToolsSql!, "codex", "xcode")).toContainEqual(
      expect.stringContaining("devices_offline_routing"),
    )
  } finally {
    await runtime.dispose()
    database.close()
  }
})

it("looks up a restricted follow-up without reading turns from other providers or clients", async () => {
  const database = new Database(":memory:")
  const runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
  try {
    const store = runtime.runSync(RelayStore.Service)
    const thread = makeThreadId()
    const requester = makeAuthSessionId()
    const lookup = [thread, "opencode", requester] as const
    const session = [thread, makeDeviceId(), "opencode", requester] as const
    const queries = vi.spyOn(database, "query")
    Effect.runSync(store.threadTurn(...lookup))
    Effect.runSync(store.sessionFor(...session))
    const [turnQuery, sessionQuery] = queries.mock.calls
    queries.mockRestore()
    if (!turnQuery || !sessionQuery) throw new Error("Expected a thread and session lookup")
    const turns = queryPlan(database, turnQuery[0], thread, requester, JSON.stringify([lookup[1]]))
    const sessions = queryPlan(database, sessionQuery[0], ...session)
    for (const plan of [turns, sessions]) {
      for (const field of ["requester_id", "thread_id", "provider"]) {
        expect(plan).toContainEqual(expect.stringContaining(`${field}=?`))
      }
    }
    expect(sessions).toContainEqual(expect.stringContaining("target_device_id=?"))
    expect(sessions).not.toContainEqual(expect.stringContaining("TEMP B-TREE"))
  } finally {
    await runtime.dispose()
    database.close()
  }
})

it("preserves submission order when queued tasks and thread messages share a timestamp", async () => {
  const { store } = openTestRelay()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-10-12T00:00:00Z"))
  let sequence = 1_000
  const ids = vi
    .spyOn(crypto, "randomUUID")
    .mockImplementation(() => `00000000-0000-4000-8000-${String(--sequence).padStart(12, "0")}`)
  try {
    const device = testDevice({
      name: "ordered-worker",
      status: "offline",
      providers: ["codex", "opencode", "grok-bot"],
    })
    await Effect.runPromise(store.upsertDevice(device))
    const pair = (label: string) => {
      const invite = Effect.runSync(
        store.createPairing({ label, roles: ["client"], scope: { tasks: "own" } }),
      )
      const session = Effect.runSync(store.exchangePairing(invite.token)).credentials[0]?.session
      if (!session) throw new Error("Missing client session")
      return session
    }
    const client = pair("CI")
    const desktop = pair("Desktop")
    const first = await Effect.runPromise(
      store.createDelegation({ prompt: "First" }, device.id, desktop),
    )
    vi.setSystemTime(new Date("2026-10-12T00:00:01Z"))
    const tasks = [first]
    for (let index = 1; index < 25; index += 1) {
      tasks.push(
        await Effect.runPromise(
          store.createDelegation(
            {
              prompt: `Follow-up ${index}`,
              threadId: first.threadId,
              ...(index === 1 ? { provider: "opencode" as const } : {}),
              ...(index === 3 ? { botId: BotId.make("research") } : {}),
            },
            device.id,
            index === 1 || index === 3 ? client : desktop,
          ),
        ),
      )
    }
    expect(
      (await Effect.runPromise(store.pendingTasksFor(device.id))).map((task) => task.id),
    ).toEqual(tasks.map((task) => task.id))
    const context = await Effect.runPromise(store.threadContext(first.threadId))
    expect(context.tasks.map((task) => task.id)).toEqual(tasks.slice(-20).map((task) => task.id))
    expect(context.messages.map((message) => message.content)).toEqual(
      tasks.slice(-20).map((task) => task.prompt),
    )
    expect(context.truncated).toBe(true)
    const target = await Effect.runPromise(store.threadContext(first.threadId, "target", client.id))
    expect(target.latestRootTask).toEqual({
      targetDeviceId: device.id,
      provider: "grok-bot",
      botId: "research",
    })
    const coding = await Effect.runPromise(store.threadTurn(first.threadId, undefined, client.id))
    expect(coding).toEqual({ deviceId: device.id, provider: "opencode" })

    vi.setSystemTime(new Date("2026-10-12T00:00:02Z"))
    await Effect.runPromise(store.finishTask(first.id, device.id, "Late reply"))
    const history = await Effect.runPromise(store.threadHistory(first.threadId, client.id))
    expect(history.thread.title).toBe("Follow-up 1")
    expect(history.tasks.map((task) => task.id)).toEqual([tasks[1]?.id, tasks[3]?.id])
    expect(history.messages.map((message) => message.content)).toEqual([
      "Follow-up 1",
      "Follow-up 3",
    ])
    expect(history.truncated).toBe(false)

    const longer = await Effect.runPromise(store.threadHistory(first.threadId, desktop.id))
    expect(longer.truncated).toBe(true)
    expect(longer.tasks.map((task) => task.id)).not.toContain(first.id)
    expect(longer.messages.map((message) => message.content)).toEqual([
      ...tasks.slice(-19).map((task) => task.prompt),
      "Late reply",
    ])
  } finally {
    ids.mockRestore()
    vi.useRealTimers()
  }
})

it("summarizes current work without transferring full rosters or including forgotten devices", async () => {
  const { store } = openTestRelay()
  const device = testDevice({
    description: "iOS builds",
    platform: "darwin",
    architecture: "arm64",
    providers: ["codex", "grok-bot", "opencode"],
    bots: Array.from({ length: 64 }, (_, index) =>
      Bot.make({
        id: BotId.make(`bot-${index}`),
        name: `Bot ${index}`,
        description: "x".repeat(512),
      }),
    ),
    capabilities: [{ id: "task-clarification", label: "Clarification" }],
  })
  await Effect.runPromise(store.upsertDevice(device))
  const completed = await Effect.runPromise(
    store.createDelegation({ prompt: "Done" }, device.id, "owner"),
  )
  await Effect.runPromise(store.assignTask(completed.id))
  await Effect.runPromise(store.acceptTask(completed.id, device.id))
  await Effect.runPromise(store.finishTask(completed.id, device.id, "Done"))
  const paused = await Effect.runPromise(
    store.createDelegation({ prompt: "Ask" }, device.id, "owner"),
  )
  const assigned = (await Effect.runPromise(store.assignTask(paused.id))).work
  await Effect.runPromise(store.acceptTask(paused.id, device.id))
  if (assigned.runId === undefined) throw new Error("Expected an assigned turn")
  await Effect.runPromise(
    store.pauseTaskForInput(
      paused.id,
      device.id,
      Schema.decodeUnknownSync(RequestTaskInput)({
        runId: assigned.runId,
        question: "Which branch?",
      }),
    ),
  )
  const active = await Effect.runPromise(
    store.createDelegation(
      { prompt: "Build", provider: "grok-bot", botId: BotId.make("bot-0") },
      device.id,
      "owner",
    ),
  )
  await Effect.runPromise(store.assignTask(active.id))
  const cancelling = await Effect.runPromise(
    store.createDelegation({ prompt: "Stop", provider: "opencode" }, device.id, "owner"),
  )
  await Effect.runPromise(store.assignTask(cancelling.id))
  await Effect.runPromise(store.acceptTask(cancelling.id, device.id))
  await Effect.runPromise(store.requestCancellation(cancelling.id))
  const queued = await Effect.runPromise(
    store.createDelegation({ prompt: "Later" }, device.id, "owner"),
  )
  await Effect.runPromise(store.createDelegation({ prompt: "Later still" }, device.id, "owner"))
  await Effect.runPromise(store.markDeviceOffline(device.id))
  const forgotten = Device.make({
    ...device,
    id: makeDeviceId(),
    name: "gone",
    status: "offline",
  })
  await Effect.runPromise(store.upsertDevice(forgotten))
  await Effect.runPromise(store.forgetDevice(forgotten.id))
  const overview = await Effect.runPromise(store.deviceOverview())
  expect(overview).toEqual([
    {
      id: device.id,
      name: device.name,
      description: device.description,
      status: "offline",
      version,
      lastSeenAt: expect.any(String),
      queued: 2,
      active: 1,
      needsInput: 1,
      cancelling: 1,
      oldestQueuedAt: queued.createdAt,
    },
  ])
  expect(Buffer.byteLength(JSON.stringify(overview))).toBeLessThan(1024)
  expect(Buffer.byteLength(JSON.stringify(device))).toBeGreaterThan(32 * 1024)
})

const createLegacyDeviceTable = (path: string) => {
  const legacy = new Database(path)
  try {
    legacy.exec(`CREATE TABLE devices (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, hostname TEXT NOT NULL,
      platform TEXT NOT NULL, architecture TEXT NOT NULL, status TEXT NOT NULL,
      providers_json TEXT NOT NULL, capabilities_json TEXT NOT NULL,
      workspaces_json TEXT NOT NULL, version TEXT NOT NULL, last_seen_at TEXT NOT NULL,
      connected_at TEXT
    )`)
  } finally {
    legacy.close()
  }
}

it("migrates old device records and retains editable descriptions across relay restarts", async () => {
  const database = await temporaryStore()
  createLegacyDeviceTable(database.path)
  const store = await database.open()
  const device = testDevice({ name: "mac", platform: "darwin", architecture: "arm64" })
  await Effect.runPromise(store.upsertDevice(device))
  expect((await Effect.runPromise(store.listDevices()))[0]).not.toHaveProperty("description")
  await Effect.runPromise(store.upsertDevice({ ...device, description: "iOS builds" }))
  expect((await Effect.runPromise(store.listDevicePage())).devices[0]).toMatchObject({
    description: "iOS builds",
  })
  const recovered = await database.open()
  expect((await Effect.runPromise(recovered.listDevices()))[0]).toMatchObject({
    description: "iOS builds",
  })
  await Effect.runPromise(recovered.upsertDevice(device))
  expect((await Effect.runPromise(recovered.listDevices()))[0]).not.toHaveProperty("description")
})

const orderedDeviceId = (index: number) =>
  DeviceId.make(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`)

it("keeps ambiguous names and hostnames across filtered target pages", () => {
  const { store } = openTestRelay()
  const run = Effect.runSync
  const byName = testDevice({ id: orderedDeviceId(2), name: "Kit", hostname: "KIT" })
  const alias = testDevice({ id: orderedDeviceId(3), name: "Montréal", hostname: "kit" })
  // JavaScript lowercases the Kelvin sign to ASCII k.
  const byHost = testDevice({ id: orderedDeviceId(4), hostname: "\u212AIT" })
  for (const device of [
    testDevice({ id: orderedDeviceId(1), name: "工作站", providers: ["grok-bot"], bots: [] }),
    byName,
    alias,
    byHost,
  ])
    run(store.upsertDevice(device))

  const options = { target: "\u212Ait", limit: 2 }
  const first = run(store.listDevicePage(undefined, "targets", options))
  expect(first.devices.map(({ id }) => id)).toEqual([byName.id, alias.id])
  expect(first.nextCursor).toBe(first.devices.at(-1)?.id)
  const last = run(store.listDevicePage(first.nextCursor, "targets", options))
  expect(last.devices.map(({ id }) => id)).toEqual([byHost.id])
  expect(last.nextCursor).toBeUndefined()
  const limited = run(
    store.listDevicePage(undefined, "targets", { ...options, targets: [byHost.id] }),
  )
  expect(limited.devices.map(({ id }) => id)).toEqual([byHost.id])
})

it("finds renamed Unicode targets before and after reopening an encrypted relay", async () => {
  const database = await temporaryStore()
  const store = await database.open()
  const run = Effect.runSync
  const device = testDevice({ id: orderedDeviceId(2), name: "İstanbul", hostname: "İSTANBUL" })
  run(store.upsertDevice(testDevice({ id: orderedDeviceId(1) })))
  run(store.upsertDevice(device))
  const lookup = (relay: RelayStore.Interface, target: string) =>
    run(relay.listDevicePage(undefined, "targets", { target })).devices.map(({ id }) => id)
  expect(lookup(store, "i\u0307stanbul")).toEqual([device.id])
  run(store.upsertDevice({ ...device, name: "ΟΣ", hostname: "КИТ" }))
  expect(lookup(store, "ος")).toEqual([device.id])
  const reopened = await database.open()
  expect(lookup(reopened, "кит")).toEqual([device.id])
  expect(lookup(reopened, "ος")).toEqual([device.id])
})

it("pages Bot rosters by UUID without skipping a renamed device", async () => {
  const { store } = openTestRelay()
  const description =
    "A research assistant for planning, documentation, review, and implementation. "
      .repeat(7)
      .slice(0, 512)
  const bots = Array.from({ length: 256 }, (_, index) =>
    Bot.make({ id: BotId.make(`agent-${index}`), name: `Agent ${index}`, description }),
  )
  const devices = Array.from({ length: 15 }, (_, index) =>
    testDevice({
      id: orderedDeviceId(index + 1),
      name: `workstation-${index + 1}`,
      providers: ["grok-bot"],
      bots: [],
      workspaces: [{ path: "/home/user/projects", label: "projects" }],
    }),
  )
  for (const device of devices) {
    await Effect.runPromise(store.upsertDevice(device))
    await Effect.runPromise(store.heartbeat(device.id, "online", bots))
  }

  const first = await Effect.runPromise(store.listDevicePage())
  expect(first.devices).toHaveLength(14)
  expect(Buffer.byteLength(JSON.stringify(first))).toBeLessThan(2 * 1024 * 1024)
  expect(first.nextCursor).toBe(first.devices.at(-1)?.id)

  const last = devices[14]
  if (last === undefined || first.nextCursor === undefined) throw new Error("Missing page cursor")
  await Effect.runPromise(store.upsertDevice(Device.make({ ...last, name: "Aardvark", bots })))
  const second = await Effect.runPromise(store.listDevicePage(first.nextCursor))
  expect(second.devices.map((device) => device.id)).toEqual([last.id])
  expect(second.nextCursor).toBeUndefined()
  expect((await Effect.runPromise(store.listDevices()))[0]?.name).toBe("Aardvark")
})

it("keeps a computer's bots while its gateway is unavailable or its worker restarts", () => {
  const { store } = openTestRelay()
  const run = Effect.runSync
  const bots = [{ id: BotId.make("research"), name: "Research" }]
  const device = testDevice({ providers: ["grok-bot"] })
  const listed = () => run(store.listDevices())[0]
  run(store.upsertDevice(device))
  run(store.heartbeat(device.id, "online", bots))
  expect(listed()?.bots).toEqual(bots)

  run(store.heartbeat(device.id, "online", [], true))
  expect(listed()).toMatchObject({ bots, botsUnavailable: true })
  run(store.heartbeat(device.id, "busy"))
  expect(listed()).toMatchObject({ status: "busy", bots, botsUnavailable: true })
  run(store.upsertDevice(device))
  expect(listed()).toMatchObject({ bots, botsUnavailable: true })

  run(store.heartbeat(device.id, "online", []))
  expect(listed()?.bots).toEqual([])
  expect(listed()?.botsUnavailable).toBeUndefined()

  run(store.heartbeat(device.id, "online", bots))
  run(store.upsertDevice(Device.make({ ...device, providers: ["codex"] })))
  expect(listed()?.bots).toBeUndefined()
})

it("keeps a large device between batches reachable when it needs a page of its own", async () => {
  const { store } = openTestRelay()
  const first = testDevice({
    id: orderedDeviceId(maxDevicePageDevices + 1),
    name: "large",
    bots: [],
    capabilities: Array.from({ length: 64 }, (_, index) => ({
      id: `cap-${index}`,
      label: "x",
      detail: "\0".repeat(512),
    })),
    workspaces: Array.from({ length: 64 }, () => ({
      path: "\0".repeat(1951),
      label: "\0".repeat(256),
    })),
  })
  const bots = Array.from({ length: 256 }, (_, index) =>
    Bot.make({
      id: BotId.make(`bot-${index}${"\0".repeat(36)}`),
      name: `x${"\0".repeat(127)}`,
      description: "\0".repeat(512),
    }),
  )
  expect(Buffer.byteLength(JSON.stringify({ _tag: "DeviceHello", device: first }))).toBeLessThan(
    maxSocketPayloadBytes,
  )
  expect(
    Buffer.byteLength(
      JSON.stringify({ _tag: "DeviceHeartbeat", deviceId: first.id, status: "online", bots }),
    ),
  ).toBeLessThan(maxSocketPayloadBytes)
  expect(Buffer.byteLength(JSON.stringify(Device.make({ ...first, bots })))).toBeGreaterThan(
    2 * 1024 * 1024 - 1024,
  )
  await Effect.runPromise(store.upsertDevice(first))
  await Effect.runPromise(store.heartbeat(first.id, "online", bots))
  const second = Device.make({
    ...first,
    id: orderedDeviceId(maxDevicePageDevices + 2),
    name: "small",
    bots: [],
    capabilities: [],
    workspaces: [],
  })
  await Effect.runPromise(store.upsertDevice(second))

  const preceding = Array.from({ length: maxDevicePageDevices }, (_, i) => orderedDeviceId(i + 1))
  for (const id of preceding) Effect.runSync(store.upsertDevice(testDevice({ id })))
  const read = (after?: DeviceId) =>
    Effect.runPromise(store.listDevicePage(after, "full", { limit: maxInventoryPageDevices }))
  const small = await read()
  expect(small.devices.map((device) => device.id)).toEqual(preceding)
  expect(small.nextCursor).toBe(preceding.at(-1))
  const page = await read(small.nextCursor)
  expect(page.devices.map((device) => device.id)).toEqual([first.id])
  expect(page.nextCursor).toBe(first.id)
  expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(maxDevicePageResponseBytes)
  const finalPage = await read(page.nextCursor)
  expect(finalPage.devices.map((device) => device.id)).toEqual([second.id])
  expect(finalPage.nextCursor).toBeUndefined()
})

it("pages every device exactly once across empty, partial and full page boundaries", () => {
  const { store } = openTestRelay()
  const ids: DeviceId[] = []
  const pageSize = defaultDevicePageSize("full")
  for (let count = 0; count <= 2 * pageSize + 1; count++) {
    if (count > 0) {
      const id = orderedDeviceId(count)
      Effect.runSync(store.upsertDevice(testDevice({ id, name: `device-${count}` })))
      ids.push(id)
    }
    let cursor: DeviceId | undefined
    for (let start = 0; start < Math.max(1, count); start += pageSize) {
      const page = Effect.runSync(store.listDevicePage(cursor))
      const expected = ids.slice(start, start + pageSize)
      expect(page.devices.map((device) => device.id)).toEqual(expected)
      expect(page.nextCursor).toBe(start + expected.length < count ? expected.at(-1) : undefined)
      cursor = page.nextCursor
    }
  }
})

it.each([
  ["assigned", "disconnect"],
  ["running", "disconnect"],
  ["legacy running", "disconnect"],
  ["legacy assigned", "disconnect"],
  ["legacy assigned", "restart"],
  ["legacy assigned", "upgrade"],
  ["legacy assigned", "reconnect"],
  ["legacy running", "reconnect"],
] as const)(
  "waits for cancellation acknowledgement for %s coding work after %s",
  async (status, interruption) => {
    const database = new Database(":memory:")
    let runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
    try {
      let store = await runtime.runPromise(RelayStore.Service)
      const device = testDevice({ name: "interrupted-target" })
      await Effect.runPromise(store.upsertDevice(device))
      const task = await Effect.runPromise(
        store.createDelegation({ prompt: "Working" }, device.id, "owner"),
      )
      const assigned = (await Effect.runPromise(store.assignTask(task.id))).work
      if (status === "running" || status === "legacy running")
        await Effect.runPromise(store.acceptTask(task.id, device.id, assigned.runId))
      if (status === "legacy assigned" || status === "legacy running")
        database.query("UPDATE tasks SET run_id = NULL WHERE id = ?").run(task.id)
      if (interruption === "upgrade") {
        const unsent = await Effect.runPromise(
          store.createDelegation({ prompt: "Never assigned" }, device.id, "owner"),
        )
        database.query("UPDATE tasks SET status = 'queued' WHERE id = ?").run(task.id)
        await runtime.dispose()
        runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
        store = await runtime.runPromise(RelayStore.Service)
        expect((await Effect.runPromise(store.requestCancellation(unsent.id))).status).toBe(
          "cancelled",
        )
        await Effect.runPromise(store.acknowledgeCompletion(unsent.id, "owner"))
      } else {
        await Effect.runPromise(
          interruption === "restart" ? store.recover() : store.requeueTasksFor(device.id),
        )
      }
      const interrupted = await Effect.runPromise(store.getTask(task.id))
      if (interruption === "reconnect") {
        const reassigned = (await Effect.runPromise(store.assignTask(task.id))).work
        expect(reassigned.runId).toBe(interrupted.runId)
      }
      const cancelling = await Effect.runPromise(store.requestCancellation(task.id))
      expect(cancelling.status).toBe("cancelling")
      expect(cancelling.runId).toBe(interrupted.runId)
      expect(cancelling.completedAt).toBeUndefined()
      expect(
        (await Effect.runPromise(store.pendingCancellationsFor(device.id))).map((item) => item.id),
      ).toContain(task.id)
      expect((await Effect.runPromise(store.inboxFor("owner"))).items).toEqual([])
      expect(
        await Effect.runPromise(
          store.acknowledgeCancellation(task.id, device.id, interrupted.runId),
        ),
      ).toMatchObject({ status: "cancelled" })
      expect(
        (await Effect.runPromise(store.inboxFor("owner"))).items.map((item) => item.id),
      ).toEqual([task.id])
    } finally {
      await runtime.dispose()
      database.close()
    }
  },
)

it.each(["disconnect", "restart"] as const)(
  "replays running work before an older answered clarification after %s",
  async (interruption) => {
    const database = new Database(":memory:")
    const runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
    try {
      const store = await runtime.runPromise(RelayStore.Service)
      const device = testDevice({
        name: "replay-target",
        capabilities: [{ id: "task-clarification", label: "Clarification" }],
      })
      await Effect.runPromise(store.upsertDevice(device))
      const older = await Effect.runPromise(
        store.createDelegation({ prompt: "Ask before continuing" }, device.id, "owner"),
      )
      const firstTurn = (await Effect.runPromise(store.assignTask(older.id))).work
      if (firstTurn.runId === undefined) throw new Error("Missing questioning turn")
      await Effect.runPromise(store.acceptTask(older.id, device.id, firstTurn.runId))
      database
        .query("UPDATE tasks SET created_at = ?, started_at = ? WHERE id = ?")
        .run("2026-01-01T00:00:00.000Z", "2026-01-01T00:00:01.000Z", older.id)
      const question = await Effect.runPromise(
        store.requestTaskInput(
          older.id,
          device.id,
          Schema.decodeUnknownSync(RequestTaskInput)({
            runId: firstTurn.runId,
            question: "Which branch?",
          }),
        ),
      )
      await Effect.runPromise(
        store.finishTask(older.id, device.id, "Asked", undefined, undefined, firstTurn.runId),
      )
      const newer = await Effect.runPromise(
        store.createDelegation({ prompt: "Keep working" }, device.id, "owner"),
      )
      const active = (await Effect.runPromise(store.assignTask(newer.id))).work
      if (active.runId === undefined) throw new Error("Missing active turn")
      await Effect.runPromise(store.acceptTask(newer.id, device.id, active.runId))
      const answered = await Effect.runPromise(
        store.answerTaskInput(
          older.id,
          "owner",
          Schema.decodeUnknownSync(AnswerTaskInput)({ requestId: question.id, answer: "main" }),
        ),
      )
      expect(answered.startedAt).toBe("2026-01-01T00:00:01.000Z")
      expect((await Effect.runPromise(store.assignTask(older.id))).work.status).toBe("queued")
      await Effect.runPromise(
        interruption === "restart" ? store.recover() : store.requeueTasksFor(device.id),
      )
      const pending = await Effect.runPromise(store.pendingTasksFor(device.id))
      expect(pending.map((task) => task.id)).toEqual([newer.id, older.id])
      for (const task of pending) await Effect.runPromise(store.assignTask(task.id))
      expect(
        await Effect.runPromise(store.acceptTask(newer.id, device.id, active.runId)),
      ).toMatchObject({
        status: "running",
        runId: active.runId,
      })
      expect(await Effect.runPromise(store.getTask(older.id))).toMatchObject({
        status: "queued",
        runId: answered.runId,
      })
      await Effect.runPromise(
        store.reportTaskProgress(
          newer.id,
          device.id,
          Schema.decodeUnknownSync(TaskProgressInput)({ note: "Still working" }).note,
        ),
      )
      expect(
        await Effect.runPromise(
          store.requestTaskInput(
            newer.id,
            device.id,
            Schema.decodeUnknownSync(RequestTaskInput)({
              runId: active.runId,
              question: "Which tests?",
            }),
          ),
        ),
      ).toMatchObject({ question: "Which tests?" })
    } finally {
      await runtime.dispose()
      database.close()
    }
  },
)

it("persists the latest progress, restricts its target, and clears it on recovery and completion", async () => {
  const database = await temporaryStore()
  const store = await database.open()
  const device = testDevice({ name: "progress-target" })
  await Effect.runPromise(store.upsertDevice(device))
  const task = await Effect.runPromise(
    store.createDelegation({ prompt: "Build" }, device.id, "owner"),
  )
  const first = Schema.decodeUnknownSync(TaskProgressInput)({ note: "Running tests" })
  const second = Schema.decodeUnknownSync(TaskProgressInput)({ note: "Building package" })
  await expect(
    Effect.runPromise(store.reportTaskProgress(task.id, device.id, first.note)),
  ).rejects.toMatchObject({ status: 409 })
  await Effect.runPromise(store.assignTask(task.id))
  await Effect.runPromise(store.acceptTask(task.id, device.id))
  await expect(
    Effect.runPromise(store.reportTaskProgress(task.id, makeDeviceId(), first.note)),
  ).rejects.toMatchObject({ status: 403 })
  await Effect.runPromise(store.reportTaskProgress(task.id, device.id, first.note))
  const latest = await Effect.runPromise(store.reportTaskProgress(task.id, device.id, second.note))
  expect((await Effect.runPromise(store.getTask(task.id))).progress).toEqual(latest)
  expect((await Effect.runPromise(store.traceTask(task.id))).progress).toEqual(latest)
  const recovered = await database.open()
  expect((await Effect.runPromise(recovered.getTask(task.id))).progress).toEqual(latest)
  await Effect.runPromise(recovered.recover())
  expect((await Effect.runPromise(recovered.getTask(task.id))).progress).toBeUndefined()
  await Effect.runPromise(recovered.assignTask(task.id))
  await Effect.runPromise(recovered.acceptTask(task.id, device.id))
  await Effect.runPromise(recovered.reportTaskProgress(task.id, device.id, first.note))
  await Effect.runPromise(recovered.requeueTasksFor(device.id))
  expect((await Effect.runPromise(recovered.getTask(task.id))).progress).toBeUndefined()
  await Effect.runPromise(recovered.assignTask(task.id))
  await Effect.runPromise(recovered.acceptTask(task.id, device.id))
  await Effect.runPromise(recovered.reportTaskProgress(task.id, device.id, first.note))
  await Effect.runPromise(recovered.finishTask(task.id, device.id, "Done"))
  expect((await Effect.runPromise(recovered.getTask(task.id))).progress).toBeUndefined()
  await expect(
    Effect.runPromise(recovered.reportTaskProgress(task.id, device.id, second.note)),
  ).rejects.toMatchObject({ status: 409 })
})

it("reads queue depth, pending assignments and due batches in index order", async () => {
  const database = new Database(":memory:")
  const runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
  try {
    const store = runtime.runSync(RelayStore.Service)
    const device = makeDeviceId()
    const queries = vi.spyOn(database, "query")
    Effect.runSync(store.listDevices())
    Effect.runSync(store.pendingTasksFor(device))
    Effect.runSync(store.expireTasks())
    const [list, pending, due] = queries.mock.calls.map(([sql]) => sql)
    queries.mockRestore()
    if (!list || !pending || !due) throw new Error("Expected device, queue and deadline lookups")
    const deadline = queryPlan(database, due, new Date().toISOString())
    expect(deadline).toContainEqual(expect.stringContaining("tasks_pending_deadline"))
    expect(deadline).not.toContainEqual(expect.stringContaining("TEMP B-TREE"))
    for (const plan of [queryPlan(database, list), queryPlan(database, pending, device, device)]) {
      const lookups = plan.filter((step) => step.startsWith("SEARCH tasks"))
      expect(lookups.length).toBeGreaterThan(0)
      for (const step of lookups) expect(step).toContain("USING COVERING INDEX")
    }
  } finally {
    await runtime.dispose()
    database.close()
  }
})

it("derives queue depth and oldest wait from tasks through dispatch and reconnect", async () => {
  const { store } = openTestRelay()
  vi.useFakeTimers({ toFake: ["Date"] })
  try {
    vi.setSystemTime(new Date("2026-09-30T00:00:00Z"))
    const device = testDevice({ name: "queue-target" })
    const peer = Device.make({ ...device, id: makeDeviceId(), name: "queue-peer" })
    await Effect.runPromise(store.upsertDevice(device))
    await Effect.runPromise(store.upsertDevice(peer))
    const first = await Effect.runPromise(
      store.createDelegation({ prompt: "First" }, device.id, "owner"),
    )
    vi.setSystemTime(new Date("2026-09-30T00:01:00Z"))
    const second = await Effect.runPromise(
      store.createDelegation({ prompt: "Second" }, device.id, "owner"),
    )
    const other = await Effect.runPromise(
      store.createDelegation({ prompt: "Other" }, peer.id, "owner"),
    )
    const queue = async (id = device.id) =>
      (await Effect.runPromise(store.listDevices())).find((item) => item.id === id)?.queue

    expect(await queue()).toEqual({ queued: 2, oldestQueuedAt: first.createdAt })
    expect(await queue(peer.id)).toEqual({ queued: 1, oldestQueuedAt: other.createdAt })
    await Effect.runPromise(store.assignTask(first.id))
    expect(await queue()).toEqual({ queued: 1, oldestQueuedAt: second.createdAt })
    await Effect.runPromise(store.acceptTask(first.id, device.id))
    await Effect.runPromise(store.requestCancellation(first.id))
    await Effect.runPromise(store.requestCancellation(second.id))
    expect(await queue()).toEqual({ queued: 0 })

    await Effect.runPromise(store.assignTask(other.id))
    await Effect.runPromise(store.acceptTask(other.id, peer.id))
    expect(await queue(peer.id)).toEqual({ queued: 0 })
    await Effect.runPromise(store.requeueTasksFor(peer.id))
    await Effect.runPromise(store.markDeviceOffline(peer.id))
    expect(await queue(peer.id)).toEqual({ queued: 1, oldestQueuedAt: other.createdAt })
  } finally {
    vi.useRealTimers()
  }
})

it.each([
  ["codex", "failed"],
  ["claude-code", "completed"],
  ["opencode", "completed"],
] as const)(
  "a queued %s follow-up resumes only its own %s session after the store reopens",
  async (provider, outcome) => {
    const database = await temporaryStore()
    const store = await database.open()
    const device = testDevice({
      name: "session-device",
      providers: ["codex", "opencode", "claude-code"],
    })
    await Effect.runPromise(store.upsertDevice(device))
    const first = await Effect.runPromise(
      store.createDelegation({ prompt: "Start", provider }, device.id, "owner"),
    )
    await Effect.runPromise(store.assignTask(first.id))
    await Effect.runPromise(store.acceptTask(first.id, device.id))
    const followup = await Effect.runPromise(
      store.createDelegation(
        { prompt: "Continue", provider, threadId: first.threadId },
        device.id,
        "owner",
      ),
    )
    expect((await Effect.runPromise(store.assignTask(followup.id))).work.status).toBe("queued")
    await Effect.runPromise(
      outcome === "failed"
        ? store.failTask(first.id, device.id, "Usage limit", undefined, "first-session")
        : store.finishTask(first.id, device.id, "Answer", "first-session"),
    )
    const otherProvider = provider === "codex" ? "opencode" : "codex"
    const other = await Effect.runPromise(
      store.createDelegation(
        { prompt: "Review", provider: otherProvider, threadId: first.threadId },
        device.id,
        "owner",
      ),
    )
    await Effect.runPromise(store.finishTask(other.id, device.id, "Reviewed", "other-session"))
    const recovered = await database.open()
    await Effect.runPromise(recovered.recover())
    expect((await Effect.runPromise(recovered.assignTask(followup.id))).work).toMatchObject({
      status: "assigned",
      providerSessionId: "first-session",
    })
  },
)

it("reports a failed encrypted session commit without hiding the next disconnect", async () => {
  const database = await temporaryStore()
  const store = await database.open()
  const run = Effect.runSync
  const ticket = run(store.createPairing({ label: "Worker", roles: ["device"] }))
  const [worker] = run(store.exchangePairing(ticket.token)).credentials
  if (!worker?.session.deviceId) throw new Error("Expected a paired worker")
  run(store.upsertDevice(testDevice({ id: worker.session.deviceId })))

  // Fail at commit, after SQLite has produced the UPDATE ... RETURNING row.
  const setup = new Database(database.path)
  try {
    expect(setup.encrypted).toBe(true)
    setup.exec(`
      UPDATE auth_sessions SET last_seen_at = '2000-01-01T00:00:00.000Z';
      CREATE UNIQUE INDEX seen ON auth_sessions(last_seen_at);
      CREATE TABLE pinned (seen TEXT REFERENCES auth_sessions(last_seen_at) DEFERRABLE INITIALLY DEFERRED);
      INSERT INTO pinned SELECT last_seen_at FROM auth_sessions;
    `)
  } finally {
    setup.close()
  }

  const online = run(store.overviewRevisions)?.watch
  expect.soft(() => run(store.renewAuthSession(worker.session.id))).toThrow(/FOREIGN KEY/)
  run(store.markDeviceOffline(worker.session.deviceId))
  expect(run(store.overviewRevisions)?.watch).not.toBe(online)
})

it.each([
  ["client", "device"],
  ["device", "client"],
] as const)(
  "attributes registered full-worker requests regardless of pairing role order (%s, %s)",
  async (firstRole, secondRole) => {
    const { runtime, store } = openTestRelay()
    const pairing = await Effect.runPromise(
      store.createPairing({ label: "Worker", roles: [firstRole, secondRole] }),
    )
    const paired = await Effect.runPromise(store.exchangePairing(pairing.token))
    const client = paired.credentials.find(({ session }) => session.role === "client")
    const worker = paired.credentials.find(({ session }) => session.role === "device")
    if (client === undefined || worker?.session.deviceId === undefined) {
      throw new Error("Expected full-worker credentials")
    }
    expect(client.session.deviceId).toBe(worker.session.deviceId)
    const principal = await Effect.runPromise(store.authenticateSession(client.token, "client"))
    if (principal === undefined) throw new Error("Expected authenticated client")
    expect(principal.deviceId).toBe(worker.session.deviceId)
    const peer = testDevice({ name: "b-peer", hostname: "peer.local" })
    await Effect.runPromise(store.upsertDevice(peer))
    const early = await Effect.runPromise(
      store.createDelegation({ prompt: "Before registration" }, peer.id, principal),
    )
    expect(early.sourceDeviceId).toBeUndefined()
    await Effect.runPromise(
      store.upsertDevice({ ...peer, id: worker.session.deviceId, name: "a-source" }),
    )
    const { targetDeviceId: target } = await runtime.runPromise(
      resolveDelegation({ prompt: "Work on a peer" }, principal.deviceId),
    )
    expect(target).toBe(peer.id)
    const task = await Effect.runPromise(
      store.createDelegation({ prompt: "After registration" }, target, principal),
    )
    expect(task.sourceDeviceId).toBe(worker.session.deviceId)
    expect((await Effect.runPromise(store.threadContext(task.threadId))).messages[0]).toMatchObject(
      {
        authorName: "Remote agent",
        deviceId: worker.session.deviceId,
      },
    )

    const clientOnlyPairing = await Effect.runPromise(
      store.createPairing({ label: "Client", roles: ["client"] }),
    )
    const clientOnly = await Effect.runPromise(store.exchangePairing(clientOnlyPairing.token))
    expect(clientOnly.credentials[0]?.session.deviceId).toBeUndefined()
  },
)

it("keeps completion inboxes private to each client and retains acknowledgements", async () => {
  const database = await temporaryStore()
  const store = await database.open()
  const device = testDevice({ name: "inbox-target" })
  await Effect.runPromise(store.upsertDevice(device))
  const pair = async (label: string) => {
    const invite = await Effect.runPromise(store.createPairing({ label, roles: ["client"] }))
    const joined = await Effect.runPromise(store.exchangePairing(invite.token))
    const session = joined.credentials[0]?.session
    if (session === undefined) throw new Error("Expected client session")
    return session
  }
  const firstClient = await pair("First")
  const secondClient = await pair("Second")
  const completed = await Effect.runPromise(
    store.createDelegation({ prompt: "Find the cause" }, device.id, firstClient),
  )
  const pending = await Effect.runPromise(
    store.createDelegation({ prompt: "Still running" }, device.id, firstClient),
  )
  const failed = await Effect.runPromise(
    store.createDelegation({ prompt: "Other client's work" }, device.id, secondClient),
  )
  const ownerTask = await Effect.runPromise(
    store.createDelegation({ prompt: "Owner's work" }, device.id, "owner"),
  )
  await Effect.runPromise(store.finishTask(completed.id, device.id, "😀".repeat(600)))
  await Effect.runPromise(store.failTask(failed.id, device.id, "Provider failed"))
  await Effect.runPromise(store.requestCancellation(ownerTask.id))

  expect(await Effect.runPromise(store.inboxFor(firstClient))).toEqual({
    items: [
      expect.objectContaining({
        id: completed.id,
        status: "completed",
        promptPreview: "Find the cause",
        resultPreview: "😀".repeat(512),
      }),
    ],
    hasMore: false,
  })
  expect((await Effect.runPromise(store.inboxFor(secondClient))).items[0]?.id).toBe(failed.id)
  expect((await Effect.runPromise(store.inboxFor("owner"))).items[0]?.id).toBe(ownerTask.id)
  expect(pending.status).toBe("queued")
  await expect(
    Effect.runPromise(store.acknowledgeCompletion(completed.id, secondClient)),
  ).rejects.toMatchObject({ message: `Unknown inbox task ${completed.id}` })
  await Effect.runPromise(store.acknowledgeCompletion(completed.id, firstClient))
  await Effect.runPromise(store.acknowledgeCompletion(completed.id, firstClient))
  const recovered = await database.open()
  expect(await Effect.runPromise(recovered.inboxFor(firstClient))).toEqual({
    items: [],
    hasMore: false,
  })
  expect((await Effect.runPromise(recovered.inboxFor(secondClient))).items[0]?.id).toBe(failed.id)
})

it("lists only the caller's tasks, newest first, and pages past simultaneous submissions", async () => {
  const database = new Database(":memory:")
  const runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
  onTestFinished(async () => {
    await runtime.dispose()
    database.close()
  })
  const store = await runtime.runPromise(RelayStore.Service)
  const run = Effect.runSync
  const device = testDevice({ name: "studio" })
  run(store.upsertDevice(device))
  const invite = run(store.createPairing({ label: "Laptop", roles: ["client"] }))
  const laptop = run(store.exchangePairing(invite.token)).credentials[0]?.session
  if (laptop === undefined) throw new Error("Expected client session")

  const running = run(store.createDelegation({ prompt: "Still running" }, device.id, "owner"))
  const sent = [running.id]
  for (let index = 0; index < 21; index += 1) {
    const task = run(store.createDelegation({ prompt: `Task ${index}` }, device.id, "owner"))
    run(store.finishTask(task.id, device.id, "Done"))
    sent.push(task.id)
  }
  database.exec("UPDATE tasks SET created_at = '2026-01-01T00:00:00.000Z'")
  const other = run(store.createDelegation({ prompt: "Laptop's work" }, device.id, laptop))
  const newest = run(store.createDelegation({ prompt: "漢".repeat(200) }, device.id, "owner"))

  const queries = vi.spyOn(database, "query")
  const first = run(store.listTasks("owner", { active: false }))
  const active = run(store.listTasks("owner", { active: true }))
  const [listQuery, activeQuery] = queries.mock.calls
    .map(([sql]) => sql)
    .filter((sql) => sql.includes("AS prompt_preview"))
  queries.mockRestore()
  if (!listQuery || !activeQuery) throw new Error("Expected both task list queries")
  expect(queryPlan(database, listQuery, "owner")).toContainEqual(
    expect.stringContaining("USING COVERING INDEX tasks_requester_recent (requester_id=?)"),
  )
  expect(queryPlan(database, activeQuery, "owner")).toContainEqual(
    expect.stringContaining("tasks_requester_active (requester_id=?)"),
  )

  expect(first.items[0]).toEqual({
    id: newest.id,
    threadId: newest.threadId,
    status: "queued",
    provider: "codex",
    targetDeviceId: device.id,
    targetDeviceName: "studio",
    promptPreview: "漢".repeat(160),
    createdAt: newest.createdAt,
  })
  expect(first.items).toHaveLength(20)
  expect(first.hasMore).toBe(true)
  const rest = run(store.listTasks("owner", { active: false, after: first.nextCursor }))
  expect(rest).toMatchObject({ hasMore: false })
  expect([...first.items, ...rest.items].map((item) => item.id).sort()).toEqual(
    [newest.id, ...sent].sort(),
  )

  expect(active.items.map((item) => item.id)).toEqual([newest.id, running.id])
  run(store.finishTask(newest.id, device.id, "Done"))
  expect(run(store.listTasks("owner", { active: true })).items.map((item) => item.id)).toEqual([
    running.id,
  ])
  expect(run(store.listTasks(laptop, { active: false })).items.map((item) => item.id)).toEqual([
    other.id,
  ])
})

it("distinguishes an empty completion from an absent result in inbox previews", async () => {
  const { store } = openTestRelay()
  const device = testDevice()
  await Effect.runPromise(store.upsertDevice(device))
  const task = await Effect.runPromise(
    store.createDelegation({ prompt: "No output expected" }, device.id, "owner"),
  )
  await Effect.runPromise(store.finishTask(task.id, device.id, ""))
  const entry = (await Effect.runPromise(store.inboxFor("owner"))).items[0]
  expect(entry?.resultPreview).toBe("")
  expect(entry?.errorPreview).toBeUndefined()
  expect(await Effect.runPromise(store.acknowledgeCompletion(task.id, "owner"))).toEqual(entry)
})

it("keeps NUL-separated text in inbox previews and counts whole Unicode characters", async () => {
  const { store } = openTestRelay()
  const device = testDevice()
  await Effect.runPromise(store.upsertDevice(device))
  const prompt = "\0" + "a".repeat(157) + "𐐀漢"
  const result = "one.ts\0two.ts\n" + "𐐀".repeat(498)
  const task = await Effect.runPromise(
    store.createDelegation({ prompt: prompt + "more" }, device.id, "owner"),
  )
  await Effect.runPromise(store.finishTask(task.id, device.id, result + "more"))
  const entry = (await Effect.runPromise(store.inboxFor("owner"))).items[0]
  expect(entry).toMatchObject({ promptPreview: prompt, resultPreview: result })
  expect(await Effect.runPromise(store.acknowledgeCompletion(task.id, "owner"))).toEqual(entry)

  const failed = await Effect.runPromise(
    store.createDelegation({ prompt: "Check files" }, device.id, "owner"),
  )
  await Effect.runPromise(store.failTask(failed.id, device.id, "missing\0two.ts"))
  expect((await Effect.runPromise(store.inboxFor("owner"))).items[0]?.errorPreview).toBe(
    "missing\0two.ts",
  )
})

it("pages past simultaneous completions even if an earlier entry is acknowledged", async () => {
  const database = new Database(":memory:")
  const runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
  try {
    const store = await runtime.runPromise(RelayStore.Service)
    const device = testDevice({ name: "inbox-target" })
    await Effect.runPromise(store.upsertDevice(device))
    for (let index = 0; index < 21; index += 1) {
      const task = await Effect.runPromise(
        store.createDelegation({ prompt: `Task ${index}` }, device.id, "owner"),
      )
      await Effect.runPromise(store.finishTask(task.id, device.id, "Done"))
    }
    database.exec("UPDATE tasks SET completed_at = '2026-01-01T00:00:00.000Z'")
    const queries = vi.spyOn(database, "query")
    const firstPage = await Effect.runPromise(store.inboxFor("owner"))
    const inboxQuery = queries.mock.calls.find(([sql]) => sql.includes("AS prompt_preview"))?.[0]
    queries.mockRestore()
    if (inboxQuery === undefined) throw new Error("Expected an inbox query")
    const plan = queryPlan(database, inboxQuery, "owner")
    expect(plan).not.toContain("USE TEMP B-TREE FOR ORDER BY")
    expect(plan.some((detail) => detail.includes("USING INDEX tasks_unseen_inbox"))).toBe(true)
    expect(firstPage.items).toHaveLength(20)
    expect(firstPage.hasMore).toBe(true)
    const cursor = firstPage.nextCursor
    if (!cursor) throw new Error("Expected an inbox cursor")
    const tail = await Effect.runPromise(store.inboxFor("owner", cursor))
    expect(tail.items).toHaveLength(1)
    expect(tail.hasMore).toBe(false)
    expect(tail.nextCursor).toBeUndefined()
    expect(new Set([...firstPage.items, ...tail.items].map((item) => item.id)).size).toBe(21)
    const first = firstPage.items[0]
    if (first === undefined) throw new Error("Expected an inbox task")
    await Effect.runPromise(store.acknowledgeCompletion(first.id, "owner"))
    const nextPage = await Effect.runPromise(store.inboxFor("owner"))
    expect(nextPage.items).toHaveLength(20)
    expect(nextPage.hasMore).toBe(false)
    expect(nextPage.items).not.toContainEqual(expect.objectContaining({ id: first.id }))
    expect(await Effect.runPromise(store.inboxFor("owner", cursor))).toEqual(tail)

    const updates = vi.spyOn(database, "query")
    expect(await Effect.runPromise(store.clearInbox("owner"))).toEqual({ cleared: 20 })
    const clearQuery = updates.mock.calls[0]?.[0]
    updates.mockRestore()
    if (!clearQuery) throw new Error("Expected an inbox update")
    expect(queryPlan(database, clearQuery, new Date().toISOString(), "owner")).toContainEqual(
      expect.stringContaining("tasks_unseen_inbox (requester_id=?)"),
    )
  } finally {
    await runtime.dispose()
    database.close()
  }
})

it("shows work that just finished before a backlog of unread results", () => {
  const database = new Database(":memory:")
  const runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
  onTestFinished(async () => {
    await runtime.dispose()
    database.close()
  })
  const store = runtime.runSync(RelayStore.Service)
  const run = Effect.runSync
  const device = testDevice()
  run(store.upsertDevice(device))
  const finished = Array.from({ length: 25 }, (_, day) => {
    const { id } = run(store.createDelegation({ prompt: "Check the build" }, device.id, "owner"))
    run(store.finishTask(id, device.id, "Done"))
    database
      .query("UPDATE tasks SET completed_at = ? WHERE id = ?")
      .run(new Date(Date.UTC(2026, 9, 1 + day)).toISOString(), id)
    return id
  })

  const first = run(store.inboxFor("owner"))
  const second = run(store.inboxFor("owner", first.nextCursor))
  expect([...first.items, ...second.items].map((item) => item.id)).toEqual(finished.reverse())
  expect(second.hasMore).toBe(false)
})

it("clears the whole backlog but keeps open questions, later results and other inboxes", () => {
  const { store } = openTestRelay()
  const run = Effect.runSync
  const device = testDevice({
    capabilities: [{ id: "task-clarification", label: "Clarification" }],
  })
  run(store.upsertDevice(device))
  const invite = run(store.createPairing({ label: "Laptop", roles: ["client"] }))
  const laptop = run(store.exchangePairing(invite.token)).credentials[0]?.session
  if (laptop === undefined) throw new Error("Expected client session")
  const send = (principal: typeof laptop | "owner" = "owner") =>
    run(store.createDelegation({ prompt: "Check the build" }, device.id, principal)).id
  const unread = (principal: typeof laptop | "owner" = "owner") =>
    run(store.inboxFor(principal)).items.map((item) => item.id)

  const question = send()
  const { runId } = run(store.assignTask(question)).work
  if (runId === undefined) throw new Error("Expected a run")
  run(store.acceptTask(question, device.id, runId))
  run(
    store.requestTaskInput(
      question,
      device.id,
      Schema.decodeUnknownSync(RequestTaskInput)({ runId, question: "Which version?" }),
    ),
  )
  run(store.finishTask(question, device.id, "Asked", undefined, undefined, runId))
  const running = send()
  const others = send(laptop)
  run(store.finishTask(others, device.id, "Done"))
  for (let index = 0; index < 25; index += 1) run(store.finishTask(send(), device.id, "Done"))

  expect(run(store.clearInbox("owner"))).toEqual({ cleared: 25 })
  expect(unread()).toEqual([question])
  expect(unread(laptop)).toEqual([others])
  run(store.finishTask(running, device.id, "Done"))
  expect(unread().sort()).toEqual([question, running].sort())
})

it("migrates the inbox index without changing mixed-state ordering or visibility", async () => {
  const database = new Database(":memory:")
  let runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
  try {
    const store = await runtime.runPromise(RelayStore.Service)
    const device = testDevice({ name: "inbox-target", status: "offline" })
    await Effect.runPromise(store.upsertDevice(device))
    const seed = await Effect.runPromise(
      store.createDelegation({ prompt: "Queued work" }, device.id, "owner"),
    )
    const id = (suffix: number) => `00000000-0000-4000-8000-${String(suffix).padStart(12, "0")}`
    const question = { id: id(100), question: "Which branch?", at: "2026-10-01T00:00:00.000Z" }
    const insert = database.query(`INSERT INTO tasks (
      id, thread_id, prompt, provider, status, requester_id, completion_seen_at,
      target_device_id, created_at, updated_at, completed_at, clarifications_json
    ) SELECT ?, thread_id, prompt, provider, ?, ?, ?, target_device_id, created_at, ?, ?, ?
      FROM tasks WHERE id = ?`)
    const earlier = "2026-10-01T00:00:01.000Z"
    const later = "2026-10-01T00:00:02.000Z"
    const latest = "2026-10-01T00:00:03.000Z"
    insert.run(
      id(4),
      "needs_input",
      "owner",
      null,
      earlier,
      null,
      JSON.stringify([question]),
      seed.id,
    )
    insert.run(id(3), "cancelled", "owner", null, latest, null, null, seed.id)
    insert.run(id(1), "completed", "owner", null, latest, later, null, seed.id)
    insert.run(id(2), "failed", "owner", null, latest, earlier, null, seed.id)
    insert.run(id(5), "completed", "another-requester", null, earlier, earlier, null, seed.id)
    insert.run(id(6), "completed", "owner", earlier, earlier, earlier, null, seed.id)
    const expected = {
      items: [
        expect.objectContaining({ id: id(3), status: "cancelled", completedAt: latest }),
        expect.objectContaining({ id: id(1), status: "completed", completedAt: later }),
        expect.objectContaining({ id: id(4), status: "needs_input", inputRequest: question }),
        expect.objectContaining({ id: id(2), status: "failed", completedAt: earlier }),
      ],
      hasMore: false,
    }
    database.exec(`DROP INDEX tasks_unseen_inbox;
      CREATE INDEX tasks_inbox ON tasks(requester_id, completion_seen_at, completed_at)`)
    expect(await Effect.runPromise(store.inboxFor("owner"))).toEqual(expected)
    await runtime.dispose()

    for (let opening = 0; opening < 2; opening += 1) {
      runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
      const reopened = await runtime.runPromise(RelayStore.Service)
      expect(await Effect.runPromise(reopened.inboxFor("owner"))).toEqual(expected)
      const indexes = database.query<{ readonly name: string }>("PRAGMA index_list(tasks)").all()
      expect(indexes.map((index) => index.name)).toContain("tasks_unseen_inbox")
      expect(indexes.map((index) => index.name)).not.toContain("tasks_inbox")
      await runtime.dispose()
    }
  } finally {
    await runtime.dispose()
    database.close()
  }
})

it("keeps the newest 1,000 trace events without pruning older tasks' traces", async () => {
  const database = await temporaryStore()
  const store = await database.open()
  const device = testDevice()
  const run = Effect.runSync
  run(store.upsertDevice(device))
  const other = run(store.createDelegation({ prompt: "Other" }, device.id, "owner"))
  const task = run(store.createDelegation({ prompt: "Retry" }, device.id, "owner"))
  const db = new Database(database.path)
  onTestFinished(() => db.close())
  const retry = db.query(
    "INSERT INTO task_trace_events (task_id, kind, created_at) VALUES (?, 'requeued', ?)",
  )
  db.transaction(() => {
    for (let i = 0; i < 999; i++) retry.run(task.id, task.createdAt)
  })()
  run(store.assignTask(task.id))

  const counts = db.query("SELECT COUNT(*) AS n FROM task_trace_events WHERE task_id = ?")
  expect(counts.get(other.id)).toEqual({ n: 1 })
  expect(counts.get(task.id)).toEqual({ n: 1_000 })
  expect(run(store.traceTask(task.id)).events.at(-1)?.kind).toBe("assigned")
})

it("bounds outstanding work, serial assignment, and thread context", async () => {
  const { store } = openTestRelay()
  const deviceId = DeviceId.make("11111111-1111-4111-8111-111111111111")
  await Effect.runPromise(store.upsertDevice(testDevice({ id: deviceId, name: "bounded-device" })))

  const first = await Effect.runPromise(
    store.createDelegation(
      { prompt: "x".repeat(131_072), context: "y".repeat(131_072) },
      deviceId,
      "owner",
    ),
  )
  const tasks = [first]
  for (let index = 1; index < 100; index += 1) {
    tasks.push(
      await Effect.runPromise(
        store.createDelegation(
          { threadId: first.threadId, prompt: `queued-${index}` },
          deviceId,
          "owner",
        ),
      ),
    )
  }
  await expect(
    Effect.runPromise(store.createDelegation({ prompt: "overflow" }, deviceId, "owner")),
  ).rejects.toMatchObject({ message: expect.stringContaining("outstanding task limit") })

  const assigned = await Effect.runPromise(store.assignTask(first.id))
  const second = tasks[1]
  if (second === undefined) {
    throw new Error("Expected a second task")
  }
  const stillQueued = await Effect.runPromise(store.assignTask(second.id))
  expect(assigned).toMatchObject({ claimed: true, work: { status: "assigned" } })
  expect(stillQueued).toMatchObject({ claimed: false, work: { status: "queued" } })
  const duplicate = await Effect.runPromise(store.assignTask(first.id))
  expect(duplicate).toEqual({ claimed: false, work: assigned.work })

  const trace = await Effect.runPromise(
    Effect.gen(function* () {
      yield* store.rollbackAssignment(first.id)
      yield* store.assignTask(first.id)
      yield* store.acceptTask(first.id, deviceId)
      yield* store.finishTask(first.id, deviceId, "done")
      return yield* store.traceTask(first.id)
    }),
  )
  expect(trace.events.map((event) => event.kind)).toEqual([
    "queued",
    "assigned",
    "requeued",
    "assigned",
    "running",
    "completed",
  ])
  expect(trace.targetDevice.id).toBe(deviceId)
  expect(trace.truncated).toBe(false)

  const context = await Effect.runPromise(store.threadContext(first.threadId))
  expect(context.truncated).toBe(true)
  expect(new TextEncoder().encode(JSON.stringify(context)).byteLength).toBeLessThan(1_100_000)
})

it("shows the latest message even when its JSON alone exceeds the usual history budget", () => {
  const { store } = openTestRelay()
  const device = testDevice()
  const run = Effect.runSync
  run(store.upsertDevice(device))
  const prompt = "界".repeat(90_000)
  const task = run(store.createDelegation({ prompt }, device.id, "owner"))
  const pending = run(store.threadHistory(task.threadId))
  expect(pending.messages).toHaveLength(1)
  expect(pending.messages[0]?.content).toBe(prompt)
  expect(pending.truncated).toBe(false)

  const { work } = run(store.assignTask(task.id))
  run(store.acceptTask(task.id, device.id, work.runId))
  const result = '"'.repeat(131_072)
  run(store.finishTask(task.id, device.id, result))
  const finished = run(store.threadHistory(task.threadId))
  expect(finished.messages).toHaveLength(1)
  expect(finished.messages[0]?.content).toBe(result)
  expect(finished.truncated).toBe(true)
})

it("keeps the newest messages and tasks within their separate UTF-8 limits", () => {
  const { store } = openTestRelay()
  const device = testDevice()
  const run = Effect.runSync
  run(store.upsertDevice(device))
  const first = run(store.createDelegation({ prompt: "First" }, device.id, "owner"))
  const follow = (prompt: string) =>
    run(store.createDelegation({ threadId: first.threadId, prompt }, device.id, "owner"))
  const large = follow("界".repeat(90_000))
  const last = follow("Last")
  const context = run(store.threadContext(first.threadId))
  expect(context.truncated).toBe(true)
  expect(context.messages.map((message) => message.content)).toEqual(["Last"])
  expect(context.tasks.map((task) => task.id)).toEqual([first.id, large.id, last.id])

  follow("Next")
  const updated = run(store.threadContext(first.threadId))
  expect(updated.messages.map((message) => message.content)).toEqual(["Last", "Next"])
})

it("keeps the latest thread root's target when recent history trims the task", async () => {
  const { store } = openTestRelay()
  const device = testDevice({ name: "thread-worker", providers: ["codex", "grok-bot"] })
  await Effect.runPromise(store.upsertDevice(device))
  const botId = BotId.make("research")
  const root = await Effect.runPromise(
    store.createDelegation({ botId, prompt: "\0".repeat(131_072) }, device.id, "owner"),
  )
  const expectedTarget = { targetDeviceId: device.id, provider: "grok-bot", botId }

  const largeRoot = await Effect.runPromise(store.threadContext(root.threadId))
  expect(largeRoot).toMatchObject({ latestRootTask: expectedTarget, truncated: true, tasks: [] })

  for (let index = 0; index < 20; index += 1) {
    await Effect.runPromise(
      store.createDelegation(
        { threadId: root.threadId, parentTaskId: root.id, prompt: `Child ${index}` },
        device.id,
        "owner",
      ),
    )
  }
  const manyChildren = await Effect.runPromise(store.threadContext(root.threadId))
  expect(manyChildren.latestRootTask).toEqual(expectedTarget)
  expect(manyChildren.tasks).toHaveLength(20)
  expect(manyChildren.tasks.every((task) => task.parentTaskId === root.id)).toBe(true)
})

it("forgets only offline devices and revokes their registration", async () => {
  const database = await temporaryStore()
  createLegacyDeviceTable(database.path)
  const store = await database.open()
  const paired = await Effect.runPromise(
    Effect.gen(function* () {
      const pairing = yield* store.createPairing({
        label: "stale device",
        roles: ["client", "device"],
      })
      return yield* store.exchangePairing(pairing.token)
    }),
  )
  const credential = paired.credentials.find(({ session }) => session.role === "device")
  const deviceId = credential?.session.deviceId
  if (credential === undefined || deviceId === undefined) {
    throw new Error("Expected a device credential")
  }
  const device = testDevice({ id: deviceId, name: "stale-device", status: "offline" })

  const abandoned = await Effect.runPromise(
    Effect.gen(function* () {
      yield* store.upsertDevice(device)
      const operations = yield* store.createUpgradeOperations({ target: "latest", restart: true })
      yield* store.forgetDevice(deviceId)
      return operations[0]
    }),
  )
  if (abandoned === undefined) {
    throw new Error("Expected an abandoned operation")
  }
  await expect(Effect.runPromise(store.listOperations())).resolves.toContainEqual(
    expect.objectContaining({
      id: abandoned.id,
      status: "failed",
      error: "Target device was forgotten by the relay owner",
    }),
  )
  expect(await Effect.runPromise(store.listDevices())).toEqual([])
  for (const pairedCredential of paired.credentials) {
    expect(
      await Effect.runPromise(
        store.authenticateSession(pairedCredential.token, pairedCredential.session.role),
      ),
    ).toBeUndefined()
  }

  await Effect.runPromise(store.upsertDevice(Device.make({ ...device, status: "online" })))
  await expect(Effect.runPromise(store.forgetDevice(deviceId))).rejects.toMatchObject({
    message: expect.stringContaining("must be offline"),
  })
})

it("keeps exactly the latest results after a restart and a failed completion", async () => {
  const database = await temporaryStore(2)
  const store = await database.open()
  const run = Effect.runSync
  const device = testDevice()
  run(store.upsertDevice(device))
  const create = (prompt: string) => run(store.createDelegation({ prompt }, device.id, "owner"))
  const oldest = create("First")
  const retained = create("Second")
  const latest = create("Third")
  vi.useFakeTimers({ toFake: ["Date"] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  run(store.finishTask(oldest.id, device.id, "First result"))
  vi.setSystemTime(Date.now() + 1_000)
  run(store.finishTask(retained.id, device.id, "Second result"))

  const reopened = await database.open()
  const finish = reopened.finishTask(latest.id, device.id, "Third result")
  const connection = new Database(database.path)
  try {
    connection.exec(`CREATE TRIGGER fail_pruning BEFORE DELETE ON tasks
      BEGIN SELECT RAISE(FAIL, 'storage unavailable'); END`)
    expect(run(Effect.flip(finish)).message).toBe("storage unavailable")
    expect(run(reopened.getTask(oldest.id)).result).toBe("First result")
    connection.exec("DROP TRIGGER fail_pruning")
  } finally {
    connection.close()
  }
  run(finish)
  expect(run(Effect.flip(reopened.getTask(oldest.id))).missingRecord).toBe("task")
  expect(run(reopened.getTask(retained.id)).result).toBe("Second result")
  expect(run(reopened.getTask(latest.id)).result).toBe("Third result")
})

it("removes a thread with its last pruned task and keeps threads with retained turns", async () => {
  const database = await temporaryStore(2)
  const store = await database.open()
  const device = testDevice({ name: "thread-history-device" })
  await Effect.runPromise(store.upsertDevice(device))
  const finish = (input: Parameters<typeof store.createDelegation>[0]) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const task = yield* store.createDelegation(input, device.id, "owner")
        yield* store.assignTask(task.id)
        yield* store.acceptTask(task.id, device.id)
        return yield* store.finishTask(task.id, device.id, `Answer to ${input.prompt}`)
      }),
    )
  const first = "a".repeat(71) + "𐐀"
  const second = "𠮷".repeat(72)
  const continued = await finish({ prompt: first + " more" })
  expect((await Effect.runPromise(store.threadContext(continued.threadId))).thread.title).toBe(
    first,
  )
  const abandoned = await finish({ prompt: "Single turn" })
  await finish({ prompt: second + " more", threadId: continued.threadId })
  await finish({ prompt: "Unrelated" })

  await expect(Effect.runPromise(store.threadContext(abandoned.threadId))).rejects.toMatchObject({
    message: `Unknown thread ${abandoned.threadId}`,
  })
  const context = await Effect.runPromise(store.threadContext(continued.threadId))
  expect(context.thread.title).toBe(second)
  expect(context.messages.map((message) => message.content)).toEqual([
    second + " more",
    `Answer to ${second} more`,
  ])
})

it("keeps generated titles recognizable to older relays and leaves custom titles alone", async () => {
  const database = await temporaryStore()
  const store = await database.open()
  const run = Effect.runSync
  const device = testDevice()
  run(store.upsertDevice(device))
  const prefix = "x".repeat(71)
  const prompt = prefix + "𐐀 and more"
  const first = run(store.createDelegation({ prompt }, device.id, "owner"))
  const connection = new Database(database.path)
  try {
    // The cleanup query in 0.16.14 matches the first 72 UTF-16 code units.
    expect(
      connection
        .query("SELECT id FROM threads WHERE id = ? AND title = ?")
        .get(first.threadId, prompt.slice(0, 72)),
    ).toEqual({ id: first.threadId })
  } finally {
    connection.close()
  }
  const title = "𠮷".repeat(36)
  const custom = run(store.createDelegation({ prompt, title }, device.id, "owner"))
  expect(run(store.threadHistory(custom.threadId)).thread.title).toBe(title)
})

it("checks every expired prompt in a thread before replacing its title", () => {
  const { store } = openTestRelay()
  const run = Effect.runSync
  const device = testDevice()
  run(store.upsertDevice(device))
  vi.useFakeTimers({ toFake: ["Date"] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const start = (title: string) => {
    const first = run(store.createDelegation({ prompt: "First", title }, device.id, "owner"))
    const { threadId } = first
    run(store.requestCancellation(first.id))
    const second = run(store.createDelegation({ threadId, prompt: "Second" }, device.id, "owner"))
    run(store.requestCancellation(second.id))
    run(store.createDelegation({ threadId, prompt: "Kept" }, device.id, "owner"))
    return threadId
  }
  const matching = start("Second")
  const custom = start("Project notes")
  vi.setSystemTime(Date.now() + 86_400_000)
  run(store.pruneExpiredHistory(1))
  const history = run(store.threadHistory(matching))
  expect(history.thread.title).toBe("Kept")
  expect(history.messages.map((message) => message.content)).toEqual(["Kept"])
  expect(run(store.threadHistory(custom)).thread.title).toBe("Project notes")
})

it("expires an entire backlog without removing newer turns from the same thread", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2030-01-01") })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const { store } = openTestRelay()
  const run = Effect.runSync
  const device = testDevice()
  run(store.upsertDevice(device))
  const first = run(store.createDelegation({ prompt: "First" }, device.id, "owner"))
  run(store.requestCancellation(first.id))
  const finishTurn = (prompt: string) => {
    const turn = run(
      store.createDelegation({ prompt, threadId: first.threadId }, device.id, "owner"),
    )
    return run(store.requestCancellation(turn.id))
  }
  for (let i = 0; i < 70; i++) finishTurn("Expired")
  vi.setSystemTime("2030-01-03")
  const latest = finishTurn("Keep")
  await Effect.runPromise(store.pruneExpiredHistory(1))
  const history = run(store.threadHistory(first.threadId))
  expect(history.tasks.map((task) => task.id)).toEqual([latest.id])
  expect(history.messages.map((message) => message.content)).toEqual(["Keep"])
  expect(history.thread.title).toBe("Keep")
})

it("expires finished tasks by completion time, retaining active work and used request IDs", () => {
  const { store } = openTestRelay()
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2030-01-01T00:00:00Z") })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const run = Effect.runSync
  const device = testDevice()
  run(store.upsertDevice(device))
  const input = {
    prompt: "Private\0first turn",
    requestId: TaskRequestId.make(crypto.randomUUID()),
    attachments: [{ name: "private.txt", data: "YQ==" }],
  }
  const first = run(store.createDelegation(input, device.id, "owner"))
  const finish = (task: Task) => {
    run(store.assignTask(task.id))
    run(store.acceptTask(task.id, device.id))
    run(store.finishTask(task.id, device.id, "Private reply"))
  }
  finish(first)
  const parent = run(store.createDelegation({ prompt: "Parent" }, device.id, "owner"))
  const child = run(
    store.createDelegation(
      {
        prompt: "Child",
        threadId: parent.threadId,
        parentTaskId: parent.id,
      },
      device.id,
      "owner",
    ),
  )
  finish(parent)
  vi.setSystemTime("2030-01-01T23:59:59Z")
  run(store.pruneExpiredHistory(1))
  expect(run(store.getTask(first.id)).status).toBe("completed")
  const next = run(
    store.createDelegation(
      {
        threadId: first.threadId,
        provider: "opencode",
        prompt: "New turn",
      },
      device.id,
      "owner",
    ),
  )
  vi.setSystemTime("2030-01-02T00:00:00Z")
  run(store.pruneExpiredHistory(1))
  const history = run(store.threadHistory(first.threadId))
  expect(history.thread.title).toBe("New turn")
  expect(history.messages.map((m) => m.content)).toEqual(["New turn"])
  expect(history.tasks.map((t) => t.id)).toEqual([next.id])
  expect(run(Effect.flip(store.listAttachments(first.id))).missingRecord).toBe("task")
  expect(run(Effect.flip(store.findDelegation(input, "owner")))).toMatchObject({ status: 410 })
  expect(run(store.getTask(parent.id)).result).toBe("Private reply")
  expect(run(store.getTask(child.id)).status).toBe("queued")
  finish(child)
  run(store.pruneExpiredHistory(1))
  expect(run(Effect.flip(store.getTask(parent.id))).missingRecord).toBe("task")
  expect(run(store.getTask(child.id)).status).toBe("completed")
})

it("keeps the restricted client's provider session when a queued follow-up outlives its history", () => {
  const { store } = openTestRelay()
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2030-01-01T00:00:00Z") })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const run = Effect.runSync
  const worker = testDevice()
  run(store.upsertDevice(worker))
  const invite = run(
    store.createPairing({ label: "CI", roles: ["client"], scope: { tasks: "own" } }),
  )
  const client = run(store.exchangePairing(invite.token)).credentials[0]?.session
  if (!client) throw new Error("Missing client session")
  const root = run(store.createDelegation({ prompt: "First" }, worker.id, client))
  run(store.assignTask(root.id))
  run(store.acceptTask(root.id, worker.id))
  run(store.finishTask(root.id, worker.id, "Done", "client-session"))
  const session = run(store.sessionFor(root.threadId, worker.id, "codex", client.id))
  const reply = run(
    store.createDelegation(
      { prompt: "Follow up", threadId: root.threadId },
      worker.id,
      client,
      session,
    ),
  )
  vi.setSystemTime("2030-01-04T00:00:00Z")
  run(store.pruneExpiredHistory(1))
  expect(run(Effect.flip(store.getTask(root.id))).missingRecord).toBe("task")
  expect(run(store.assignTask(reply.id)).work.providerSessionId).toBe("client-session")
})

it("keeps a restricted client's provider session when TaskFinished arrives without TaskAccepted", () => {
  const { store } = openTestRelay()
  const run = Effect.runSync
  const worker = testDevice()
  run(store.upsertDevice(worker))
  const invite = run(
    store.createPairing({
      label: "Limited",
      roles: ["client"],
      scope: { tasks: "own", targets: [worker.id] },
    }),
  )
  const client = run(store.exchangePairing(invite.token, "client-only")).credentials[0]?.session
  if (!client) throw new Error("Expected a restricted client session")

  const root = run(store.createDelegation({ prompt: "Start" }, worker.id, client))
  const assigned = run(store.assignTask(root.id, { markDispatched: true })).work
  run(store.finishTask(root.id, worker.id, "Done", "client-session", undefined, assigned.runId))

  expect(run(store.sessionFor(root.threadId, worker.id, "codex", client.id))).toBe("client-session")
  const followup = run(
    store.createDelegation({ prompt: "Continue", threadId: root.threadId }, worker.id, client),
  )
  expect(run(store.assignTask(followup.id)).work.providerSessionId).toBe("client-session")
})

it("keeps a finished child's answer while the parent waits, then forgets child-only sessions", () => {
  const { store } = openTestRelay()
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2030-01-01T00:00:00Z") })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const run = Effect.runSync
  const sender = testDevice()
  const worker = testDevice({ name: "second" })
  run(store.upsertDevice(sender))
  run(store.upsertDevice(worker))
  const root = run(
    store.createDelegation({ prompt: "Parent", title: "My thread" }, sender.id, "owner"),
  )
  run(store.assignTask(root.id))
  run(store.acceptTask(root.id, sender.id))
  const delegate = (prompt: string) =>
    run(
      store.createDelegation(
        {
          prompt,
          parentTaskId: root.id,
          threadId: root.threadId,
        },
        worker.id,
        "owner",
      ),
    )
  const finish = (child: Task) => {
    run(store.assignTask(child.id))
    run(store.acceptTask(child.id, worker.id))
    run(store.finishTask(child.id, worker.id, child.prompt, "child-session"))
  }
  const first = delegate("Friday answer")
  finish(first)
  vi.setSystemTime("2030-01-04T00:00:00Z")
  run(store.pruneExpiredHistory(1))
  expect(run(store.getTask(first.id)).result).toBe("Friday answer")
  const second = delegate("Monday answer")
  finish(second)
  run(store.finishTask(root.id, sender.id, "Done", "parent-session"))
  run(store.pruneExpiredHistory(1))
  expect(run(Effect.flip(store.getTask(first.id))).missingRecord).toBe("task")
  expect(run(store.sessionFor(root.threadId, sender.id, "codex"))).toBe("parent-session")
  expect(run(store.sessionFor(root.threadId, worker.id, "codex"))).toBeUndefined()
  expect(run(store.threadContext(root.threadId)).thread.title).toBe("My thread")
})

it("stores task files with completion, rejects invalid results atomically, and prunes files with tasks", async () => {
  const runtime = ManagedRuntime.make(RelayStore.layer(":memory:", 1))
  try {
    const store = await runtime.runPromise(RelayStore.Service)
    const device = testDevice()
    await Effect.runPromise(store.upsertDevice(device))
    const task = await Effect.runPromise(
      store.createDelegation(
        {
          prompt: "Inspect screenshot",
          attachments: [{ name: "screen.png", data: Buffer.from("image").toString("base64") }],
        },
        device.id,
        "owner",
      ),
    )
    expect(task.inputAttachmentNames).toEqual(["screen.png"])
    expect(
      await Effect.runPromise(store.readAttachment(task.id, AttachmentName.make("screen.png"))),
    ).toEqual(new Uint8Array(Buffer.from("image")))
    expect(await Effect.runPromise(store.listAttachments(task.id))).toEqual([
      { name: "screen.png", direction: "input", bytes: 5 },
    ])
    await Effect.runPromise(store.assignTask(task.id))
    await Effect.runPromise(store.acceptTask(task.id, device.id))
    const output = [{ name: "report.txt" as const, data: Buffer.from("answer").toString("base64") }]
    await expect(
      Effect.runPromise(store.finishTask(task.id, makeDeviceId(), "Done", undefined, output)),
    ).rejects.toBeDefined()
    await expect(
      Effect.runPromise(
        store.finishTask(task.id, device.id, "Done", undefined, [
          { name: "oversized", data: Buffer.alloc(maxAttachmentBytes + 1).toString("base64") },
        ]),
      ),
    ).rejects.toBeDefined()
    expect((await Effect.runPromise(store.getTask(task.id))).status).toBe("running")
    await Effect.runPromise(store.finishTask(task.id, device.id, "Done", undefined, output))
    expect(await Effect.runPromise(store.listAttachments(task.id))).toEqual([
      { name: "screen.png", direction: "input", bytes: 5 },
      { name: "report.txt", direction: "output", bytes: 6 },
    ])
    await Effect.runPromise(
      store.finishTask(task.id, device.id, "Duplicate", undefined, [
        { name: "late.txt", data: Buffer.from("late").toString("base64") },
      ]),
    )
    expect(await Effect.runPromise(store.listAttachments(task.id))).toHaveLength(2)

    const next = await Effect.runPromise(
      store.createDelegation({ prompt: "Next" }, device.id, "owner"),
    )
    await Effect.runPromise(store.assignTask(next.id))
    await Effect.runPromise(store.acceptTask(next.id, device.id))
    await Effect.runPromise(store.finishTask(next.id, device.id, "Done"))
    await expect(Effect.runPromise(store.listAttachments(task.id))).rejects.toMatchObject({
      missingRecord: "task",
    })
    await expect(
      Effect.runPromise(store.readAttachment(task.id, AttachmentName.make("screen.png"))),
    ).rejects.toMatchObject({ missingRecord: "task" })
    expect(await Effect.runPromise(store.listAttachments(next.id))).toEqual([])
  } finally {
    await runtime.dispose()
  }
})

it("keeps input files across relay recovery before completion", async () => {
  const database = await temporaryStore()
  const store = await database.open()
  const device = testDevice()
  await Effect.runPromise(store.upsertDevice(device))
  const task = await Effect.runPromise(
    store.createDelegation(
      {
        prompt: "Inspect",
        attachments: [{ name: "report.txt", data: Buffer.from("input").toString("base64") }],
      },
      device.id,
      "owner",
    ),
  )
  await Effect.runPromise(store.assignTask(task.id))
  await Effect.runPromise(store.acceptTask(task.id, device.id))
  const recovered = await database.open()
  await Effect.runPromise(recovered.recover())
  expect((await Effect.runPromise(recovered.getTask(task.id))).status).toBe("queued")
  expect(await Effect.runPromise(recovered.listAttachments(task.id))).toEqual([
    { name: "report.txt", direction: "input", bytes: 5 },
  ])
  await Effect.runPromise(recovered.assignTask(task.id))
  await Effect.runPromise(recovered.acceptTask(task.id, device.id))
  await Effect.runPromise(
    recovered.finishTask(task.id, device.id, "Done", undefined, [
      { name: "report.txt", data: Buffer.from("report").toString("base64") },
    ]),
  )
  expect(await Effect.runPromise(recovered.listAttachments(task.id))).toEqual([
    { name: "report.txt", direction: "input", bytes: 5 },
    { name: "report.txt", direction: "output", bytes: 6 },
  ])
  expect(
    await Effect.runPromise(recovered.readAttachment(task.id, AttachmentName.make("report.txt"))),
  ).toEqual(new Uint8Array(Buffer.from("report")))
  expect(
    await Effect.runPromise(
      recovered.readAttachment(task.id, AttachmentName.make("report.txt"), "input"),
    ),
  ).toEqual(new Uint8Array(Buffer.from("input")))
  const settled = await database.open()
  await Effect.runPromise(settled.recover())
  expect((await Effect.runPromise(settled.getTask(task.id))).status).toBe("completed")
  expect(
    await Effect.runPromise(settled.readAttachment(task.id, AttachmentName.make("report.txt"))),
  ).toEqual(new Uint8Array(Buffer.from("report")))
})

it("counts only the client's work after a usage cursor, including forgotten workers", () => {
  const { store } = openTestRelay()
  const run = Effect.runSync
  const invite = run(
    store.createPairing({ label: "CI", roles: ["client"], scope: { tasks: "own" } }),
  )
  const client = run(store.exchangePairing(invite.token)).credentials[0]?.session
  if (!client) throw new Error("Missing client session")
  const first = testDevice({ id: orderedDeviceId(1), name: "studio" })
  const second = testDevice({ id: orderedDeviceId(2), name: "builder", status: "offline" })
  for (const worker of [first, second]) {
    run(store.upsertDevice(worker))
    for (const requester of [client, "owner"] as const) {
      const task = run(store.createDelegation({ prompt: "Review" }, worker.id, requester))
      run(store.requestCancellation(task.id))
    }
  }
  run(store.forgetDevice(second.id))
  expect(run(store.usagePage(client.id, first.id)).devices).toEqual([
    {
      id: second.id,
      name: "builder",
      counts: [{ provider: "codex", status: "cancelled", tasks: 1 }],
    },
  ])
})

it("retains all forgotten-device usage on both sides of the 256-device discovery limit", async () => {
  const { store } = openTestRelay()
  const devices = Array.from({ length: 258 }, (_, index) =>
    testDevice({
      id: orderedDeviceId(index + 1),
      name: `former-worker-${String(index).padStart(3, "0")}`,
      status: "offline",
    }),
  )
  for (const [i, device] of devices.entries()) {
    await Effect.runPromise(store.upsertDevice(device))
    const task = await Effect.runPromise(
      store.createDelegation({ prompt: "Historical work" }, device.id, "owner"),
    )
    await Effect.runPromise(store.requestCancellation(task.id))
    await Effect.runPromise(store.forgetDevice(device.id))
    if (i >= 254) {
      const summary = await Effect.runPromise(store.usage())
      expect(summary.devices.map((item) => item.deviceId)).toEqual(
        devices.slice(0, i + 1).map((item) => item.id),
      )
      expect(summary.retainedTasks).toBe(i + 1)
    }
  }
  expect(await Effect.runPromise(store.listDevices())).toEqual([])
  const page = await Effect.runPromise(store.usagePage())
  expect(page.nextCursor).toBeUndefined()
  expect(page.devices.map((device) => device.id)).toEqual(devices.map((device) => device.id))
  expect(await Effect.runPromise(store.usage())).toMatchObject({
    retainedTasks: devices.length,
    byStatus: { cancelled: devices.length },
    byProvider: [{ provider: "codex", tasks: devices.length }],
    devices: devices.map((device) => ({
      deviceId: device.id,
      deviceName: device.name,
      tasks: 1,
      byStatus: { cancelled: 1 },
      byProvider: [{ provider: "codex", tasks: 1 }],
    })),
  })
})

it("summarizes retained work and runs typed upgrades across registered devices", async () => {
  const { store } = openTestRelay()
  const serverId = DeviceId.make("44444444-4444-4444-8444-444444444444")
  const laptopId = DeviceId.make("55555555-5555-4555-8555-555555555555")
  for (const [id, name] of [
    [serverId, "server"],
    [laptopId, "laptop"],
  ] as const) {
    await Effect.runPromise(store.upsertDevice(testDevice({ id, name, hostname: `${name}.local` })))
  }

  const laptopTask = await Effect.runPromise(
    Effect.gen(function* () {
      const completed = yield* store.createDelegation(
        { prompt: "completed", provider: "codex" },
        serverId,
        "owner",
      )
      yield* store.assignTask(completed.id)
      yield* store.acceptTask(completed.id, serverId)
      yield* store.finishTask(completed.id, serverId, "done")
      return yield* store.createDelegation(
        { prompt: "queued", provider: "claude-code" },
        laptopId,
        "owner",
      )
    }),
  )

  await expect(Effect.runPromise(store.usage())).resolves.toMatchObject({
    retainedTasks: 2,
    byStatus: { completed: 1, queued: 1 },
    byProvider: [
      { provider: "codex", tasks: 1 },
      { provider: "claude-code", tasks: 1 },
    ],
  })

  await Effect.runPromise(store.assignTask(laptopTask.id))

  const operations = await Effect.runPromise(
    store.createUpgradeOperations({ target: "1.2.3", restart: true }),
  )
  expect(operations).toHaveLength(2)
  const serverOperation = operations.find((operation) => operation.targetDeviceId === serverId)
  const laptopOperation = operations.find((operation) => operation.targetDeviceId === laptopId)
  if (serverOperation === undefined || laptopOperation === undefined) {
    throw new Error("Expected one upgrade operation per device")
  }

  await expect(Effect.runPromise(store.assignOperation(laptopOperation.id))).resolves.toMatchObject(
    { work: { status: "queued" } },
  )

  await expect(
    Effect.runPromise(
      Effect.gen(function* () {
        yield* store.assignOperation(serverOperation.id)
        yield* store.acceptOperation(serverOperation.id, serverId)
        yield* store.requeueOperationsFor(serverId)
        const completed = yield* store.finishOperation(
          serverOperation.id,
          serverId,
          '{"upgraded":true}',
        )
        const replayed = (yield* store.assignOperation(serverOperation.id)).work
        return { completed, replayed }
      }),
    ),
  ).resolves.toMatchObject({
    completed: { status: "completed", result: '{"upgraded":true}' },
    replayed: { status: "completed", result: '{"upgraded":true}' },
  })

  await expect(
    Effect.runPromise(store.abandonOperation(laptopOperation.id)),
  ).resolves.toMatchObject({ status: "failed", error: "Abandoned by the relay owner" })

  await expect(
    Effect.runPromise(store.createUpgradeOperations({ target: "latest", restart: true })),
  ).resolves.toHaveLength(2)
})

it("keeps upgrades behind a dispatched bot task while the worker reconnects", () => {
  const { store } = openTestRelay()
  const run = Effect.runSync
  const botId = BotId.make("research")
  const device = testDevice({ providers: ["grok-bot"], bots: [{ id: botId, name: "Research" }] })
  run(store.upsertDevice(device))
  const task = run(store.createDelegation({ prompt: "Summarize", botId }, device.id, "owner"))
  const assigned = run(store.assignTask(task.id, { markDispatched: true })).work
  run(store.acceptTask(task.id, device.id, assigned.runId))
  const [upgrade] = run(store.createUpgradeOperations({ target: "latest", restart: true }))
  if (!upgrade) throw new Error("Expected an upgrade operation")

  run(store.requeueTasksFor(device.id))
  expect(run(store.assignOperation(upgrade.id)).claimed).toBe(false)
  expect(run(store.assignTask(task.id)).claimed).toBe(true)
  run(store.finishTask(task.id, device.id, "Done"))
  expect(run(store.assignOperation(upgrade.id)).claimed).toBe(true)
})

it("claims a batch of upgrades in order while leaving busy devices queued", () => {
  const { store } = openTestRelay()
  const run = Effect.runSync
  const idle = testDevice({ name: "alpha" })
  const busy = testDevice({ name: "beta" })
  const changed = testDevice({ name: "gamma" })
  run(store.upsertDevice(idle))
  run(store.upsertDevice(busy))
  run(store.upsertDevice(changed))
  const task = run(store.createDelegation({ prompt: "Working" }, busy.id, "owner"))
  run(store.assignTask(task.id, { markDispatched: true }))

  const operations = run(store.createUpgradeOperations({ target: "latest", restart: true }))
  const changedOperation = operations.find((item) => item.targetDeviceId === changed.id)
  if (!changedOperation) throw new Error("Expected an upgrade for gamma")
  run(store.abandonOperation(changedOperation.id))

  const assignments = run(store.assignOperations(operations))
  expect(assignments).toMatchObject([
    { claimed: true, work: { targetDeviceId: idle.id, status: "assigned" } },
    { claimed: false, work: { targetDeviceId: busy.id, status: "queued" } },
    { claimed: false, work: { targetDeviceId: changed.id, status: "failed" } },
  ])
  expect(run(store.getOperation(operations[0]!.id)).status).toBe("assigned")
  expect(run(store.getOperation(operations[1]!.id)).status).toBe("queued")
})

it("keeps every unfinished upgrade visible when the fleet exceeds the history limit", () => {
  const { store } = openTestRelay()
  const run = Effect.runSync
  for (let i = 0; i < 52; i++) run(store.upsertDevice(testDevice({ status: "offline" })))
  const replaced = run(store.createUpgradeOperations({ target: "0.12.8", restart: true }))
  const pending = run(store.createUpgradeOperations({ target: "0.12.9", restart: true }))
  const [assigned, running] = pending
  if (!assigned || !running) throw new Error("Expected two upgrade operations")
  run(store.assignOperation(assigned.id))
  run(store.assignOperation(running.id))
  run(store.acceptOperation(running.id, running.targetDeviceId))

  const listed = run(store.listOperations())
  expect(listed.filter((item) => item.status === "failed")).toHaveLength(50)
  const older = replaced.find(({ id }) => !listed.some((item) => item.id === id))
  if (!older) throw new Error("Expected a request outside the recent list")
  expect(run(store.getOperation(older.id))).toMatchObject({ id: older.id, status: "failed" })
  expect(new Set(listed.filter((item) => item.status !== "failed").map((item) => item.id))).toEqual(
    new Set(pending.map((item) => item.id)),
  )
})

it("bounds upgrade history when a returning worker has already upgraded", async () => {
  const { open } = await temporaryStore(1)
  const run = Effect.runSync
  const worker = testDevice({ version: "0.12.8", status: "offline" })
  const store = await open()
  run(store.upsertDevice(worker))
  const request = { target: "0.12.9", restart: true }
  const [first] = run(store.createUpgradeOperations(request))
  if (!first) throw new Error("Expected an upgrade operation")
  run(store.finishOperation(first.id, worker.id, "Done"))
  const [waiting] = run(store.createUpgradeOperations(request))
  if (!waiting) throw new Error("Expected a waiting operation")

  const reopened = await open()
  run(reopened.upsertDevice({ ...worker, version: "0.12.10", status: "online" }))
  expect(run(reopened.listOperations())).toMatchObject([{ id: waiting.id, status: "failed" }])
})

it("replaces a waiting upgrade request instead of letting an offline device block the fleet", () => {
  const { store } = openTestRelay()
  const run = Effect.runSync
  run(store.upsertDevice(testDevice({ status: "offline" })))
  const waiting = run(store.createUpgradeOperations({ target: "0.12.8", restart: true }))[0]
  if (!waiting) throw new Error("Expected an upgrade operation")
  const [replacement] = run(store.createUpgradeOperations({ target: "0.12.9", restart: true }))
  expect(run(store.listOperations()).find(({ id }) => id === waiting.id)).toMatchObject({
    status: "failed",
    error: expect.stringContaining("Replaced by a newer upgrade request"),
  })
  if (!replacement) throw new Error("Expected a replacement operation")
  expect(replacement).toMatchObject({ status: "queued", requestedVersion: "0.12.9" })

  run(store.assignOperation(replacement.id))
  expect(() => run(store.createUpgradeOperations({ target: "latest", restart: true }))).toThrow(
    "already has an upgrade operation in progress",
  )
})

it.each([
  { requested: "0.12.8", returnsWith: "0.12.14", status: "failed" },
  { requested: "v0.12.8", returnsWith: "0.12.14", status: "failed" },
  { requested: "0.12.8", returnsWith: "v0.12.14", status: "failed" },
  { requested: "0.12.20", returnsWith: "0.12.14", status: "queued" },
  { requested: "latest", returnsWith: "0.12.14", status: "queued" },
  { requested: "0.6.0", returnsWith: "0.6.2", status: "queued" },
])(
  "leaves a waiting upgrade to $requested $status when the device returns with $returnsWith",
  ({ requested, returnsWith, status }) => {
    const { store } = openTestRelay()
    const run = Effect.runSync
    const device = testDevice({ status: "offline", version: "0.6.2" })
    run(store.upsertDevice(device))
    const operation = run(store.createUpgradeOperations({ target: requested, restart: true }))[0]
    if (!operation) throw new Error("Expected an upgrade operation")
    run(store.upsertDevice({ ...device, status: "online", version: returnsWith }))
    expect(run(store.listOperations())[0]?.status).toBe(status)
  },
)

it("rejects all-device operations before every daemon supports them", async () => {
  const { store } = openTestRelay()
  await Effect.runPromise(
    store.upsertDevice(
      testDevice({
        id: DeviceId.make("66666666-6666-4666-8666-666666666666"),
        name: "legacy",
        hostname: "legacy.local",
        version: "0.4.10",
      }),
    ),
  )

  await expect(
    Effect.runPromise(store.createUpgradeOperations({ target: "latest", restart: true })),
  ).rejects.toMatchObject({ message: expect.stringContaining("Upgrade locally first") })
  await expect(Effect.runPromise(store.listOperations())).resolves.toEqual([])
})

it.each(["assigned", "accepted"] as const)(
  "forgetting a disconnected Bot host settles its %s dispatch after disconnect or restart",
  (stage) => {
    for (const interruption of ["disconnect", "restart"] as const) {
      const { store } = openTestRelay()
      const run = Effect.runSync
      const botId = BotId.make("research")
      const device = testDevice({
        providers: ["grok-bot"],
        bots: [{ id: botId, name: "Research" }],
      })
      run(store.upsertDevice(device))
      const task = run(store.createDelegation({ prompt: "Summarize", botId }, device.id, "owner"))
      const assigned = run(store.assignTask(task.id)).work
      run(store.markTaskDispatched(task.id))
      if (stage === "accepted") run(store.acceptTask(task.id, device.id, assigned.runId))
      if (interruption === "restart") run(store.recover())
      else {
        run(store.requeueTasksFor(device.id))
        run(store.markDeviceOffline(device.id))
      }
      expect(run(Effect.flip(store.requestCancellation(task.id))).message).toContain(
        "too old to cancel",
      )
      run(store.forgetDevice(device.id))
      expect(run(store.getTask(task.id))).toMatchObject({
        status: "failed",
        error: "Target device was forgotten by the relay owner",
      })
      expect(run(store.inboxFor("owner")).items.map((item) => item.id)).toEqual([task.id])
      expect(run(store.listDevices())).toEqual([])
    }
  },
)

it.each(["requester", "deadline"] as const)(
  "forgetting a worker keeps the %s stop reason and requires all ordinary queued work to be settled",
  (cause) => {
    const { store } = openTestRelay()
    const run = Effect.runSync
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2030-01-01") })
    try {
      const device = testDevice()
      run(store.upsertDevice(device))
      const task = run(
        store.createDelegation(
          { prompt: "Run the tests", expiresAt: Timestamp.make("2030-01-02T00:00:00Z") },
          device.id,
          "owner",
        ),
      )
      const assigned = run(store.assignTask(task.id)).work
      run(store.acceptTask(task.id, device.id, assigned.runId))
      run(store.markDeviceOffline(device.id))
      run(store.requeueTasksFor(device.id))
      if (cause === "deadline") {
        vi.setSystemTime("2030-01-02")
        run(store.expireTasks())
      } else run(store.requestCancellation(task.id))
      expect(run(store.getTask(task.id)).status).toBe("cancelling")
      const queued = run(store.createDelegation({ prompt: "Waiting" }, device.id, "owner"))
      expect(run(Effect.flip(store.forgetDevice(device.id))).message).toContain(queued.id)
      expect(run(store.getTask(task.id)).status).toBe("cancelling")
      run(store.requestCancellation(queued.id))
      run(store.forgetDevice(device.id))
      const saved = run(store.getTask(task.id))
      expect(saved.status).toBe(cause === "deadline" ? "failed" : "cancelled")
      expect(saved.error).toBe(cause === "deadline" ? taskDeadlineError : undefined)
      expect(run(store.listDevices())).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  },
)

it.each(["assigned", "running"] as const)(
  "retries %s task recovery atomically after SQLite refuses its first update",
  async (stage) => {
    for (const mode of ["disconnect", "restart"] as const) {
      const db = new Database(":memory:")
      const runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(db))
      try {
        const store = runtime.runSync(RelayStore.Service)
        const run = Effect.runSync
        const device = testDevice()
        run(store.upsertDevice(device))
        const task = run(store.createDelegation({ prompt: "Work" }, device.id, "owner"))
        const assigned = run(store.assignTask(task.id)).work
        if (stage === "running") run(store.acceptTask(task.id, device.id, assigned.runId))
        const original = run(store.getTask(task.id))
        db.exec(
          "CREATE TEMP TRIGGER fail_requeue BEFORE UPDATE OF status ON tasks BEGIN SELECT RAISE(ABORT, 'storage unavailable'); END",
        )
        const recover = () =>
          mode === "restart" ? store.recover() : store.requeueTasksFor(device.id)
        expect(run(Effect.flip(recover())).message).toContain("storage unavailable")
        expect(run(store.getTask(task.id))).toEqual(original)
        db.exec("DROP TRIGGER fail_requeue")
        run(recover())
        expect(run(store.pendingTasksFor(device.id)).map((item) => item.id)).toEqual([task.id])
        expect(run(store.assignTask(task.id)).work.runId).toBe(assigned.runId)
      } finally {
        await runtime.dispose()
        db.close()
      }
    }
  },
)

it.each(["requeued", "assigned", "running"] as const)(
  "settles a %s upgrade exactly once and can accept another upgrade",
  (stage) => {
    for (const ending of ["completed", "failed", "abandoned"] as const) {
      const { store } = openTestRelay()
      const run = Effect.runSync
      const device = testDevice()
      run(store.upsertDevice(device))
      const upgrade = { target: "latest", restart: false }
      const operation = run(store.createUpgradeOperations(upgrade))[0]
      if (!operation) throw new Error("Expected an upgrade operation")
      run(store.assignOperation(operation.id))
      if (stage !== "assigned") run(store.acceptOperation(operation.id, device.id))
      if (stage === "requeued") run(store.requeueOperationsFor(device.id))
      const saved =
        ending === "completed"
          ? run(store.finishOperation(operation.id, device.id, "Done"))
          : ending === "failed"
            ? run(store.failOperation(operation.id, device.id, "Failed"))
            : run(store.abandonOperation(operation.id))
      expect(saved.status).toBe(ending === "completed" ? "completed" : "failed")
      expect(run(store.finishOperation(operation.id, device.id, "Replayed"))).toEqual(saved)
      expect(run(store.createUpgradeOperations(upgrade))).toHaveLength(1)
    }
  },
)

it("cancels a rolled-back assignment immediately unless dispatch evidence remains", () => {
  const { store } = openTestRelay()
  const run = Effect.runSync
  const botId = BotId.make("research")
  const device = testDevice({
    providers: ["codex", "grok-bot"],
    bots: [{ id: botId, name: "Research" }],
  })
  run(store.upsertDevice(device))

  // A pre-send rollback restores the pre-claim dispatch marker for both CLI and Grok Bot tasks.
  const unsentCli = run(store.createDelegation({ prompt: "Unsent CLI" }, device.id, "owner"))
  const unsentClaim = run(store.assignTask(unsentCli.id, { markDispatched: true }))
  expect(unsentClaim.work.runId).toBeDefined()
  expect(unsentClaim.previousDispatchedAt).toBeNull()
  expect(
    run(
      store.rollbackAssignment(unsentCli.id, {
        restoreDispatchedAt: unsentClaim.previousDispatchedAt ?? null,
      }),
    ).status,
  ).toBe("queued")
  expect(run(store.requestCancellation(unsentCli.id)).status).toBe("cancelled")

  const unsentBot = run(store.createDelegation({ prompt: "Unsent Bot", botId }, device.id, "owner"))
  const botClaim = run(store.assignTask(unsentBot.id, { markDispatched: true }))
  expect(
    run(
      store.rollbackAssignment(unsentBot.id, {
        restoreDispatchedAt: botClaim.previousDispatchedAt ?? null,
      }),
    ).status,
  ).toBe("queued")
  expect(run(store.requestCancellation(unsentBot.id)).status).toBe("cancelled")

  // An uncertain send preserves dispatch evidence so cancellation waits for worker confirmation.
  const uncertain = run(store.createDelegation({ prompt: "Uncertain" }, device.id, "owner"))
  const uncertainRun = run(store.assignTask(uncertain.id, { markDispatched: true })).work.runId
  expect(uncertainRun).toBeDefined()
  expect(run(store.rollbackAssignment(uncertain.id)).status).toBe("queued")
  expect(run(store.requestCancellation(uncertain.id)).status).toBe("cancelling")
  expect(run(store.acknowledgeCancellation(uncertain.id, device.id, uncertainRun)).status).toBe(
    "cancelled",
  )

  // An oversized assignment fails atomically inside assignTask without stranding the slot.
  const oversized = run(
    store.createDelegation(
      { prompt: "\u0001".repeat(100_000), context: "\u0001".repeat(100_000) },
      device.id,
      "owner",
    ),
  )
  const failed = run(store.assignTask(oversized.id, { markDispatched: true }))
  expect(failed.claimed).toBe(false)
  expect(failed.work.status).toBe("failed")

  // A pre-upgrade assigned CLI task with a runId and no dispatched_at still gets dispatch evidence on recovery.
  const preUpgrade = run(store.createDelegation({ prompt: "Pre-upgrade" }, device.id, "owner"))
  expect(run(store.assignTask(preUpgrade.id)).work.runId).toBeDefined()
  run(store.recover())
  expect(run(store.requestCancellation(preUpgrade.id)).status).toBe("cancelling")
})

it("rolls back assignTask if materializing the claimed row fails before commit", () => {
  const { store } = openTestRelay()
  const run = Effect.runSync
  const device = testDevice()
  run(store.upsertDevice(device))
  const task = run(store.createDelegation({ prompt: "Work" }, device.id, "owner"))
  const original = Database.prototype.query
  const spy = vi.spyOn(Database.prototype, "query").mockImplementation(function (
    this: Database,
    sql: string,
  ) {
    if (sql.includes("FROM task_attachments")) {
      throw new Error("storage unavailable")
    }
    return original.call(this, sql)
  })
  try {
    expect(run(Effect.flip(store.assignTask(task.id, { markDispatched: true }))).message).toContain(
      "storage unavailable",
    )
  } finally {
    spy.mockRestore()
  }
  expect(run(store.getTask(task.id)).status).toBe("queued")
  expect(run(store.requestCancellation(task.id)).status).toBe("cancelled")
})

it("lists pending tasks with scheduler fields only, without querying attachments or prompts", () => {
  const { store } = openTestRelay()
  const run = Effect.runSync
  const device = testDevice()
  run(store.upsertDevice(device))
  for (let index = 0; index < 10; index++) {
    run(
      store.createDelegation(
        { prompt: "p".repeat(131_072), context: "c".repeat(131_072) },
        device.id,
        "owner",
      ),
    )
  }
  const queries: Array<string> = []
  const original = Database.prototype.query
  const spy = vi.spyOn(Database.prototype, "query").mockImplementation(function (
    this: Database,
    sql: string,
  ) {
    queries.push(sql)
    return original.call(this, sql)
  })
  try {
    const pending = run(store.pendingTasksFor(device.id))
    expect(pending).toHaveLength(10)
    expect(queries).toHaveLength(1)
    expect(queries[0]).not.toContain("SELECT *")
    expect(queries.some((sql) => sql.includes("task_attachments"))).toBe(false)
    expect(pending[0]).not.toHaveProperty("prompt")
    expect(pending[0]).not.toHaveProperty("context")
  } finally {
    spy.mockRestore()
  }
})

it("keeps progress writes independent of result waiters and wakes them for a question", async () => {
  const { store } = openTestRelay()
  const run = Effect.runSync
  const device = testDevice({ capabilities: [{ id: "task-clarification", label: "Questions" }] })
  run(store.upsertDevice(device))
  const task = run(store.createDelegation({ prompt: "Build" }, device.id, "owner"))
  const { runId } = run(store.assignTask(task.id)).work
  if (!runId) throw new Error("Missing turn")
  run(store.acceptTask(task.id, device.id, runId))
  const progress = (note: string) =>
    run(store.reportTaskProgress(task.id, device.id, TaskProgressInput.fields.note.make(note)))
  const controller = new AbortController()
  const query = vi.spyOn(Database.prototype, "query")
  try {
    progress("Started")
    const baseline = query.mock.calls.length
    const waiting = Effect.runPromise(store.awaitTaskChange(task.id, 5, controller.signal))
    query.mockClear()
    progress("Building")
    expect(query.mock.calls).toHaveLength(baseline)
    const input = Schema.decodeUnknownSync(RequestTaskInput)({ runId, question: "Which branch?" })
    run(store.requestTaskInput(task.id, device.id, input))
    run(store.finishTask(task.id, device.id, "Paused", undefined, undefined, runId))
    expect((await waiting)._tag).toBe("Some")
    expect(run(store.getTaskStatus(task.id, "owner")).status).toBe("needs_input")
  } finally {
    query.mockRestore()
    controller.abort()
  }
})

it("stops listening for a task once a held wait for it finishes", async () => {
  const { store } = openTestRelay()
  const device = testDevice()
  Effect.runSync(store.upsertDevice(device))
  const task = Effect.runSync(
    store.createDelegation({ prompt: "Wait for this" }, device.id, "owner"),
  )
  const { signal } = new AbortController()
  const waiting = Effect.runPromise(store.awaitTaskChange(task.id, 20, signal))
  expect(getEventListeners(signal, "abort")).toHaveLength(1)
  Effect.runSync(store.requestCancellation(task.id))
  await waiting
  expect(getEventListeners(signal, "abort")).toHaveLength(0)
})
