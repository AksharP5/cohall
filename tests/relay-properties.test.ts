import { makeDeadlineDue, openTestRelay, testDevice } from "../apps/relay/src/test-fixtures.ts"
import { Effect, ManagedRuntime, Schema } from "effect"
import { execa } from "execa"
import * as fc from "fast-check"
import { expect, it, type TestContext, vi } from "vitest"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { WebSocket } from "ws"
import { connectTestWorker } from "../apps/relay/src/test-worker.ts"
import { Database } from "../apps/relay/src/database.ts"
import { RelayStore } from "../apps/relay/src/store.ts"
import { RelayClient } from "../packages/client/src/index.ts"
import {
  canDispatchTaskToDevice,
  resolveDelegation,
  startRelayServer,
  type RunningRelay,
} from "../apps/relay/src/main.ts"
import {
  AnswerTaskInput,
  AttachmentName,
  BotId,
  type Device,
  makeDeviceId,
  now,
  Provider,
  RequestTaskInput,
  TaskClarification,
  SocketEvent,
  ErrorResponse,
  TaskRunId,
  TaskRequestId,
  Timestamp,
  taskDeadlineError,
  type Task,
  TaskId,
  version,
} from "../packages/protocol/src/index.ts"

const capabilities = [
  "task-deadlines",
  "bot-cancellation",
  "task-clarification",
  "task-attachments",
] as const

const subsets = <A>(values: readonly A[]): A[][] =>
  values.reduce<A[][]>((sets, value) => sets.concat(sets.map((set) => [...set, value])), [[]])

it.each(Provider.literals)(
  "dispatches %s turns exactly when the worker supports all their features",
  (provider) => {
    const file = AttachmentName.make("note.txt")
    const expiresAt = now()
    const runId = TaskRunId.make(crypto.randomUUID())
    const clarification = Schema.decodeUnknownSync(TaskClarification)({
      id: crypto.randomUUID(),
      at: now(),
      question: "Which branch?",
      answer: { text: "main", at: now() },
    })
    const workers = subsets(capabilities).map((ids) => ({
      capabilities: ids.map((id) => ({ id, label: id })),
    }))
    for (const features of subsets(["question", "run", "files", "deadline"] as const)) {
      const task = {
        provider,
        ...(features.includes("run") ? { runId } : {}),
        ...(features.includes("deadline") ? { expiresAt } : {}),
        clarifications: features.includes("question") ? [clarification] : [],
        inputAttachmentNames: features.includes("files") ? [file] : [],
      }
      const required = [
        ...(task.expiresAt
          ? [provider === "grok-bot" ? "bot-cancellation" : "task-deadlines"]
          : []),
        ...(task.inputAttachmentNames.length ? ["task-attachments"] : []),
        ...(task.clarifications.length || (task.runId && provider === "grok-bot")
          ? ["task-clarification"]
          : []),
      ]
      for (const device of [undefined, ...workers]) {
        const actual = canDispatchTaskToDevice(task, device)
        const ids = device?.capabilities.map(({ id }) => id) ?? []
        expect(actual, JSON.stringify({ provider, features, ids })).toBe(
          required.every((id) => ids.some((cap) => cap === id)),
        )
      }
    }
  },
)

const worker = () =>
  testDevice({
    name: "test",
    providers: Provider.literals,
    capabilities: capabilities.map((id) => ({ id, label: id })),
  })

it("keeps the cause of a stop through retries, recovery and clock changes", () => {
  const base = Date.parse("2030-01-01T00:00:00Z")
  const deadline = base + 1000
  vi.useFakeTimers({ toFake: ["Date"] })
  const { store } = openTestRelay()
  try {
    const device = worker()
    const run = Effect.runSync
    run(store.upsertDevice(device))
    for (const cause of ["requester", "relay deadline", "worker deadline"] as const) {
      for (const acknowledgement of [deadline - 1, deadline, deadline + 1]) {
        for (const recover of [false, true]) {
          vi.setSystemTime(base)
          const task = run(
            store.createDelegation(
              { prompt: "Run tests", expiresAt: Timestamp.make(new Date(deadline).toISOString()) },
              device.id,
              "owner",
            ),
          )
          const { work } = run(store.assignTask(task.id))
          run(store.acceptTask(task.id, device.id, work.runId))
          if (cause === "relay deadline") {
            vi.setSystemTime(deadline)
            run(store.expireTasks())
            expect(run(store.getTask(task.id)).status).toBe("cancelling")
          }
          if (cause === "requester") run(store.requestCancellation(task.id))
          if (recover) run(store.recover())
          vi.setSystemTime(acknowledgement)
          const saved = run(store.acknowledgeCancellation(task.id, device.id, work.runId))
          const expected = cause === "requester" ? "cancelled" : "failed"
          expect(saved.status, JSON.stringify({ cause, acknowledgement, recover })).toBe(expected)
          expect(saved.error).toBe(cause === "requester" ? undefined : taskDeadlineError)
          expect(run(store.finishTask(task.id, device.id, "delayed result"))).toEqual(saved)
          expect(run(store.acknowledgeCompletion(task.id, "owner")).status).toBe(expected)
        }
      }
    }
  } finally {
    vi.useRealTimers()
  }
})

it("assigns at most one coding turn or same-name Bot turn per device until it settles", () => {
  const { store } = openTestRelay()
  const run = Effect.runSync
  const bots = [BotId.make("one"), BotId.make("two")] as const
  const input = fc.oneof(
    fc.constantFrom("codex", "opencode", "claude-code").map((provider) => ({ provider }) as const),
    fc.constantFrom(...bots).map((botId) => ({ provider: "grok-bot", botId }) as const),
  )
  fc.assert(
    fc.property(fc.array(input, { minLength: 1, maxLength: 12 }), (turns) => {
      const device = worker()
      run(store.upsertDevice(device))
      const slots = new Set<string>()
      const tasks = turns.map((turn) => {
        const task = run(store.createDelegation({ prompt: "Inspect", ...turn }, device.id, "owner"))
        const slot = "botId" in turn ? turn.botId : "coding"
        const free = !slots.has(slot)
        expect(run(store.assignTask(task.id)).claimed).toBe(free)
        slots.add(slot)
        return task
      })
      for (const task of tasks) {
        const current = run(store.getTask(task.id))
        if (current.status === "queued") expect(run(store.assignTask(task.id)).claimed).toBe(true)
        run(store.finishTask(task.id, device.id, "Done"))
      }
    }),
    { numRuns: 40, seed: 371 },
  )
})

it("routes a follow-up to the latest top-level turn of its provider, including timestamp ties", () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2030-01-01T00:00:00Z") })
  const { runtime, store } = openTestRelay()
  try {
    const devices = [worker(), worker()]
    for (const device of devices) Effect.runSync(store.upsertDevice(device))
    const providers = ["codex", "claude-code", "opencode"] as const
    const turn = fc.record({
      provider: fc.constantFrom(...providers),
      device: fc.constantFrom(...devices),
      child: fc.boolean(),
    })
    fc.assert(
      fc.property(fc.array(turn, { minLength: 1, maxLength: 8 }), (turns) => {
        let previous: Task | undefined
        const roots = new Map<Provider, Device>()
        let latest: Provider | undefined
        for (const { provider, device, child } of turns) {
          // A root opens the thread. Later turns can delegate without moving the caller's session.
          const parent = child ? previous : undefined
          const task: Task = Effect.runSync(
            store.createDelegation(
              {
                prompt: "Inspect",
                provider,
                ...(previous ? { threadId: previous.threadId } : {}),
                ...(parent ? { parentTaskId: parent.id } : {}),
              },
              device.id,
              "owner",
            ),
          )
          previous = task
          if (!parent) {
            roots.set(provider, device)
            latest = provider
          }
          Effect.runSync(store.finishTask(task.id, device.id, "Done"))
        }
        if (!previous) throw new Error("Missing initial turn")
        const { threadId } = previous
        for (const [provider, device] of roots) {
          const input = { prompt: "Continue", threadId, provider }
          expect(runtime.runSync(resolveDelegation(input)).targetDeviceId).toBe(device.id)
          if (provider === latest) {
            const followup = runtime.runSync(resolveDelegation({ prompt: input.prompt, threadId }))
            expect(followup.targetDeviceId).toBe(device.id)
            expect(followup.input.provider).toBe(provider)
          }
          Effect.runSync(store.upsertDevice({ ...device, status: "offline" }))
          try {
            expect(runtime.runSync(Effect.flip(resolveDelegation(input)))).toMatchObject({
              status: 409,
            })
            expect(
              runtime.runSync(resolveDelegation({ ...input, targetDeviceId: device.id }))
                .targetDeviceId,
            ).toBe(device.id)
          } finally {
            Effect.runSync(store.upsertDevice(device))
          }
        }
      }),
      { seed: 328, numRuns: 32 },
    )
  } finally {
    vi.useRealTimers()
  }
})

it.each(["codex", "opencode", "claude-code"] as const)(
  "a keyed retry can only return work for its original %s provider",
  (inherited) => {
    const { runtime, store } = openTestRelay()
    const device = worker()
    const run = Effect.runSync
    run(store.upsertDevice(device))
    const parent = run(
      store.createDelegation({ prompt: "Start", provider: inherited }, device.id, "owner"),
    )
    const request = {
      prompt: "Continue",
      targetDeviceId: device.id,
      threadId: parent.threadId,
      requestId: TaskRequestId.make(crypto.randomUUID()),
    }
    const route = runtime.runSync(resolveDelegation(request))
    const original = run(
      store.createDelegation(route.input, device.id, "owner", undefined, request),
    )
    for (const provider of ["codex", "opencode", "claude-code"] as const) {
      const retry = store.findDelegation({ ...request, provider }, "owner")
      if (provider === inherited && provider === "codex")
        expect(run(retry)?.task.id).toBe(original.id)
      else expect(run(Effect.flip(retry))).toMatchObject({ status: 409 })
    }
    expect(run(store.findDelegation(request, "owner"))?.task.id).toBe(original.id)
  },
)

it("shows only each requester's retained, unacknowledged results after settlement and recovery", async () => {
  const step = fc.record({
    client: fc.boolean(),
    status: fc.constantFrom("completed", "failed", "cancelled"),
    acknowledge: fc.option(fc.nat({ max: 10 }), { nil: undefined }),
    recover: fc.boolean(),
  })
  const epoch = Date.parse("2030-01-01T00:00:00Z")
  vi.useFakeTimers({ toFake: ["Date"] })
  try {
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 5, maxLength: 10 }), async (steps) => {
        const limit = 3
        const runtime = ManagedRuntime.make(RelayStore.layer(":memory:", limit))
        try {
          vi.setSystemTime(epoch)
          const run = Effect.runSync
          const store = runtime.runSync(RelayStore.Service)
          const device = worker()
          run(store.upsertDevice(device))
          const invite = run(store.createPairing({ label: "Requester", roles: ["client"] }))
          const client = run(store.exchangePairing(invite.token)).credentials[0]?.session
          if (!client) throw new Error("Expected a paired client")
          const pending = run(store.createDelegation({ prompt: "Pending" }, device.id, client))
          expect(run(Effect.flip(store.acknowledgeCompletion(pending.id, client)))).toMatchObject({
            status: 409,
          })
          const recent: { id: TaskId; client: boolean; seen: boolean; status: string }[] = []
          for (const [index, action] of steps.entries()) {
            vi.setSystemTime(epoch + index + 1)
            const requester = action.client ? client : "owner"
            const task = run(store.createDelegation({ prompt: "Test" }, device.id, requester))
            if (action.status === "cancelled") run(store.requestCancellation(task.id))
            else {
              const { work } = run(store.assignTask(task.id))
              run(store.acceptTask(task.id, device.id, work.runId))
              if (action.status === "completed") run(store.finishTask(task.id, device.id, "Done"))
              else run(store.failTask(task.id, device.id, "Provider failed"))
            }
            recent.push({ id: task.id, client: action.client, seen: false, status: action.status })
            if (recent.length > limit) recent.shift()
            if (action.acknowledge !== undefined) {
              const target = recent[action.acknowledge % recent.length]
              if (!target) throw new Error("Missing retained result")
              run(store.acknowledgeCompletion(target.id, target.client ? client : "owner"))
              target.seen = true
            }
            if (action.recover) run(store.recover())
            for (const own of [false, true]) {
              const items = run(store.inboxFor(own ? client : "owner")).items
              expect(items.map(({ id, status }) => [id, status])).toEqual(
                recent
                  .filter((item) => item.client === own && !item.seen)
                  .map(({ id, status }) => [id, status])
                  .reverse(),
              )
            }
          }
        } finally {
          await runtime.dispose()
        }
      }),
      { seed: 241, numRuns: 24 },
    )
  } finally {
    vi.useRealTimers()
  }
})

it("cancels only unfinished descendants and lets Bot turns on older workers finish", async () => {
  const branch = fc.record({
    parent: fc.nat({ max: 30 }),
    state: fc.constantFrom("queued", "running", "completed", "bot", "bot on older worker"),
  })
  await fc.assert(
    fc.asyncProperty(fc.array(branch, { minLength: 3, maxLength: 12 }), async (steps) => {
      const runtime = ManagedRuntime.make(RelayStore.layer(":memory:"))
      try {
        const store = runtime.runSync(RelayStore.Service)
        const run = Effect.runSync
        const host = worker()
        run(store.upsertDevice(host))
        const root = () => run(store.createDelegation({ prompt: "Parent" }, host.id, "owner"))
        const stopped = root()
        const other = root()
        const parents = [
          { task: stopped, affected: true },
          { task: other, affected: false },
        ]
        const children: { task: Task; expected: Task["status"] }[] = []
        for (const { parent, state } of steps) {
          const entry = parents[parent % parents.length]
          if (!entry) throw new Error("Missing parent")
          const current = worker()
          const target =
            state === "bot on older worker"
              ? {
                  ...current,
                  capabilities: current.capabilities.filter(({ id }) => id !== "bot-cancellation"),
                }
              : current
          run(store.upsertDevice(target))
          let task = run(
            store.createDelegation(
              {
                prompt: "Child",
                threadId: entry.task.threadId,
                parentTaskId: entry.task.id,
                ...(state.startsWith("bot") ? { botId: BotId.make("research") } : {}),
              },
              target.id,
              "owner",
            ),
          )
          if (state !== "queued") {
            const { work } = run(store.assignTask(task.id))
            run(store.markTaskDispatched(task.id))
            run(store.acceptTask(task.id, target.id, work.runId))
            if (state === "completed") run(store.finishTask(task.id, target.id, "Done"))
            task = run(store.getTask(task.id))
          }
          const expected =
            entry.affected && state === "queued"
              ? "cancelled"
              : entry.affected && (state === "running" || state === "bot")
                ? "cancelling"
                : task.status
          children.push({ task, expected })
          parents.push({ task, affected: entry.affected })
        }
        run(store.requestCancellation(stopped.id))
        run(store.requestCancellation(stopped.id))
        expect(run(store.getTask(other.id)).status).toBe("queued")
        for (const { task, expected } of children)
          expect(run(store.getTask(task.id)).status).toBe(expected)
      } finally {
        await runtime.dispose()
      }
    }),
    {
      seed: 288,
      numRuns: 24,
      examples: [
        [
          [
            { parent: 0, state: "running" },
            { parent: 2, state: "queued" },
            { parent: 0, state: "bot" },
            { parent: 1, state: "running" },
          ],
        ],
      ],
    },
  )
})

it("rejects a child on its ancestor's worker only when the two turns need the same slot", () => {
  const { runtime, store } = openTestRelay()
  const run = Effect.runSync
  const botIds = [BotId.make("research"), BotId.make("review")]
  const slots = [
    ...(["codex", "claude-code", "opencode"] as const).map((provider) => ({ provider })),
    ...botIds.map((botId) => ({ provider: "grok-bot" as const, botId })),
  ]
  const target = { ...worker(), bots: botIds.map((id) => ({ id, name: id })) }
  run(store.upsertDevice(target))
  for (const parent of slots) {
    const task = run(store.createDelegation({ prompt: "Parent", ...parent }, target.id, "owner"))
    const { work } = run(store.assignTask(task.id))
    run(store.acceptTask(task.id, target.id, work.runId))
    for (const child of slots) {
      const input = { prompt: "Child", parentTaskId: task.id, targetDeviceId: target.id, ...child }
      const distinct =
        ("botId" in child ? child.botId : undefined) !==
        ("botId" in parent ? parent.botId : undefined)
      if (distinct) expect(runtime.runSync(resolveDelegation(input)).targetDeviceId).toBe(target.id)
      else
        expect(runtime.runSync(Effect.flip(resolveDelegation(input)))).toMatchObject({
          status: 409,
        })
    }
    run(store.finishTask(task.id, target.id, "Done"))
    expect(
      runtime.runSync(resolveDelegation({ prompt: "Follow-up", parentTaskId: task.id, ...parent }))
        .targetDeviceId,
    ).toBe(target.id)
  }
})

const liveRelay = async (onTestFinished: TestContext["onTestFinished"]) => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-relay-property-"))
  const databasePath = join(directory, "cohall.db")
  const database = new Database(databasePath)
  const runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(database, 1))
  const token = crypto.randomUUID().repeat(2)
  let relay: RunningRelay | undefined
  onTestFinished(async () => {
    try {
      await relay?.shutdown()
    } finally {
      await runtime.dispose()
      database.close()
      await rm(directory, { recursive: true, force: true })
    }
  })
  const store = await runtime.runPromise(RelayStore.Service)
  relay = await startRelayServer(
    {
      host: "127.0.0.1",
      port: 0,
      token,
      dataDirectory: directory,
      databasePath,
      allowRemote: false,
      historyTaskLimit: 1_000,
    },
    { quiet: true },
  )
  const url = relay.baseUrl
  const post = (path: string, body: unknown) =>
    fetch(url + path, {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  const connectWorker = async (device: Device) => {
    const worker = await connectTestWorker(url, token, device)
    onTestFinished(() => worker.socket.terminate())
    return worker
  }
  return { store, database, url, token, post, directory, connectWorker }
}

// Seed each inventory in one commit so other live tests can service their sockets.
const seedDevices = (database: Database, names: ReadonlyArray<string>, description?: string) => {
  const devices = names.map((name) => ({ id: makeDeviceId(), name }))
  database
    .query(`INSERT INTO devices
      (id, name, description, hostname, platform, architecture, status,
       providers_json, capabilities_json, workspaces_json, version, last_seen_at)
      SELECT value ->> 'id', value ->> 'name', ?, 'localhost', 'linux', 'x64', 'online',
             '["codex"]', '[]', '[]', ?, ? FROM json_each(?)`)
    .run(description ?? null, version, now(), JSON.stringify(devices))
  return devices.map(({ id }) => id)
}

it.concurrent("confirms an automatic inbox update without returning the prompt or result a second time", async ({
  onTestFinished,
}) => {
  const { store, post } = await liveRelay(onTestFinished)
  const run = Effect.runSync
  const device = testDevice()
  run(store.upsertDevice(device))
  const task = run(store.createDelegation({ prompt: "Private prompt" }, device.id, "owner"))
  const ack = `/api/inbox/${task.id}/ack`
  const receipt = ack + "?view=receipt"
  const early = await post(receipt, {})
  expect(early.status).toBe(409)
  await early.body?.cancel()
  run(store.finishTask(task.id, device.id, "Private result"))
  expect(run(store.inboxFor("owner")).items).toHaveLength(1)
  const automatic = await post(receipt, {})
  expect(await automatic.json()).toEqual({ id: task.id, status: "completed" })
  expect(run(store.inboxFor("owner")).items).toEqual([])
  const explicit = await post(ack, {})
  expect(await explicit.json()).toMatchObject({
    id: task.id,
    promptPreview: "Private prompt",
    resultPreview: "Private result",
  })
})

it.concurrent("compresses large pages, results, traces and threads only for gzip clients", async ({
  onTestFinished,
}) => {
  const { store, url, token } = await liveRelay(onTestFinished)
  const get = (path: string, encoding: string) =>
    fetch(url + path, {
      headers: { authorization: "Bearer " + token, "accept-encoding": encoding },
    })
  const run = Effect.runSync
  const target = testDevice({
    workspaces: Array.from({ length: 64 }, (_, i) => ({
      path: `/home/runner/work/project/packages/workspace-${i}`,
      label: `Workspace ${i}`,
    })),
  })
  run(store.upsertDevice(target))
  const task = run(store.createDelegation({ prompt: "Build" }, target.id, "owner"))
  run(store.finishTask(task.id, target.id, "Build complete. ".repeat(5_000)))
  for (let i = 1; i < 64; i++) {
    run(store.upsertDevice(testDevice({ description: "测试站".repeat(120) })))
  }
  const small = await get("/api/devices/page?limit=8", "gzip")
  expect(small.headers.has("content-encoding")).toBe(false)
  expect(small.headers.has("vary")).toBe(false)
  expect(await small.json()).toHaveProperty("devices.length", 8)

  for (const path of [
    "/api/devices/page?limit=64",
    "/api/devices/overview?view=page",
    `/api/tasks/${task.id}?view=status`,
    `/api/tasks/${task.id}/trace?wait=20`,
    `/api/tasks/${task.id}/trace?wait=20&after=previous&view=changes`,
    `/api/threads/${task.threadId}?view=history`,
  ]) {
    const plain = await get(path, "deflate, gzip;q=0")
    expect(plain.headers.has("content-encoding")).toBe(false)
    const zipped = await get(path, "deflate, GZip")
    expect(zipped.status).toBe(200)
    expect(zipped.headers.get("vary")).toBe("Accept-Encoding")
    expect(zipped.headers.get("content-encoding")).toBe("gzip")
    expect(zipped.headers.get("content-type")).toBe("application/json")
    expect(zipped.headers.get("cache-control")).toBe("no-store")
    expect(await zipped.text()).toBe(await plain.text())
  }
})

it.concurrent("rechecks access and visible work before confirming an unchanged terminal watch", async ({
  onTestFinished,
}) => {
  const { store, url, token, post } = await liveRelay(onTestFinished)
  const run = Effect.runSync
  const allowed = testDevice({ status: "offline" })
  const hidden = testDevice()
  run(store.upsertDevice(allowed))
  run(store.upsertDevice(hidden))
  const pair = (device: typeof allowed) => {
    const invite = run(
      store.createPairing({
        label: "Watch",
        roles: ["client"],
        scope: { tasks: "own", targets: [device.id] },
      }),
    )
    const [credential] = run(store.exchangePairing(invite.token)).credentials
    if (!credential) throw new Error("Expected a client token")
    return credential
  }
  const credential = pair(allowed)
  const other = pair(hidden)
  const get = (key: string, etag?: string) =>
    fetch(url + "/api/devices/overview?view=page&watch=1", {
      headers: { authorization: "Bearer " + key, ...(etag ? { "if-none-match": etag } : {}) },
    })
  const validator = (response: Response) => {
    const etag = response.headers.get("etag")
    if (!etag) throw new Error("Expected a watch validator")
    return etag
  }
  const first = await get(credential.token)
  const etag = validator(first)
  expect(await first.json()).toMatchObject({ devices: [{ id: allowed.id, queued: 0 }] })
  run(store.markDeviceOffline(hidden.id))
  run(store.markDeviceOffline(allowed.id))
  const same = await get(credential.token, etag)
  expect(same.status).toBe(304)
  expect(same.headers.get("etag")).toBe(etag)
  expect(same.headers.get("vary")).toBe(first.headers.get("vary"))
  expect(same.headers.get("cache-control")).toBe("no-store")
  const switched = await get(other.token, etag)
  expect(await switched.json()).toMatchObject({ devices: [{ id: hidden.id }] })
  expect((await get(other.token, validator(switched))).status).toBe(304)
  const full = await get(token, etag)
  const snapshot = await full.json()
  expect(snapshot).toHaveProperty("devices.length", 2)
  expect((await get(token, validator(full))).status).toBe(304)
  const scoped = await get(credential.token, validator(full))
  expect(await scoped.json()).toMatchObject({ devices: [{ id: allowed.id }] })

  // Queue from a second database connection, then cancel through the running relay.
  const task = run(store.createDelegation({ prompt: "Queued work" }, allowed.id, "owner"))
  const queued = await get(token, validator(full))
  const updated = await queued.json()
  expect(updated).toHaveProperty(
    "devices",
    expect.arrayContaining([expect.objectContaining({ id: allowed.id, queued: 1 })]),
  )
  const secondTerminal = await get(token, validator(full))
  expect(await secondTerminal.json()).toEqual(updated)
  const changed = await get(credential.token, etag)
  expect(await changed.json()).toMatchObject({ devices: [{ id: allowed.id, queued: 1 }] })
  const cancelled = await post(`/api/tasks/${task.id}/cancel`, {})
  expect(await cancelled.json()).toMatchObject({ status: "cancelled" })
  const idle = await get(token, validator(queued))
  expect(await idle.json()).toEqual(snapshot)
  run(store.revokeAuthSession(credential.session.id))
  const denied = await get(credential.token, validator(changed))
  expect(denied.status).toBe(401)
  await denied.body?.cancel()
})

it.concurrent("keeps every device in order when the live overview exceeds one response", async ({
  onTestFinished,
}) => {
  const { store, database, url, token, post } = await liveRelay(onTestFinished)
  const description = "测试站".repeat(170)
  const names = Array.from({ length: 1_300 }, (_, index) => (index % 2 ? "worker" : "builder"))
  seedDevices(database, names, description)
  const client = RelayClient.make({ baseUrl: url, token })
  const snapshot = await Effect.runPromise(client.deviceOverview())
  expect(snapshot).toHaveLength(1_300)
  // Comparing the full snapshots can outlast the relay's idle timeout on a busy runner.
  // Don't reuse this connection for the progress update.
  const legacy = await fetch(url + "/api/devices/overview", {
    headers: { authorization: "Bearer " + token, connection: "close" },
  })
  expect(snapshot).toEqual(await legacy.json())
  const watch = client.deviceOverview("watch")
  const other = client.deviceOverview("watch")
  const [first, second] = await Promise.all([Effect.runPromise(watch), Effect.runPromise(other)])
  expect(first).toEqual(snapshot)
  expect(second).toEqual(snapshot)
  expect(await Effect.runPromise(watch)).toBe(first)
  expect(await Effect.runPromise(other)).toBe(second)
  const worker = snapshot.reduce((a, b) => (a.id > b.id ? a : b))
  const run = Effect.runSync
  const task = run(store.createDelegation({ prompt: "Build" }, worker.id, "owner"))
  const { runId } = run(store.assignTask(task.id)).work
  run(store.acceptTask(task.id, worker.id, runId))
  const busy = await Effect.runPromise(watch)
  expect(busy.find((device) => device.id === worker.id)?.active).toBe(1)
  const progress = await post(`/api/tasks/${task.id}/progress`, { note: "Compiling", runId })
  expect(await progress.json()).toMatchObject({ note: "Compiling" })
  expect(await Effect.runPromise(watch)).toBe(busy)

  run(store.finishTask(task.id, worker.id, "Built", undefined, undefined, runId))
  const idle = await Effect.runPromise(watch)
  expect(idle.find((device) => device.id === worker.id)?.active).toBe(0)
  await Effect.runPromise(client.markCompletionSeen(task.id))
  expect(await Effect.runPromise(watch)).toBe(idle)
  Effect.runSync(store.markDeviceOffline(worker.id))
  const next = await Effect.runPromise(watch)
  expect(next.find((device) => device.id === worker.id)?.status).toBe("offline")
})

it.concurrent("sends only the requested inventory fields and keeps cached bot targets when a gateway goes offline", async ({
  onTestFinished,
}) => {
  const { store, database, url, token } = await liveRelay(onTestFinished)
  const run = Effect.runSync
  const bot = { id: BotId.make("research"), name: "Research", description: "Reports" }
  const device = testDevice({
    providers: ["grok-bot"],
    bots: [bot],
    workspaces: [{ path: "/project", label: "Project" }],
  })
  run(store.upsertDevice(device))
  run(store.heartbeat(device.id, "busy", [], true))
  const forgotten = testDevice({ status: "offline", providers: ["grok-bot"], bots: [bot] })
  run(store.upsertDevice(forgotten))
  run(store.forgetDevice(forgotten.id))
  const page = async (view: string) => {
    const response = await fetch(url + "/api/devices/page?view=" + view, {
      headers: { authorization: "Bearer " + token },
    })
    expect(response.status).toBe(200)
    return response.json()
  }
  const host = { id: device.id, name: device.name, status: "busy" }
  expect(await page("versions")).toEqual({ devices: [{ ...host, version: device.version }] })
  const gateway = { ...host, hostname: device.hostname, botsUnavailable: true }
  expect(await page("targets")).toEqual({
    devices: [{ ...gateway, bots: [{ id: bot.id, name: bot.name }] }],
  })
  expect(await page("bots")).toEqual({ devices: [{ ...gateway, bots: [bot] }] })
  expect(await page("full")).toMatchObject({ devices: [{ bots: [bot] }] })
  const details = await page("full&bots=omit")
  expect(details).toMatchObject({
    devices: [{ ...gateway, capabilities: device.capabilities, workspaces: device.workspaces }],
  })
  expect(details).not.toHaveProperty("devices.0.bots")
  expect(await page("health")).toEqual({
    devices: [
      {
        ...gateway,
        platform: device.platform,
        architecture: device.architecture,
        providers: device.providers,
        workspaces: device.workspaces,
        version: device.version,
        lastSeenAt: expect.any(String),
        queue: { queued: 0 },
      },
    ],
  })
  for (const query of ["view=unknown", "limit=0", "limit=257", "limit=1.5"]) {
    const invalid = await fetch(url + "/api/devices/page?" + query, {
      headers: { authorization: "Bearer " + token },
    })
    expect(invalid.status).toBe(400)
  }

  const client = RelayClient.make({ baseUrl: url, token })
  const peers = seedDevices(database, Array<string>(256).fill("peer"))
  const expected = [device.id, ...peers].sort()
  expect(await Effect.runPromise(client.deviceTargets("worker/research"))).toEqual([
    { ...gateway, bots: [{ id: bot.id, name: bot.name }] },
  ])
  expect(await Effect.runPromise(client.deviceTargets("missing"))).toEqual([
    { ...gateway, bots: [] },
  ])
  expect(await page("versions")).toMatchObject({ nextCursor: expected[255] })
  expect(await page("versions&large=1")).not.toHaveProperty("nextCursor")
  expect(await page("versions&large=1&limit=1")).toMatchObject({ nextCursor: expected[0] })
  await expect(Effect.runPromise(client.previewDeviceUpgrade())).rejects.toMatchObject({
    status: 409,
    message: expect.stringContaining("--device"),
  })
  for (const view of ["full", "bots"]) {
    // Old clients reject more than 16 devices, even if the page is small.
    expect(await page(view)).toMatchObject({ nextCursor: expected[15] })
    expect(await page(`${view}&limit=256`)).toMatchObject({ nextCursor: expected[255] })
    expect(await page(`${view}&limit=256&large=1`)).not.toHaveProperty("nextCursor")
    expect(await page(`${view}&limit=2&large=1`)).toMatchObject({ nextCursor: expected[1] })
  }
  expect(await page("full&limit=2")).toMatchObject({ nextCursor: expected[1] })
  expect(await page("health&large=1")).not.toHaveProperty("nextCursor")
  expect(await page("targets&large=1")).not.toHaveProperty("nextCursor")
  for (const rows of [
    await Effect.runPromise(client.devices()),
    await Effect.runPromise(client.deviceVersions()),
    await Effect.runPromise(client.deviceHealth()),
    await Effect.runPromise(client.deviceTargets()),
    await Effect.runPromise(client.botHosts()),
  ]) {
    expect(rows.map(({ id }) => id).sort()).toEqual(expected)
    expect(rows.at(-1)?.name).toBe("worker")
  }

  const gatewayOnly = testDevice({
    name: "offline",
    status: "offline",
    providers: ["grok-bot"],
    bots: [],
    botsUnavailable: true,
  })
  run(store.upsertDevice(gatewayOnly))
  run(store.upsertDevice(testDevice({ providers: ["grok-bot"], bots: [] })))
  const commands = RelayClient.makeForCommands({ baseUrl: url, token })
  expect(await Effect.runPromise(commands.botHosts())).toMatchObject([
    { id: gatewayOnly.id, status: "offline", botsUnavailable: true },
    { ...gateway, bots: [bot] },
  ])
})

it.concurrent("keeps every possible bot match when a slash could belong to either name", async ({
  onTestFinished,
}) => {
  const { store, url, token } = await liveRelay(onTestFinished)
  const bots = [
    { id: BotId.make("whole"), name: "Café/Studio/Design" },
    { id: BotId.make("nested"), name: "Studio/Design" },
    { id: BotId.make("Design"), name: "Artwork" },
  ]
  const device = testDevice({
    name: "Café/Studio",
    hostname: "Café",
    providers: ["grok-bot"],
    bots: [...bots, { id: BotId.make("other"), name: "Other" }],
  })
  Effect.runSync(store.upsertDevice(device))
  const other = testDevice({
    name: "Zürich",
    providers: ["grok-bot"],
    bots: [{ id: BotId.make("local"), name: "Design" }],
  })
  Effect.runSync(store.upsertDevice(other))
  const client = RelayClient.make({ baseUrl: url, token })
  expect(await Effect.runPromise(client.deviceTargets("CAFÉ/studio/Design"))).toMatchObject([
    { id: device.id, bots },
  ])
  expect(await Effect.runPromise(client.deviceTargets("Design"))).toMatchObject([
    { id: device.id, bots: [bots[2]] },
    { id: other.id, bots: other.bots },
  ])

  const renamed = { id: BotId.make("local"), name: "İstanbul" }
  Effect.runSync(store.heartbeat(other.id, "online", [renamed]))
  expect(await Effect.runPromise(client.deviceTargets("i\u0307stanbul"))).toMatchObject([
    { id: other.id, bots: [renamed] },
  ])
  expect(await Effect.runPromise(client.deviceTargets("Design"))).toMatchObject([
    { id: device.id, bots: [bots[2]] },
  ])
})

it.concurrent("previews and replaces only the selected worker's upgrade, even with duplicate names", async ({
  onTestFinished,
}) => {
  const { store, url, token, directory } = await liveRelay(onTestFinished)
  const run = Effect.runSync
  const target = testDevice({ status: "offline" })
  const peer = testDevice({ status: "offline" })
  for (const device of [target, peer]) run(store.upsertDevice(device))
  const initial = run(store.createUpgradeOperations({ target: "latest", restart: true }))
  const original = initial.find((op) => op.targetDeviceId === target.id)
  const other = initial.find((op) => op.targetDeviceId === peer.id)
  if (!original || !other) throw new Error("Expected both workers to have queued upgrades")
  const legacy = testDevice({ version: "0.4.10" })
  run(store.upsertDevice(legacy))
  const client = RelayClient.make({ baseUrl: url, token })
  const input = { target: "latest", restart: true }
  await expect(Effect.runPromise(client.previewDeviceUpgrade(legacy.id))).rejects.toMatchObject({
    status: 409,
  })
  await expect(
    Effect.runPromise(client.createUpgradeOperations(input, legacy.id)),
  ).rejects.toMatchObject({ status: 409 })
  const upgrade = (...args: string[]) =>
    execa(process.execPath, ["bin/cohall.js", "upgrade", ...args], {
      env: {
        COHALL_CONFIG: join(directory, "client.json"),
        COHALL_RELAY_URL: url,
        COHALL_TOKEN: token,
      },
    })
  await expect(upgrade("--device", "worker")).rejects.toThrow("device ID")
  await expect(upgrade("--all", "--device", target.id)).rejects.toThrow("either --device or --all")
  const args = ["--device", target.id, "--to", "v1.2.3", "--no-restart"]
  const preview = await upgrade(...args, "--dry-run")
  expect(JSON.parse(preview.stdout)).toEqual({
    dry_run: true,
    requested_version: "1.2.3",
    restart: false,
    devices: [{ id: target.id, name: target.name, version: target.version, status: "offline" }],
  })
  expect(run(store.listOperations())).toEqual(expect.arrayContaining([...initial]))
  const result = await upgrade(...args)
  expect(JSON.parse(result.stdout)).toMatchObject({
    queued: 1,
    operations: [
      { targetDeviceId: target.id, requestedVersion: "1.2.3", restart: false, status: "queued" },
    ],
  })
  const operations = run(store.listOperations())
  expect(operations.find(({ id }) => id === original.id)?.status).toBe("failed")
  expect(operations).toContainEqual(other)
  run(store.assignOperation(other.id))
  await expect(
    Effect.runPromise(client.createUpgradeOperations(input, peer.id)),
  ).rejects.toMatchObject({ status: 409 })
  await expect(
    Effect.runPromise(client.createUpgradeOperations(input, target.id)),
  ).resolves.toMatchObject([{ targetDeviceId: target.id }])
})

it.concurrent("rejects unprivileged, forgotten and ambiguous upgrade targets without queuing work", async ({
  onTestFinished,
}) => {
  const { store, url, token, post } = await liveRelay(onTestFinished)
  const run = Effect.runSync
  const device = testDevice({ status: "offline" })
  run(store.upsertDevice(device))
  const input = { target: "latest", restart: true }
  const invite = run(store.createPairing({ label: "Requester", roles: ["client"] }))
  const [credential] = run(store.exchangePairing(invite.token)).credentials
  if (!credential) throw new Error("Expected a client token")
  const client = RelayClient.make({ baseUrl: url, token: credential.token })
  await expect(Effect.runPromise(client.previewDeviceUpgrade(device.id))).rejects.toMatchObject({
    status: 403,
  })
  await expect(
    Effect.runPromise(client.createUpgradeOperations(input, device.id)),
  ).rejects.toMatchObject({ status: 403 })
  expect((await post("/api/operations/upgrades", { ...input, deviceId: device.id })).status).toBe(
    400,
  )
  run(store.forgetDevice(device.id))
  const owner = RelayClient.make({ baseUrl: url, token })
  await expect(Effect.runPromise(owner.previewDeviceUpgrade(device.id))).rejects.toMatchObject({
    status: 404,
    message: expect.stringContaining("Unknown device"),
  })
  await expect(
    Effect.runPromise(owner.createUpgradeOperations(input, device.id)),
  ).rejects.toMatchObject({ status: 404 })
  expect(run(store.listOperations())).toEqual([])
})

it.concurrent("returns the field error without an exception wrapper for invalid relay requests", async ({
  onTestFinished,
}) => {
  const { post } = await liveRelay(onTestFinished)
  for (const [path, field, valid] of [
    ["/api/tasks", "prompt", {}],
    ["/api/auth/pairings", "label", { roles: ["client"] }],
    ["/api/auth/pairings", "roles", { label: "client" }],
    ["/api/operations/upgrades", "target", { restart: false }],
  ] as const) {
    for (const value of [null, 42, false, []]) {
      const response = await post(path, { ...valid, [field]: value })
      expect(response.status).toBe(400)
      const { error } = Schema.decodeUnknownSync(ErrorResponse)(await response.json())
      expect(error).toContain(field)
      expect(error).not.toContain("SchemaError")
    }
  }
})

it.concurrent("names exactly the incompatible devices and returns a conflict for every blocked upgrade fleet", async ({
  onTestFinished,
}) => {
  const { post, store } = await liveRelay(onTestFinished)
  const devices = [
    testDevice({ name: "first-host" }),
    testDevice({ name: "second-host" }),
    testDevice({ name: "third-host" }),
  ]
  for (const blockers of subsets(devices).sort((a, b) => b.length - a.length)) {
    for (const device of devices)
      Effect.runSync(
        store.upsertDevice({ ...device, version: blockers.includes(device) ? "0.4.10" : "0.5.0" }),
      )
    const response = await post("/api/operations/upgrades", { target: "latest", restart: false })
    if (!blockers.length) {
      expect(response.status).toBe(201)
      continue
    }
    expect(response.status).toBe(409)
    const { error } = Schema.decodeUnknownSync(ErrorResponse)(await response.json())
    for (const device of devices)
      expect(error.includes(device.name)).toBe(blockers.includes(device))
    expect(Effect.runSync(store.listOperations())).toEqual([])
  }
})

it.concurrent("lists complete task IDs until a full queue no longer blocks forgetting a device", async ({
  onTestFinished,
}) => {
  const { store, url, token } = await liveRelay(onTestFinished)
  const device = testDevice({ status: "offline" })
  Effect.runSync(store.upsertDevice(device))
  const pending = new Set<TaskId>()
  for (let index = 0; index < 100; index += 1) {
    const task = Effect.runSync(
      store.createDelegation({ prompt: "Wait for the lost device" }, device.id, "owner"),
    )
    pending.add(task.id)
  }
  const client = RelayClient.make({ baseUrl: url, token })
  while (pending.size > 0) {
    const error = await Effect.runPromise(Effect.flip(client.forgetDevice(device.id)))
    expect(error).toMatchObject({ status: 409 })
    expect(error.message).toContain(`(${pending.size})`)
    const ids = error.message.slice(error.message.lastIndexOf(": ") + 2).split(", ")
    for (const id of Schema.decodeUnknownSync(Schema.Array(TaskId))(ids)) {
      expect(pending.delete(id)).toBe(true)
      Effect.runSync(store.requestCancellation(id))
    }
  }
  expect((await Effect.runPromise(client.forgetDevice(device.id))).id).toBe(device.id)
})

it.concurrent("keeps all recent task IDs in thread history when handoff context fills the full response", async ({
  onTestFinished,
}) => {
  const { store, url, token, directory } = await liveRelay(onTestFinished)
  const run = Effect.runSync
  const target = worker()
  run(store.upsertDevice(target))
  const context = "Project notes ".repeat(9000)
  const root = run(store.createDelegation({ prompt: "Start", context }, target.id, "owner"))
  const { work } = run(store.assignTask(root.id))
  run(store.acceptTask(root.id, target.id, work.runId))
  const excerpt = "First part".repeat(400)
  const result = excerpt + "Review complete. ".repeat(6500)
  run(store.finishTask(root.id, target.id, result))
  const tasks = [run(store.getTask(root.id))]
  for (let i = 1; i < 19; i++) {
    tasks.push(
      run(
        store.createDelegation(
          { prompt: `Follow-up ${i}`, context, threadId: root.threadId },
          target.id,
          "owner",
        ),
      ),
    )
  }
  const client = RelayClient.make({ baseUrl: url, token })
  const full = await Effect.runPromise(client.threadContext(root.threadId))
  expect(full.truncated).toBe(true)
  expect(full.tasks.at(-1)?.context).toBe(context)
  expect(full.messages[1]?.content).toBe(result)
  const response = await fetch(`${url}/api/threads/${root.threadId}?view=history`, {
    headers: { authorization: "Bearer " + token },
  })
  const history = await response.json()
  expect(history).toEqual({
    thread: full.thread,
    messages: full.messages,
    tasks: tasks.map(({ prompt: _prompt, context: _context, result: _result, ...task }) => task),
    truncated: false,
  })
  const preview = await Effect.runPromise(client.threadHistory(root.threadId, "preview"))
  expect(preview).toEqual({
    ...history,
    messages: full.messages.with(1, {
      ...full.messages[1]!,
      content: `${excerpt}\n[Shortened. Read the full result with task_status.]`,
    }),
  })
  const { stdout } = await execa(process.execPath, ["bin/cohall.js", "thread", root.threadId], {
    env: {
      COHALL_CONFIG: join(directory, "client.json"),
      COHALL_RELAY_URL: url,
      COHALL_TOKEN: token,
    },
  })
  expect(JSON.parse(stdout)).toEqual(history)
})

it.concurrent("keeps task inputs and past answers out of status replies, including retried submissions", async ({
  onTestFinished,
}) => {
  const { store, url, token } = await liveRelay(onTestFinished)
  const run = Effect.runSync
  const target = worker()
  run(store.upsertDevice(target))
  const post = async (path: string, input?: unknown, query = "?view=status") => {
    const response = await fetch(`${url}/api/tasks${path}${query}`, {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify(input ?? {}),
    })
    expect(response.ok).toBe(true)
    return response.json()
  }
  const input = {
    requestId: TaskRequestId.make(crypto.randomUUID()),
    targetDeviceId: target.id,
    prompt: "Build",
    context: "Project notes",
  }
  const client = RelayClient.make({ baseUrl: url, token })
  const created = await post("", input)
  const task = await Effect.runPromise(client.createTask(input))
  const queued = {
    id: task.id,
    threadId: task.threadId,
    targetDeviceId: target.id,
    provider: task.provider,
    status: "queued",
  }
  expect(created).toEqual(queued)
  await expect(Effect.runPromise(client.getTaskTurn(task.id))).resolves.toEqual({ id: task.id })
  const ask = (question: string) => {
    const { runId } = run(store.assignTask(task.id)).work
    if (!runId) throw new Error("Missing run")
    const paused = run(
      store.pauseTaskForInput(task.id, target.id, {
        runId,
        question: RequestTaskInput.fields.question.make(question),
      }),
    )
    const request = paused.clarifications?.at(-1)
    if (!request) throw new Error("Missing question")
    return request
  }
  const first = ask("Which branch?")
  const answer = { requestId: first.id, answer: "main" }
  expect(await post(`/${task.id}/answer`, answer)).toEqual(queued)
  const pending = ask("Which tests?")
  const response = await fetch(`${url}/api/tasks/${task.id}?view=status`, {
    headers: { authorization: "Bearer " + token },
  })
  const paused = { ...queued, status: "needs_input", clarifications: [pending] }
  expect(await response.json()).toEqual(paused)
  expect(await post("", input)).toEqual(paused)
  expect(await post(`/${task.id}/answer`, answer)).toEqual(paused)
  await expect(Effect.runPromise(client.getTask(task.id))).resolves.toMatchObject({
    prompt: "Build",
    context: "Project notes",
    clarifications: [{ answer: { text: "main" } }, pending],
  })
  const cancelled = { ...queued, status: "cancelled" }
  expect(await post(`/${task.id}/cancel`)).toEqual(cancelled)
  expect(await post("", input)).toEqual({ ...cancelled, inboxPending: true })
  await Effect.runPromise(client.markCompletionSeen(task.id))
  expect(await post("", input)).toEqual({ ...cancelled, inboxPending: false })
  expect(await post("", input, "")).toEqual(await Effect.runPromise(client.getTask(task.id)))
})

it.concurrent("stops an expired file task before reusing a slot that lost file support", async ({
  onTestFinished,
}) => {
  const { store, connectWorker, directory } = await liveRelay(onTestFinished)
  const run = Effect.runSync
  const device = worker()
  run(store.upsertDevice(device))
  const expiresAt = Timestamp.make(new Date(Date.now() + 60_000).toISOString())
  const review = {
    prompt: "Review",
    attachments: [{ name: "report.txt", data: Buffer.from("draft").toString("base64") }],
  }
  const first = run(store.createDelegation({ ...review, expiresAt }, device.id, "owner"))
  const { runId } = run(store.assignTask(first.id, { markDispatched: true })).work
  if (!runId) throw new Error("Missing first run")
  run(store.acceptTask(first.id, device.id, runId))
  run(store.requeueTasksFor(device.id))
  const second = run(store.createDelegation(review, device.id, "owner"))
  const next = run(store.createDelegation({ prompt: "Build" }, device.id, "owner"))

  expect(makeDeadlineDue(directory, expiresAt)).toBe(1)
  const { send, waitForEvent } = await connectWorker({
    ...device,
    capabilities: device.capabilities.filter(({ id }) => id !== "task-attachments"),
  })
  const turn = { taskId: first.id, runId }
  expect(await waitForEvent((event) => event._tag === "CancelTask")).toEqual({
    _tag: "CancelTask",
    ...turn,
  })
  expect(run(store.getTask(second.id)).status).toBe("queued")
  send({ _tag: "TaskCancelled", ...turn })
  await waitForEvent((event) => event._tag === "TaskAssigned" && event.task.id === next.id)
  expect(run(store.getTask(next.id)).status).toBe("assigned")
  expect(run(store.getTask(first.id))).toMatchObject({ status: "failed", error: taskDeadlineError })
  expect(run(store.getTask(second.id))).toMatchObject({
    status: "failed",
    error: expect.stringContaining("Upgrade the worker"),
  })
  expect(run(store.listAttachments(second.id))).toEqual([
    { name: "report.txt", direction: "input", bytes: 5 },
  ])
})

it.concurrent("sends each stop once when a worker cancels a parent and child together", async ({
  onTestFinished,
}) => {
  const { store, url, token, directory, connectWorker } = await liveRelay(onTestFinished)
  const run = Effect.runSync
  const botId = BotId.make("builder")
  const target = { ...worker(), bots: [{ id: botId, name: "Builder" }] }
  run(store.upsertDevice(target))
  const parent = run(store.createDelegation({ prompt: "Review" }, target.id, "owner"))
  const child = run(
    store.createDelegation(
      { prompt: "Build", parentTaskId: parent.id, threadId: parent.threadId, botId },
      target.id,
      "owner",
    ),
  )
  const client = RelayClient.make({ baseUrl: url, token })
  const { send, events, waitForEvent } = await connectWorker(target)
  for (const task of [parent, child])
    await waitForEvent((event) => event._tag === "TaskAssigned" && event.task.id === task.id)
  expect(events.filter((event) => event._tag === "TaskAssigned")).toHaveLength(2)
  await Effect.runPromise(client.cancelTask(parent.id))
  for (const task of [parent, child])
    await waitForEvent((event) => event._tag === "CancelTask" && event.taskId === task.id)
  const expiresAt = Timestamp.make(new Date(Date.now() + 60_000).toISOString())
  const next = await Effect.runPromise(
    client.createTask({ prompt: "Next", targetDeviceId: target.id, expiresAt }),
  )
  expect(next.status).toBe("queued")
  for (const task of [parent, child]) {
    const { runId } = run(store.getTask(task.id))
    if (!runId) throw new Error("Missing run")
    send({ _tag: "TaskCancelled", taskId: task.id, runId })
  }
  await waitForEvent((event) => event._tag === "TaskSettled" && event.taskId === child.id)
  await waitForEvent((event) => event._tag === "TaskAssigned" && event.task.id === next.id)
  expect(events.filter((event) => event._tag === "CancelTask")).toHaveLength(2)
  const assigned = run(store.getTask(next.id))
  expect(assigned.status).toBe("assigned")
  if (!assigned.runId) throw new Error("Missing next run")
  // A late result can be the first event to notice expiry.
  expect(makeDeadlineDue(directory, expiresAt)).toBe(1)
  const turn = { taskId: next.id, runId: assigned.runId }
  send({ _tag: "TaskFinished", ...turn, result: "Late" })
  expect(
    await waitForEvent((event) => event._tag === "CancelTask" && event.taskId === next.id),
  ).toEqual({ _tag: "CancelTask", ...turn })
  send({ _tag: "TaskCancelled", ...turn })
  expect(await Effect.runPromise(client.getTask(next.id, 5))).toMatchObject({
    status: "failed",
    error: taskDeadlineError,
  })
})

it.concurrent("settles stale and legacy cancellation replies without resending the same cancellation", async ({
  onTestFinished,
}) => {
  const { store, connectWorker } = await liveRelay(onTestFinished)
  const run = Effect.runSync
  const target = worker()
  run(store.upsertDevice(target))
  const { id: taskId } = run(store.createDelegation({ prompt: "Build" }, target.id, "owner"))
  const first = run(store.assignTask(taskId)).work
  if (!first.runId) throw new Error("Missing initial run")
  const paused = run(
    store.pauseTaskForInput(taskId, target.id, {
      runId: first.runId,
      question: RequestTaskInput.fields.question.make("Which branch?"),
    }),
  )
  const question = paused.clarifications?.[0]
  if (!question) throw new Error("Missing question")
  run(
    store.answerTaskInput(taskId, "owner", {
      requestId: question.id,
      answer: AnswerTaskInput.fields.answer.make("main"),
    }),
  )
  const { runId } = run(store.assignTask(taskId, { markDispatched: true })).work
  if (!runId) throw new Error("Missing resumed run")
  run(store.requeueTasksFor(target.id))
  expect(run(store.requestCancellation(taskId)).status).toBe("cancelling")

  const connect = async (device: Device) => {
    const connection = await connectWorker(device)
    await connection.waitForEvent((event) => event._tag === "CancelTask")
    expect(connection.events).toEqual([{ _tag: "CancelTask", taskId, runId }])
    return connection
  }
  const legacy = await connect({ ...target, capabilities: [], version: "0.9.0" })
  legacy.send({ _tag: "TaskCancelled", taskId })
  legacy.send({ _tag: "TaskCancelled", taskId, runId: first.runId })
  await legacy.waitForEvent((event) => event._tag === "TaskSettled" && event.runId === first.runId)
  expect(legacy.events.slice(1)).toEqual([
    { _tag: "TaskSettled", taskId },
    { _tag: "TaskSettled", taskId, runId: first.runId },
  ])
  expect(run(store.getTask(taskId))).toMatchObject({ status: "cancelling", runId })
  legacy.socket.close()
  await once(legacy.socket, "close")
  const current = await connect(target)
  current.send({ _tag: "TaskCancelled", taskId, runId })
  await current.waitForEvent((event) => event._tag === "TaskSettled" && event.runId === runId)
  expect(run(store.getTask(taskId)).status).toBe("cancelled")
})

it.concurrent("acknowledges every kind of replayed terminal message after the original history is pruned", async ({
  onTestFinished,
}) => {
  const { store, url, token } = await liveRelay(onTestFinished)
  const run = Effect.runSync
  const target = worker()
  run(store.upsertDevice(target))
  const finish = () => {
    const task = run(store.createDelegation({ prompt: "Run" }, target.id, "owner"))
    const { work } = run(store.assignTask(task.id))
    return run(store.finishTask(task.id, target.id, "Done", undefined, undefined, work.runId))
  }
  const task = finish()
  finish()
  const operation = () => {
    const item = run(store.createUpgradeOperations({ target: "latest", restart: false }))[0]
    if (!item) throw new Error("Missing operation")
    return run(store.finishOperation(item.id, target.id, "Done"))
  }
  const pruned = operation()
  operation()
  expect(run(Effect.flip(store.getTask(task.id)))).toMatchObject({ missingRecord: "task" })
  expect(run(store.listOperations()).some((item) => item.id === pruned.id)).toBe(false)
  const ws = new WebSocket(url.replace("http", "ws") + "/ws/device")
  try {
    await once(ws, "open")
    const send = (event: SocketEvent) => ws.send(JSON.stringify(event))
    const event = async () =>
      Schema.decodeUnknownSync(SocketEvent)(JSON.parse(String((await once(ws, "message"))[0])))
    const connected = event()
    send({ _tag: "Authenticate", token })
    expect((await connected)._tag).toBe("Connected")
    send({ _tag: "DeviceHello", device: target })
    const taskId = task.id
    const runId = task.runId
    if (!runId) throw new Error("Missing run")
    const operationId = pruned.id
    const events = [
      { _tag: "TaskFinished", taskId, runId, result: "Done" },
      { _tag: "TaskFailed", taskId, runId, error: "Failed" },
      {
        _tag: "TaskInputRequested",
        taskId,
        runId,
        question: Schema.decodeUnknownSync(TaskClarification.fields.question)("Which branch?"),
      },
      { _tag: "TaskCancelled", taskId, runId },
      { _tag: "OperationFinished", operationId, result: "Done" },
      { _tag: "OperationFailed", operationId, error: "Failed" },
    ] satisfies SocketEvent[]
    for (const replay of events) {
      const ack = event()
      send(replay)
      expect(await ack).toEqual(
        "taskId" in replay
          ? { _tag: "TaskSettled", taskId, runId }
          : { _tag: "OperationSettled", operationId },
      )
    }
    expect(run(Effect.flip(store.getTask(taskId)))).toMatchObject({ missingRecord: "task" })
  } finally {
    ws.terminate()
  }
})
