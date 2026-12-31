import { openTestRelay, testDevice } from "./test-fixtures.ts"
import {
  AnswerTaskInput,
  RequestTaskInput,
  makeDeviceId,
  type TaskId,
  Timestamp,
  taskDeadlineError,
} from "@cohall/protocol"
import { Effect, ManagedRuntime, Schema } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { Database } from "./database.ts"
import { RelayStore } from "./store.ts"

afterEach(() => vi.useRealTimers())

const worker = () =>
  testDevice({
    name: "deadline-worker",
    capabilities: [
      { id: "task-deadlines", label: "Deadlines" },
      { id: "task-clarification", label: "Clarification" },
    ],
    version: "test",
  })

it.each(["assigned", "running"] as const)(
  "waits for deadline cancellation acknowledgement after requeueing legacy %s work",
  async (status) => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime("2030-01-01T00:00:00Z")
    const database = new Database(":memory:")
    const runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
    try {
      const store = await runtime.runPromise(RelayStore.Service)
      const target = worker()
      await Effect.runPromise(store.upsertDevice(target))
      const task = await Effect.runPromise(
        store.createDelegation(
          { prompt: "Working", expiresAt: Timestamp.make("2030-01-01T00:00:01.000Z") },
          target.id,
          "owner",
        ),
      )
      const assigned = (await Effect.runPromise(store.assignTask(task.id))).work
      if (status === "running")
        await Effect.runPromise(store.acceptTask(task.id, target.id, assigned.runId))
      database.query("UPDATE tasks SET run_id = NULL WHERE id = ?").run(task.id)
      await Effect.runPromise(store.requeueTasksFor(target.id))
      vi.setSystemTime("2030-01-01T00:00:01.001Z")
      await Effect.runPromise(store.expireTasks())
      const cancelling = await Effect.runPromise(store.getTask(task.id))
      expect(cancelling).toMatchObject({ status: "cancelling", error: taskDeadlineError })
      expect(cancelling.runId).toBeUndefined()
      expect(cancelling.completedAt).toBeUndefined()
      expect((await Effect.runPromise(store.inboxFor("owner"))).items).toEqual([])
      expect(
        await Effect.runPromise(store.acknowledgeCancellation(task.id, target.id)),
      ).toMatchObject({
        status: "failed",
        error: taskDeadlineError,
      })
    } finally {
      await runtime.dispose()
      database.close()
    }
  },
)

it("preserves deadlines through clarification and restart, expires queued work, and waits for active cancellation", async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime("2030-01-01T00:00:00Z")
  const directory = await mkdtemp(join(tmpdir(), "cohall-deadlines-"))
  const database = join(directory, "relay.db")
  let runtime = ManagedRuntime.make(RelayStore.layer(database))
  try {
    const store = await runtime.runPromise(RelayStore.Service)
    const target = worker()
    await Effect.runPromise(store.upsertDevice(target))
    const expiresAt = Timestamp.make("2030-01-01T00:00:01.000Z")
    const resumed = await Effect.runPromise(
      store.createDelegation({ prompt: "Work", expiresAt }, target.id, "owner"),
    )
    const assigned = (await Effect.runPromise(store.assignTask(resumed.id))).work
    const runId = assigned.runId
    if (runId === undefined) throw new Error("Missing run")
    await Effect.runPromise(store.acceptTask(resumed.id, target.id, runId))
    const question = await Effect.runPromise(
      store.requestTaskInput(
        resumed.id,
        target.id,
        Schema.decodeUnknownSync(RequestTaskInput)({ runId, question: "Which branch?" }),
      ),
    )
    await Effect.runPromise(
      store.finishTask(resumed.id, target.id, "Asked", "session", undefined, runId),
    )
    const answered = await Effect.runPromise(
      store.answerTaskInput(
        resumed.id,
        "owner",
        Schema.decodeUnknownSync(AnswerTaskInput)({ requestId: question.id, answer: "main" }),
      ),
    )
    expect(answered.expiresAt).toBe(expiresAt)
    const resumedAssignment = (await Effect.runPromise(store.assignTask(resumed.id))).work
    expect(resumedAssignment.status).toBe("assigned")
    await Effect.runPromise(store.requeueTasksFor(target.id))
    const queued = await Effect.runPromise(
      store.createDelegation({ prompt: "Still queued", expiresAt }, target.id, "owner"),
    )
    const manual = await Effect.runPromise(
      store.createDelegation({ prompt: "Cancel manually", expiresAt }, target.id, "owner"),
    )
    const manualAssigned = (await Effect.runPromise(store.assignTask(manual.id))).work
    await Effect.runPromise(store.requestCancellation(manual.id))
    await runtime.dispose()
    runtime = ManagedRuntime.make(RelayStore.layer(database))
    const restored = await runtime.runPromise(RelayStore.Service)
    await Effect.runPromise(restored.recover())
    vi.setSystemTime("2030-01-01T00:00:01.001Z")
    await Effect.runPromise(restored.expireTasks())
    expect(await Effect.runPromise(restored.getTask(queued.id))).toMatchObject({
      status: "failed",
      error: taskDeadlineError,
      expiresAt,
    })
    const cancelling = await Effect.runPromise(restored.getTask(resumed.id))
    expect(cancelling).toMatchObject({ status: "cancelling", error: taskDeadlineError, expiresAt })
    await expect(
      Effect.runPromise(
        restored.answerTaskInput(
          resumed.id,
          "owner",
          Schema.decodeUnknownSync(AnswerTaskInput)({
            requestId: question.id,
            answer: "another branch",
          }),
        ),
      ),
    ).rejects.toMatchObject({ status: 409, message: taskDeadlineError })
    await expect(
      Effect.runPromise(
        restored.requestTaskInput(
          resumed.id,
          target.id,
          Schema.decodeUnknownSync(RequestTaskInput)({
            runId,
            question: "Another question?",
          }),
        ),
      ),
    ).rejects.toMatchObject({ status: 409, message: taskDeadlineError })
    expect(
      (
        await Effect.runPromise(
          restored.finishTask(
            resumed.id,
            target.id,
            "Late",
            undefined,
            undefined,
            cancelling.runId,
          ),
        )
      ).status,
    ).toBe("cancelling")
    expect(
      await Effect.runPromise(
        restored.acknowledgeCancellation(resumed.id, target.id, cancelling.runId),
      ),
    ).toMatchObject({ status: "failed", error: taskDeadlineError })
    expect(
      (
        await Effect.runPromise(
          restored.acknowledgeCancellation(manual.id, target.id, manualAssigned.runId),
        )
      ).status,
    ).toBe("cancelled")
    expect((await Effect.runPromise(restored.traceTask(resumed.id))).expiresAt).toBe(expiresAt)
    expect(
      (await Effect.runPromise(restored.inboxFor("owner"))).items.map((item) => item.status).sort(),
    ).toEqual(["cancelled", "failed", "failed"])
  } finally {
    await runtime.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})

it("settles a burst of deadlines in one sweep and sends stops only for dispatched work", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2030-01-01") })
  const { store } = openTestRelay()
  const run = Effect.runSync
  const queue = (deadline: string) => {
    const target = worker()
    run(store.upsertDevice(target))
    const expiresAt = Timestamp.make(deadline)
    const submit = () =>
      run(store.createDelegation({ prompt: "Build", expiresAt }, target.id, "owner")).id
    const active = submit()
    run(store.assignTask(active, { markDispatched: true }))
    return { active, waiting: Array.from({ length: 99 }, submit) }
  }
  const first = queue("2030-01-01T00:00:01.000Z")
  const second = queue("2030-01-01T00:00:02.000Z")
  vi.setSystemTime("2030-01-01T00:00:02Z")
  const stops: TaskId[] = []
  await Effect.runPromise(store.expireTasks((task) => stops.push(task.id)))
  expect(stops).toEqual([first.active, second.active])
  for (const id of [...first.waiting, ...second.waiting])
    expect(run(store.getTask(id))).toMatchObject({ status: "failed", error: taskDeadlineError })
})

it("refuses a queued task at its deadline before the next expiry sweep", () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2030-01-01T00:00:00Z") })
  const { store } = openTestRelay()
  const target = worker()
  Effect.runSync(store.upsertDevice(target))
  const expiresAt = Timestamp.make("2030-01-01T00:00:01Z")
  const task = Effect.runSync(
    store.createDelegation({ prompt: "Work", expiresAt }, target.id, "owner"),
  )

  vi.setSystemTime(expiresAt)
  expect(Effect.runSync(store.assignTask(task.id, { markDispatched: true }))).toMatchObject({
    claimed: false,
    work: { status: "failed", error: taskDeadlineError },
  })
})

it.each(["queued", "running"] as const)(
  "honors a %s task's elapsed deadline before manual cancellation",
  async (status) => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime("2030-01-01T00:00:00Z")
    const { store } = openTestRelay()
    const target = worker()
    await Effect.runPromise(store.upsertDevice(target))
    const task = await Effect.runPromise(
      store.createDelegation(
        {
          prompt: "Work",
          expiresAt: Timestamp.make("2030-01-01T00:00:01.000Z"),
        },
        target.id,
        "owner",
      ),
    )
    const assigned =
      status === "running" ? (await Effect.runPromise(store.assignTask(task.id))).work : task
    if (status === "running")
      await Effect.runPromise(store.acceptTask(task.id, target.id, assigned.runId))
    vi.setSystemTime("2030-01-01T00:00:01.001Z")
    const cancelled = await Effect.runPromise(store.requestCancellation(task.id))
    expect(cancelled).toMatchObject({
      status: status === "running" ? "cancelling" : "failed",
      error: taskDeadlineError,
    })
    expect(
      await Effect.runPromise(store.acknowledgeCancellation(task.id, target.id, assigned.runId)),
    ).toMatchObject({
      status: "failed",
      error: taskDeadlineError,
    })
  },
)

it("records a worker's own deadline stop as a deadline failure when its clock runs ahead", async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime("2030-01-01T00:00:00Z")
  const { store } = openTestRelay()
  const target = worker()
  await Effect.runPromise(store.upsertDevice(target))
  const task = await Effect.runPromise(
    store.createDelegation(
      { prompt: "Work", expiresAt: Timestamp.make("2030-01-01T00:00:03.000Z") },
      target.id,
      "owner",
    ),
  )
  const assigned = (await Effect.runPromise(store.assignTask(task.id))).work
  await Effect.runPromise(store.acceptTask(task.id, target.id, assigned.runId))
  // Nobody asked to cancel; the worker's deadline timer fired a second early by the relay's clock.
  vi.setSystemTime("2030-01-01T00:00:02.000Z")
  expect(
    await Effect.runPromise(store.acknowledgeCancellation(task.id, target.id, assigned.runId)),
  ).toMatchObject({ status: "failed", error: taskDeadlineError })
})

it("rejects past deadlines before creating work", async () => {
  const { store } = openTestRelay()
  await expect(
    Effect.runPromise(
      store.createDelegation(
        { prompt: "Old", expiresAt: Timestamp.make("2000-01-01T00:00:00Z") },
        makeDeviceId(),
        "owner",
      ),
    ),
  ).rejects.toMatchObject({ status: 400, message: "Task deadline must be in the future" })
})
