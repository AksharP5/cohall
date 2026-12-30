import { RelayClient, RelayRequestError } from "@cohall/client"
import {
  BotId,
  TaskClarification,
  Device,
  DeviceId,
  Task,
  TaskCursor,
  TaskId,
  TaskInboxItem,
  TaskRequestId,
  TaskStatus,
  TaskTrace,
  ThreadContext,
  ThreadId,
  Timestamp,
  type CreateTaskInput,
} from "@cohall/protocol"
import { Deferred, Effect, Fiber, Schema } from "effect"
import { TestClock } from "effect/testing"
import * as FastCheck from "fast-check"
import { createServer } from "node:http"
import { describe, expect, it, vi } from "vitest"
import { ClientConfiguration } from "./config.ts"
import {
  acknowledgedTaskResult,
  clearInbox,
  createDelegation,
  type DelegateOptions,
  followTaskTrace,
  listBots,
  taskResult,
  waitForTask,
} from "./delegation.ts"

const timestamp = Timestamp.make("2026-08-09T12:00:00.000Z")
const device = Device.make({
  id: DeviceId.make("11111111-1111-4111-8111-111111111111"),
  name: "cloud",
  hostname: "cloud.local",
  platform: "linux",
  architecture: "x64",
  status: "online",
  providers: ["codex", "grok-bot"],
  bots: [
    { id: BotId.make("research-id"), name: "Research", description: "Find new projects" },
    { id: BotId.make("writer-id"), name: "Writer" },
  ],
  capabilities: [],
  workspaces: [],
  version: "1.0.0",
  lastSeenAt: timestamp,
})
const task = Task.make({
  id: TaskId.make("22222222-2222-4222-8222-222222222222"),
  threadId: ThreadId.make("33333333-3333-4333-8333-333333333333"),
  targetDeviceId: device.id,
  provider: "grok-bot",
  botId: BotId.make("research-id"),
  prompt: "Find a project",
  status: "completed",
  createdAt: timestamp,
  updatedAt: timestamp,
})
const configuration = ClientConfiguration.make({ relayUrl: "http://localhost:8787", token: "test" })

const client = (devices: ReadonlyArray<Device> = [device], tasks: ReadonlyArray<Task> = []) => ({
  ...RelayClient.make({ baseUrl: configuration.relayUrl, token: configuration.token }),
  deviceTargets: vi.fn(() => Effect.succeed(devices)),
  createTask: vi.fn((input: CreateTaskInput) =>
    Effect.succeed(
      Task.make({
        id: task.id,
        threadId: task.threadId,
        targetDeviceId: device.id,
        provider: "codex",
        status: "queued",
        createdAt: timestamp,
        updatedAt: timestamp,
        ...input,
      }),
    ),
  ),
  threadContext: vi.fn(() =>
    Effect.succeed(
      ThreadContext.make({
        thread: {
          id: task.threadId,
          title: "Projects",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        messages: [],
        tasks,
        truncated: false,
      }),
    ),
  ),
})

const delegate = (
  relay: Parameters<typeof createDelegation>[0],
  options: DelegateOptions,
  config = configuration,
) => Effect.runPromise(createDelegation(relay, config, options))

it("reports an empty client view before submitting a named task", async () => {
  const relay = client([])
  await expect(delegate(relay, { target: "@build", prompt: "Check" })).rejects.toMatchObject({
    message: "No Cohall devices are visible to this client",
    devices: [],
  })
  expect(relay.createTask).not.toHaveBeenCalled()
})

it.each(["initial lookup", "poll"] as const)(
  "times out and interrupts an unfinished %s",
  async (phase) => {
    await Effect.runPromise(
      Effect.gen(function* () {
        let polls = 0
        let failure: unknown
        let interrupted = false
        const relay = {
          ...client(),
          getTaskStatus: () => {
            polls += 1
            if (phase === "poll" && polls === 1)
              return Effect.succeed(Task.make({ ...task, status: "running" }))
            return Effect.never.pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  interrupted = true
                }),
              ),
            )
          },
        }
        const initial =
          phase === "initial lookup" ? task.id : Task.make({ ...task, status: "queued" })
        const waiting = yield* waitForTask(relay, initial, 5).pipe(
          Effect.tapError((cause) =>
            Effect.sync(() => {
              failure = cause
            }),
          ),
          Effect.ignore,
          Effect.forkChild,
        )
        yield* TestClock.adjust("5 seconds")
        expect(failure).toMatchObject({
          _tag: "Cohall.TaskWaitTimeoutError",
          taskId: task.id,
        })
        if (phase === "initial lookup") {
          expect(failure).not.toHaveProperty("status")
          expect(failure).toMatchObject({
            message: expect.stringContaining("because the relay did not answer"),
          })
        } else {
          expect(failure).toMatchObject({
            status: "running",
            message: expect.stringContaining("the task continues. Wait for this task again"),
          })
        }
        expect(interrupted).toBe(true)
        yield* Fiber.join(waiting)
      }).pipe(Effect.provide(TestClock.layer())),
    )
  },
)

it("reports the current status when a wait shorter than a held request times out", async () => {
  const relay = {
    ...client(),
    getTaskStatus: (_id: TaskId, waitSeconds = 0) =>
      Effect.succeed(Task.make({ ...task, status: "running" })).pipe(
        Effect.delay(`${waitSeconds} seconds`),
      ),
  }
  const failure = await Effect.runPromise(
    Effect.gen(function* () {
      const waiting = yield* waitForTask(relay, Task.make({ ...task, status: "assigned" }), 5).pipe(
        Effect.flip,
        Effect.forkChild,
      )
      yield* TestClock.adjust("5 seconds")
      return yield* Fiber.join(waiting)
    }).pipe(Effect.provide(TestClock.layer())),
  )
  expect(failure).toMatchObject({ _tag: "Cohall.TaskWaitTimeoutError", status: "running" })
})

it.each([
  { relay: "an older relay that answers at once", heldMs: 0, polls: 4 },
  { relay: "a relay that holds the request", heldMs: 20_000, polls: 1 },
])("polls $relay without hammering it", async ({ heldMs, polls }) => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const running = Task.make({ ...task, status: "running" })
      let asked = 0
      const getTaskStatus = () => {
        asked += 1
        return Effect.succeed(running).pipe(Effect.delay(heldMs))
      }
      const waiting = yield* waitForTask({ ...client(), getTaskStatus }, running, 60).pipe(
        Effect.forkChild,
      )
      yield* TestClock.adjust("3500 millis")
      expect(asked).toBe(polls)
      yield* Fiber.interrupt(waiting)
    }).pipe(Effect.provide(TestClock.layer())),
  )
})

it("keeps polling every second after the computer's clock steps back during a request", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const running = Task.make({ ...task, status: "running" })
      yield* TestClock.setTime(7_200_000)
      const held = yield* Deferred.make<void>()
      let asked = 0
      const getTaskStatus = () => {
        asked += 1
        return Deferred.await(held).pipe(Effect.as(running))
      }
      const waiting = yield* waitForTask({ ...client(), getTaskStatus }, running, 60).pipe(
        Effect.forkChild,
      )
      yield* TestClock.adjust(0)
      yield* TestClock.setTime(3_600_000)
      yield* Deferred.succeed(held, undefined)
      yield* TestClock.adjust("3500 millis")
      expect(asked).toBe(4)
      yield* Fiber.interrupt(waiting)
    }).pipe(Effect.provide(TestClock.layer())),
  )
})

it("waits through transient outages at any poll but stops at a definitive response", async () => {
  await FastCheck.assert(
    FastCheck.asyncProperty(
      FastCheck.boolean(),
      FastCheck.array(FastCheck.constantFrom(undefined, 502, 503, 504), {
        minLength: 1,
        maxLength: 4,
      }),
      FastCheck.constantFrom("completed" as const, 401, 403, 404),
      async (known, outages, final) => {
        const responses = [...outages, final]
        const getTaskStatus = () =>
          Effect.suspend(() => {
            if (responses.length === 0) return Effect.die("Polled after definitive response")
            const response = responses.shift()
            return response === "completed"
              ? Effect.succeed(task)
              : Effect.fail(
                  new RelayRequestError({
                    operation: "getTaskStatus",
                    message: "Relay unavailable",
                    ...(response === undefined ? {} : { status: response }),
                  }),
                )
          })
        const waiting = Effect.runPromise(
          Effect.gen(function* () {
            const fiber = yield* waitForTask(
              { ...client(), getTaskStatus },
              known ? Task.make({ ...task, status: "running" }) : task.id,
              30,
            ).pipe(Effect.forkChild)
            yield* TestClock.adjust("6 seconds")
            return yield* Fiber.join(fiber)
          }).pipe(Effect.provide(TestClock.layer())),
        )
        if (final === "completed") await expect(waiting).resolves.toEqual(task)
        else await expect(waiting).rejects.toMatchObject({ status: final })
        expect(responses).toHaveLength(0)
      },
    ),
    { seed: 255, numRuns: 24 },
  )
})

it("reports the current status when a proxy cuts held requests short", async () => {
  const cut = new RelayRequestError({
    operation: "getTaskStatus",
    message: "Timed out",
    status: 504,
  })
  const relay = {
    ...client(),
    getTaskStatus: (_id: TaskId, waitSeconds?: number) =>
      waitSeconds === undefined
        ? Effect.succeed(Task.make({ ...task, status: "running" }))
        : Effect.sleep("3 seconds").pipe(Effect.andThen(Effect.fail(cut))),
  }
  const failure = await Effect.runPromise(
    Effect.gen(function* () {
      const waiting = yield* waitForTask(relay, Task.make({ ...task, status: "queued" }), 10).pipe(
        Effect.flip,
        Effect.forkChild,
      )
      yield* TestClock.adjust("10 seconds")
      return yield* Fiber.join(waiting)
    }).pipe(Effect.provide(TestClock.layer())),
  )
  expect(failure).toMatchObject({
    status: "running",
    message: expect.stringContaining("is still running after 10 seconds"),
  })
})

it.each(["queued", "assigned", "running", "cancelling"] as const)(
  "reports the last known %s state during an outage",
  async (status) => {
    const outage = new RelayRequestError({ operation: "getTaskStatus", message: "fetch failed" })
    const relay = { ...client(), getTaskStatus: () => Effect.fail(outage) }
    const failure = await Effect.runPromise(
      Effect.gen(function* () {
        const waiting = yield* waitForTask(relay, Task.make({ ...task, status }), 5).pipe(
          Effect.flip,
          Effect.forkChild,
        )
        yield* TestClock.adjust("5 seconds")
        return yield* Fiber.join(waiting)
      }).pipe(Effect.provide(TestClock.layer())),
    )
    expect(failure).toMatchObject({
      _tag: "Cohall.TaskWaitTimeoutError",
      status,
      message: expect.stringMatching(
        new RegExp(`relay has been unreachable since .*last ${status}`),
      ),
    })
  },
)

const trace = (status: Task["status"], revision?: string) =>
  TaskTrace.make({
    taskId: task.id,
    ...(revision === undefined ? {} : { revision }),
    threadId: task.threadId,
    status,
    provider: "codex",
    targetDevice: device,
    createdAt: timestamp,
    updatedAt: timestamp,
    events: [],
    truncated: false,
  })

it("reconnects with snapshots and prints each change once across relay versions", async () => {
  const outage = Effect.fail(
    new RelayRequestError({ operation: "traceTask", status: 504, message: "timeout" }),
  )
  const responses = [
    Effect.succeed(trace("running", "first")),
    outage,
    Effect.succeed(trace("running")),
    Effect.succeed(trace("completed", "last")),
  ]
  const updates = [Effect.succeed(null), outage]
  const relay = client()
  const cursors: Array<string | undefined> = []
  relay.traceTask = (_, follow) =>
    Effect.suspend(() => {
      cursors.push(follow?.after)
      return responses.shift() ?? Effect.die("Polled again")
    })
  relay.waitForTraceChange = (_, after) =>
    Effect.suspend(() => {
      cursors.push(after)
      return updates.shift() ?? Effect.die("Polled again")
    })
  const seen: Array<TaskTrace> = []
  await Effect.runPromise(
    Effect.gen(function* () {
      const following = yield* followTaskTrace(relay, task.id, (value) => seen.push(value)).pipe(
        Effect.forkChild,
      )
      yield* TestClock.adjust("3 seconds")
      yield* Fiber.join(following)
    }).pipe(Effect.provide(TestClock.layer())),
  )
  expect(cursors).toEqual([undefined, "first", "first", undefined, undefined, undefined])
  expect(seen).toEqual([trace("running"), trace("completed")])
})

it("follows a trace through a relay restart but stops on a rejected credential", async () => {
  const followThrough = (failure: RelayRequestError) => {
    const responses = [
      Effect.succeed(trace("running")),
      Effect.fail(failure),
      Effect.succeed(trace("completed")),
    ]
    // Like the real client, each run of the returned effect is a new request.
    const traceTask = () => Effect.suspend(() => responses.shift() ?? Effect.die("Polled again"))
    const relay = { ...client(), traceTask }
    const statuses: Array<string> = []
    return Effect.runPromise(
      Effect.gen(function* () {
        const following = yield* followTaskTrace(relay, task.id, (value) =>
          statuses.push(value.status),
        ).pipe(Effect.forkChild)
        yield* TestClock.adjust("2 seconds")
        yield* Fiber.join(following)
        return statuses
      }).pipe(Effect.provide(TestClock.layer())),
    )
  }

  for (const status of [undefined, 502, 503, 504]) {
    await expect(
      followThrough(
        new RelayRequestError({
          operation: "traceTask",
          message: "fetch failed",
          ...(status === undefined ? {} : { status }),
        }),
      ),
    ).resolves.toEqual(["running", "completed"])
  }
  for (const status of [401, 403, 404]) {
    await expect(
      followThrough(new RelayRequestError({ operation: "traceTask", status, message: "Rejected" })),
    ).rejects.toMatchObject({ status })
  }
})

it("requires an explicit target or provider for keyed thread follow-ups", async () => {
  const relay = client([], [task])
  await expect(
    delegate(relay, {
      requestId: TaskRequestId.make(crypto.randomUUID()),
      threadId: task.threadId,
      prompt: "Follow up",
    }),
  ).rejects.toMatchObject({
    message: "With a request ID, select a target or provider explicitly for thread follow-ups",
  })
  expect(relay.createTask).not.toHaveBeenCalled()
  expect(relay.threadContext).not.toHaveBeenCalled()
})

it.each([
  { target: device.id, botId: undefined },
  { target: `@${device.id}`, botId: undefined },
  { target: `@${device.id}/research-id`, botId: "research-id" },
])("submits directly to $target without discovering device rosters", async ({ target, botId }) => {
  const relay = {
    ...client(),
    deviceTargets: vi.fn(() =>
      Effect.fail(new RelayRequestError({ operation: "devices", message: "Unavailable" })),
    ),
  }
  const result = await delegate(relay, {
    prompt: "Review the project",
    context: "Keep the public API unchanged",
    threadId: task.threadId,
    target,
  })
  expect(relay.deviceTargets).not.toHaveBeenCalled()
  expect(relay.createTask).toHaveBeenCalledExactlyOnceWith({
    prompt: "Review the project",
    context: "Keep the public API unchanged",
    threadId: task.threadId,
    targetDeviceId: device.id,
    ...(botId === undefined ? {} : { botId, provider: "grok-bot" }),
  })
  expect(result).toMatchObject({
    targetDeviceId: device.id,
    provider: botId === undefined ? "codex" : "grok-bot",
    status: "queued",
  })
})

it.each([404, 409])(
  "never redirects an exact bot ID to a different bot with that display name after HTTP %s",
  async (status) => {
    const relay = client()
    const createTask = vi.fn((input: CreateTaskInput) =>
      input.botId === "research-id"
        ? relay.createTask(input)
        : Effect.fail(
            new RelayRequestError({ operation: "createTask", status, message: "Bot unavailable" }),
          ),
    )
    await expect(
      delegate(
        { ...relay, createTask },
        {
          requestId: TaskRequestId.make(crypto.randomUUID()),
          prompt: "Find a project",
          target: `@${device.id}/research`,
        },
      ),
    ).rejects.toMatchObject({ status, message: "Bot unavailable" })
    expect(createTask).toHaveBeenCalledTimes(1)
  },
)

it.each([
  { status: 404, message: `Unknown target device ${device.id}` },
  { status: 409, message: "This worker does not advertise the requested provider" },
])("preserves the relay's HTTP $status direct device error", async ({ status, message }) => {
  const relay = client()
  const createTask = vi.fn(() =>
    Effect.fail(new RelayRequestError({ operation: "createTask", status, message })),
  )
  await expect(
    delegate(
      { ...relay, createTask },
      {
        prompt: "Review",
        target: `@${device.id}`,
        provider: "claude-code",
      },
    ),
  ).rejects.toMatchObject({ operation: "createTask", status, message })
  expect(relay.deviceTargets).not.toHaveBeenCalled()
  expect(createTask).toHaveBeenCalledTimes(1)
})

it.each([undefined, device.id])("skips discovery for target %s", async (target) => {
  const paths: Array<string> = []
  const server = createServer(async (request, response) => {
    paths.push(`${request.method} ${request.url}`)
    response.setHeader("content-type", "application/json")
    if (request.method !== "POST" || request.url !== "/api/tasks") {
      response.writeHead(404).end(JSON.stringify({ error: "Route not found" }))
      return
    }
    const chunks: Array<Buffer> = []
    for await (const chunk of request) chunks.push(chunk)
    const input = JSON.parse(Buffer.concat(chunks).toString()) as unknown
    expect(input).toEqual({
      requestId: expect.any(String),
      prompt: "Review",
      ...(target === undefined ? {} : { targetDeviceId: target }),
      provider: "opencode",
    })
    response.end(
      JSON.stringify({ ...task, provider: "opencode", botId: undefined, status: "queued" }),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  try {
    const address = server.address()
    if (address === null || typeof address === "string") throw new Error("Missing test port")
    const relay = RelayClient.make({ baseUrl: `http://127.0.0.1:${address.port}`, token: "test" })
    const result = await delegate(relay, {
      prompt: "Review",
      ...(target === undefined ? {} : { target: `@${target}` }),
      provider: "opencode",
    })
    expect(result).toMatchObject({
      targetDeviceId: device.id,
      provider: "opencode",
      status: "queued",
    })
    expect(paths).toEqual(["POST /api/tasks"])
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

it("clears only terminal results and preserves them for every acknowledgement outcome", async () => {
  const question = Schema.decodeUnknownSync(TaskClarification)({
    id: task.id,
    question: "Which version?",
    at: timestamp,
  })
  for (const status of TaskStatus.literals) {
    const current = Task.make({
      ...task,
      status,
      ...(status === "needs_input" ? { clarifications: [question] } : {}),
    })
    for (const response of [200, 404, 503]) {
      const relay = {
        ...client(),
        markCompletionSeen: vi.fn(() =>
          response === 200
            ? Effect.void
            : Effect.fail(
                new RelayRequestError({
                  operation: "ack",
                  message: "Ack unavailable",
                  status: response,
                }),
              ),
        ),
      }
      const result = await acknowledgedTaskResult(relay, current)
      const terminal = ["completed", "failed", "cancelled"].includes(status)
      expect(relay.markCompletionSeen).toHaveBeenCalledTimes(terminal ? 1 : 0)
      expect(result).toEqual({
        ...taskResult(current),
        ...(terminal && response === 503
          ? { inbox_warning: expect.stringContaining("Ack unavailable") }
          : {}),
      })
    }
  }
})

it("clears every inbox page but keeps open questions and results that arrive meanwhile", async () => {
  const entry = (index: number, status: "completed" | "needs_input" = "completed") =>
    Schema.decodeUnknownSync(TaskInboxItem)({
      threadId: task.threadId,
      targetDeviceId: device.id,
      provider: "codex",
      promptPreview: "Check the build",
      id: `${String(index).padStart(8, "0")}-2222-4222-8222-222222222222`,
      status,
      ...(status === "completed"
        ? { completedAt: timestamp }
        : { inputRequest: { id: task.id, question: "Which version?", at: timestamp } }),
    })
  const unread = [entry(1), entry(2, "needs_input"), entry(3)]
  const late = entry(4)
  const relay = {
    ...client(),
    inbox: (after?: string) =>
      Effect.sync(() => {
        const start = after === undefined ? 0 : unread.findIndex(({ id }) => after.endsWith(id)) + 1
        const items = unread.slice(start, start + 1)
        const hasMore = start + 1 < unread.length
        return {
          items,
          hasMore,
          ...(hasMore && items[0]
            ? { nextCursor: TaskCursor.make(`${timestamp}_${items[0].id}`) }
            : {}),
        }
      }),
    markCompletionSeen: (id: TaskId) =>
      Effect.sync(() => {
        if (!unread.includes(late)) unread.push(late)
        unread.splice(
          unread.findIndex((item) => item.id === id),
          1,
        )
      }),
  }
  expect(await Effect.runPromise(clearInbox(relay))).toEqual({ cleared: 2, open_questions: 1 })
  expect(unread).toEqual([entry(2, "needs_input"), late])
})

it("returns a result outside the caller's inbox without sending a receipt", async () => {
  const markCompletionSeen = vi.fn(() => Effect.void)
  const result = await acknowledgedTaskResult(
    { ...client(), markCompletionSeen },
    { ...task, inboxPending: false },
  )
  expect(result).toEqual(taskResult(task))
  expect(markCompletionSeen).not.toHaveBeenCalled()
})

it("returns the finished result and stops waiting for a stalled inbox update", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  try {
    const stopped = vi.fn<() => void>()
    const relay = {
      ...client(),
      markCompletionSeen: () => Effect.never.pipe(Effect.ensuring(Effect.sync(stopped))),
    }
    const finished = acknowledgedTaskResult(relay, { ...task, result: "Ready" })
    await vi.advanceTimersByTimeAsync(2_000)
    expect(stopped).toHaveBeenCalledOnce()
    const result = await finished
    expect(result).toMatchObject({
      status: "completed",
      result: "Ready",
      inbox_warning: expect.stringContaining("cohall inbox"),
    })
    expect(result.inbox_warning).toContain("completion_inbox")
  } finally {
    vi.useRealTimers()
  }
})

it("does not acknowledge a result after its requester cancelled", async () => {
  const controller = new AbortController()
  controller.abort(new Error("Requester cancelled"))
  const relay = {
    ...client(),
    markCompletionSeen: vi.fn(() =>
      Effect.fail(
        new RelayRequestError({ operation: "ack", message: "Unexpected acknowledgement" }),
      ),
    ),
  }
  await expect(acknowledgedTaskResult(relay, task, controller.signal)).rejects.toBe(
    controller.signal.reason,
  )
  expect(relay.markCompletionSeen).not.toHaveBeenCalled()
})

it("rejects requester cancellation during inbox acknowledgement instead of returning a warning", async () => {
  const controller = new AbortController()
  const started = Promise.withResolvers<void>()
  const relay = {
    ...client(),
    markCompletionSeen: vi.fn(() =>
      Effect.gen(function* () {
        started.resolve()
        return yield* Effect.never
      }),
    ),
  }
  const result = acknowledgedTaskResult(relay, task, controller.signal)
  await started.promise
  controller.abort(new Error("Requester cancelled"))
  await expect(result).rejects.toBe(controller.signal.reason)
})

describe("bot delegation", () => {
  it("discovers every bot with a stable target and host availability", () => {
    expect(listBots([Device.make({ ...device, status: "offline" })])).toEqual([
      {
        id: "research-id",
        name: "Research",
        description: "Find new projects",
        device_id: device.id,
        device_name: "cloud",
        status: "offline",
        target: `@${device.id}/research-id`,
      },
      {
        id: "writer-id",
        name: "Writer",
        device_id: device.id,
        device_name: "cloud",
        status: "offline",
        target: `@${device.id}/writer-id`,
      },
    ])
  })

  it("infers the bot provider by name, qualified name, or stable ID", async () => {
    const relay = client()
    for (const target of ["@research", "@cloud/Research", `@${device.id}/research-id`]) {
      const result = await delegate(relay, {
        prompt: "Find a project",
        target,
      })
      expect(relay.createTask).toHaveBeenLastCalledWith({
        prompt: "Find a project",
        targetDeviceId: device.id,
        provider: "grok-bot",
        botId: "research-id",
      })
      expect(taskResult(result).bot_id).toBe("research-id")
    }
  })

  it.each(["@Research", "@grokbot/Research"])(
    "explains an unavailable gateway for unresolved target %s",
    async (target) => {
      for (const unavailable of [true, false]) {
        const host = Device.make({
          ...device,
          name: "grokbot",
          bots: [],
          botsUnavailable: unavailable,
        })
        const failure = await Effect.runPromise(
          createDelegation(client([host]), configuration, { prompt: "Hello", target }).pipe(
            Effect.flip,
          ),
        )
        expect(failure.message).toContain(`No Cohall device or bot matches ${target}`)
        expect(failure.message.includes("Grok Bot gateway unavailable on grokbot")).toBe(
          unavailable,
        )
        expect(failure.message.includes("cohall doctor")).toBe(unavailable)
      }
    },
  )

  it("explains how to resolve a device name left behind by an earlier pairing", async () => {
    const earlier = Device.make({
      ...device,
      id: DeviceId.make("44444444-4444-4444-8444-444444444444"),
      status: "offline",
    })
    const failure = await delegate(client([device, earlier]), {
      prompt: "Hello",
      target: `@${device.name}`,
    }).catch((cause: unknown) => cause)
    expect(String(failure)).toContain("use a device ID from cohall devices")
    expect(String(failure)).toContain("cohall forget <device-id>")
  })

  it("rejects name collisions and accepts an unambiguous bot or device ID", async () => {
    const other = Device.make({
      ...device,
      id: DeviceId.make("44444444-4444-4444-8444-444444444444"),
      name: "Research",
      hostname: "other.local",
      bots: [{ id: BotId.make("second-research-id"), name: "Research" }],
    })
    const relay = client([device, other])
    await expect(
      delegate(relay, {
        prompt: "Hello",
        target: "@Research",
      }),
    ).rejects.toMatchObject({ message: expect.stringContaining("ambiguous") })
    expect(relay.createTask).not.toHaveBeenCalled()
    await delegate(relay, {
      prompt: "Hello",
      target: "@cloud/Research",
    })
    expect(relay.createTask).toHaveBeenLastCalledWith(
      expect.objectContaining({
        targetDeviceId: device.id,
        botId: "research-id",
      }),
    )
    await delegate(relay, {
      prompt: "Hello",
      target: `@${other.id}`,
    })
    expect(relay.createTask).toHaveBeenLastCalledWith({ prompt: "Hello", targetDeviceId: other.id })
  })

  it("selects bots and devices whose own names contain a slash", async () => {
    const studio = Device.make({
      ...device,
      id: DeviceId.make("44444444-4444-4444-8444-444444444444"),
      name: "Mac/Studio",
      hostname: "studio.local",
      bots: [{ id: BotId.make("design-id"), name: "UI/UX" }],
    })
    const relay = client([device, studio])
    for (const target of ["@UI/UX", "@studio.local/UI/UX", "@Mac/Studio/UI/UX"]) {
      await delegate(relay, { prompt: "Hello", target })
      expect(relay.createTask, target).toHaveBeenLastCalledWith({
        prompt: "Hello",
        targetDeviceId: studio.id,
        provider: "grok-bot",
        botId: "design-id",
      })
    }
    await delegate(relay, { prompt: "Hello", target: "@Mac/Studio" })
    expect(relay.createTask).toHaveBeenLastCalledWith({
      prompt: "Hello",
      targetDeviceId: studio.id,
    })
  })

  it("never guesses which slash separates a host from a bot", async () => {
    const studio = Device.make({
      ...device,
      id: DeviceId.make("44444444-4444-4444-8444-444444444444"),
      name: "Mac/Studio",
      hostname: "studio.local",
      bots: [{ id: BotId.make("design"), name: "UI/UX" }],
    })
    const mac = Device.make({
      ...device,
      name: "Mac",
      bots: [{ id: BotId.make("other"), name: "Studio/UI/UX" }],
    })
    const relay = client([mac, studio])
    await expect(
      delegate(relay, { prompt: "Hello", target: "@Mac/Studio/UI/UX" }),
    ).rejects.toMatchObject({
      message: expect.stringContaining("ambiguous"),
      devices: expect.arrayContaining([
        expect.stringContaining(`@${mac.id}/other`),
        expect.stringContaining(`@${studio.id}/design`),
      ]),
    })
    expect(relay.createTask).not.toHaveBeenCalled()
    const fullName = Device.make({ ...device, name: "Mac/Studio/UI/UX" })
    await expect(
      delegate(client([fullName, studio]), { prompt: "Hello", target: "@Mac/Studio/UI/UX" }),
    ).rejects.toMatchObject({
      message: expect.stringContaining("ambiguous"),
    })
  })

  it("rejects malformed direct bot targets before discovery or submission", async () => {
    const relay = client()
    for (const id of ["", "x".repeat(257)]) {
      await expect(
        delegate(relay, { prompt: "Hello", target: `@${device.id}/${id}` }),
      ).rejects.toMatchObject({
        _tag: "Cohall.DeviceSelectionError",
        message: expect.stringContaining("Invalid bot ID"),
      })
    }
    expect(relay.deviceTargets).not.toHaveBeenCalled()
    expect(relay.createTask).not.toHaveBeenCalled()
  })

  it("requires a specific bot and rejects an incompatible provider", async () => {
    const relay = client()
    for (const [selection, error] of [
      [{ target: "@Writer", provider: "codex" }, "requires provider grok-bot"],
      [{ target: "@cloud", provider: "grok-bot" }, "Select a bot"],
      [{ target: "@removed-bot" }, "No Cohall device or bot"],
    ] as const) {
      await expect(delegate(relay, { prompt: "Hello", ...selection })).rejects.toMatchObject({
        message: expect.stringContaining(error),
      })
    }
    expect(relay.createTask).not.toHaveBeenCalled()
  })

  it("keeps a listed stable target usable when another bot has that ID as its name", async () => {
    const relay = client([
      Device.make({
        ...device,
        bots: [
          { id: BotId.make("research-id"), name: "Renamed research" },
          { id: BotId.make("other-id"), name: "research-id" },
        ],
      }),
    ])
    await delegate(relay, {
      prompt: "Hello",
      target: `@${device.id}/research-id`,
    })
    expect(relay.createTask).toHaveBeenCalledWith(expect.objectContaining({ botId: "research-id" }))
  })

  it("continues the named bot in an explicit thread after nested delegation", async () => {
    const nested = Task.make({
      id: TaskId.make("55555555-5555-4555-8555-555555555555"),
      threadId: task.threadId,
      targetDeviceId: device.id,
      provider: "codex",
      parentTaskId: task.id,
      prompt: "Implement the project",
      status: "completed",
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    const relay = client([device], [task, nested])
    await delegate(relay, {
      prompt: "Tell me more",
      threadId: task.threadId,
    })
    expect(relay.createTask).toHaveBeenCalledWith({
      prompt: "Tell me more",
      threadId: task.threadId,
      targetDeviceId: device.id,
      provider: "grok-bot",
      botId: "research-id",
    })
  })

  it("keeps a follow-up addressed to its original bot ID when that ID becomes another bot's name", async () => {
    const renamed = Device.make({
      ...device,
      bots: [{ id: BotId.make("other-bot"), name: "research-id" }],
    })
    const relay = client([renamed], [task])
    await delegate(relay, { prompt: "Tell me more", threadId: task.threadId })
    expect(relay.createTask).toHaveBeenCalledExactlyOnceWith({
      prompt: "Tell me more",
      threadId: task.threadId,
      targetDeviceId: device.id,
      provider: "grok-bot",
      botId: task.botId,
    })
  })

  it("continues the latest bot when the root turn was trimmed from thread context", async () => {
    const relay = client()
    const { botId, ...codingTask } = task
    const oldRoot = Task.make({ ...codingTask, provider: "codex" })
    relay.threadContext.mockReturnValue(
      relay.threadContext().pipe(
        Effect.map((context) =>
          ThreadContext.make({
            ...context,
            tasks: [oldRoot],
            truncated: true,
            latestRootTask: {
              targetDeviceId: task.targetDeviceId,
              provider: task.provider,
              ...(botId === undefined ? {} : { botId }),
            },
          }),
        ),
      ),
    )
    await delegate(relay, { prompt: "Tell me more", threadId: task.threadId })
    expect(relay.createTask).toHaveBeenCalledExactlyOnceWith({
      prompt: "Tell me more",
      threadId: task.threadId,
      targetDeviceId: device.id,
      provider: "grok-bot",
      botId: task.botId,
    })
  })

  it("rejects untargeted follow-ups when retained history has no top-level root", async () => {
    const childOnly = Task.make({
      id: TaskId.make("55555555-5555-4555-8555-555555555555"),
      threadId: task.threadId,
      targetDeviceId: device.id,
      provider: "codex",
      parentTaskId: task.id,
      prompt: "Nested work",
      status: "completed",
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    const relay = client([device], [childOnly])
    await expect(
      delegate(relay, { prompt: "Follow up", threadId: task.threadId }),
    ).rejects.toMatchObject({
      message: expect.stringContaining("specify --target or --provider"),
    })
    expect(relay.createTask).not.toHaveBeenCalled()

    const explicit = client([device], [childOnly])
    await delegate(explicit, {
      prompt: "Follow up with provider",
      threadId: task.threadId,
      provider: "claude-code",
    })
    await delegate(explicit, {
      prompt: "Follow up with target",
      threadId: task.threadId,
      target: `@${device.id}`,
    })
    expect(explicit.threadContext).not.toHaveBeenCalled()
    expect(explicit.createTask).toHaveBeenCalledTimes(2)
  })

  it("inherits delegation context without routing a child task back to its bot", async () => {
    const relay = client([device], [task])
    await delegate(
      relay,
      { prompt: "Implement the project" },
      {
        ...configuration,
        mcpThreadId: task.threadId,
        mcpTaskId: task.id,
      },
    )
    expect(relay.threadContext).not.toHaveBeenCalled()
    expect(relay.createTask).toHaveBeenCalledWith({
      prompt: "Implement the project",
      threadId: task.threadId,
      parentTaskId: task.id,
    })
  })
})
