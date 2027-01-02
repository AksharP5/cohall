import { openTestRelay, testDevice } from "./test-fixtures.ts"
import {
  AnswerTaskInput,
  BotId,
  ClarificationId,
  Device,
  RequestTaskInput,
  TaskProgressInput,
  TaskRunId,
  makeDeviceId,
  maxTaskClarifications,
} from "@cohall/protocol"
import { Effect, ManagedRuntime, Schema } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { RelayStore } from "./store.ts"

const worker = () =>
  testDevice({
    name: "input-target",
    capabilities: [{ id: "task-clarification", label: "Clarification" }],
  })

it.each(["running", "queued", "assigned"] as const)(
  "settles an ended Bot turn at the clarification limit while %s",
  async (status) => {
    const { store } = openTestRelay()
    const botId = BotId.make("question-limit-bot")
    const target = Device.make({
      ...worker(),
      providers: ["grok-bot"],
      bots: [{ id: botId, name: "Research" }],
    })
    await Effect.runPromise(store.upsertDevice(target))
    const task = await Effect.runPromise(
      store.createDelegation({ prompt: "Research", botId }, target.id, "owner"),
    )
    for (let index = 0; index < maxTaskClarifications; index += 1) {
      const assigned = (await Effect.runPromise(store.assignTask(task.id))).work
      if (assigned.runId === undefined) throw new Error("Missing Bot turn")
      await Effect.runPromise(store.acceptTask(task.id, target.id, assigned.runId))
      const input = Schema.decodeUnknownSync(RequestTaskInput)({
        runId: assigned.runId,
        question: `Question ${index + 1}?`,
      })
      // The final allowed question can already be recorded when its terminal reply arrives.
      if (index === maxTaskClarifications - 1) {
        await Effect.runPromise(store.requestTaskInput(task.id, target.id, input))
      }
      const paused = await Effect.runPromise(store.pauseTaskForInput(task.id, target.id, input))
      expect(paused.status).toBe("needs_input")
      const question = paused.clarifications?.at(-1)
      if (question === undefined) throw new Error("Missing question")
      await Effect.runPromise(
        store.answerTaskInput(
          task.id,
          "owner",
          Schema.decodeUnknownSync(AnswerTaskInput)({ requestId: question.id, answer: "Yes" }),
        ),
      )
    }
    const assigned = (await Effect.runPromise(store.assignTask(task.id))).work
    if (assigned.runId === undefined) throw new Error("Missing Bot turn")
    await Effect.runPromise(store.acceptTask(task.id, target.id, assigned.runId))
    const input = Schema.decodeUnknownSync(RequestTaskInput)({
      runId: assigned.runId,
      question: "One more question?",
    })
    const error = `A task supports at most ${maxTaskClarifications} clarifications`
    await expect(
      Effect.runPromise(store.requestTaskInput(task.id, target.id, input)),
    ).rejects.toMatchObject({ status: 409, message: error })
    if (status !== "running") await Effect.runPromise(store.requeueTasksFor(target.id))
    if (status === "assigned") await Effect.runPromise(store.assignTask(task.id))
    await expect(
      Effect.runPromise(store.pauseTaskForInput(task.id, makeDeviceId(), input)),
    ).rejects.toMatchObject({ message: `Task ${task.id} belongs to another device` })
    expect(
      (
        await Effect.runPromise(
          store.pauseTaskForInput(task.id, target.id, {
            ...input,
            runId: TaskRunId.make(crypto.randomUUID()),
          }),
        )
      ).status,
    ).toBe(status)
    const followup = await Effect.runPromise(
      store.createDelegation({ prompt: "Next task", botId }, target.id, "owner"),
    )
    if (status !== "queued") {
      expect((await Effect.runPromise(store.assignTask(followup.id))).work.status).toBe("queued")
    }
    const failed = await Effect.runPromise(store.pauseTaskForInput(task.id, target.id, input))
    expect(failed).toMatchObject({ status: "failed", error })
    expect(failed.clarifications).toHaveLength(maxTaskClarifications)
    expect(await Effect.runPromise(store.pauseTaskForInput(task.id, target.id, input))).toEqual(
      failed,
    )
    expect((await Effect.runPromise(store.inboxFor("owner"))).items).toContainEqual(
      expect.objectContaining({
        id: task.id,
        status: "failed",
        errorPreview: error,
      }),
    )
    expect((await Effect.runPromise(store.assignTask(followup.id))).work.status).toBe("assigned")
  },
)

it.each(["queued", "assigned"] as const)(
  "saves an offline Bot question while its replayed turn is %s",
  async (status) => {
    const { store } = openTestRelay()
    const botId = BotId.make("offline-bot")
    const target = Device.make({
      ...worker(),
      providers: ["grok-bot"],
      bots: [{ id: botId, name: "Offline" }],
    })
    await Effect.runPromise(store.upsertDevice(target))
    const task = await Effect.runPromise(
      store.createDelegation({ prompt: "Research", botId }, target.id, "owner"),
    )
    const assigned = (await Effect.runPromise(store.assignTask(task.id))).work
    if (assigned.runId === undefined) throw new Error("Missing Bot turn")
    const running = await Effect.runPromise(store.acceptTask(task.id, target.id, assigned.runId))
    await Effect.runPromise(store.requeueTasksFor(target.id))
    if (status === "assigned") await Effect.runPromise(store.assignTask(task.id))
    const input = Schema.decodeUnknownSync(RequestTaskInput)({
      runId: assigned.runId,
      question: "Which branch?",
    })
    await expect(
      Effect.runPromise(store.requestTaskInput(task.id, target.id, input)),
    ).rejects.toMatchObject({ status: 503 })
    await expect(
      Effect.runPromise(store.pauseTaskForInput(task.id, makeDeviceId(), input)),
    ).rejects.toMatchObject({ message: `Task ${task.id} belongs to another device` })
    const stale = { ...input, runId: TaskRunId.make(crypto.randomUUID()) }
    expect(
      (await Effect.runPromise(store.pauseTaskForInput(task.id, target.id, stale))).status,
    ).toBe(status)
    const paused = await Effect.runPromise(store.pauseTaskForInput(task.id, target.id, input))
    expect(paused).toMatchObject({
      status: "needs_input",
      startedAt: running.startedAt,
      clarifications: [{ question: input.question }],
    })
    expect((await Effect.runPromise(store.getTask(task.id))).result).toBeUndefined()
    expect(await Effect.runPromise(store.pauseTaskForInput(task.id, target.id, input))).toEqual(
      paused,
    )
    const question = paused.clarifications?.[0]
    if (question === undefined) throw new Error("Missing question")
    expect((await Effect.runPromise(store.inboxFor("owner"))).items[0]?.inputRequest).toEqual(
      question,
    )
    const answered = await Effect.runPromise(
      store.answerTaskInput(
        task.id,
        "owner",
        Schema.decodeUnknownSync(AnswerTaskInput)({ requestId: question.id, answer: "main" }),
      ),
    )
    expect(answered.runId).not.toBe(input.runId)
    if (answered.runId === undefined) throw new Error("Missing resumed turn")
    await Effect.runPromise(store.pauseTaskForInput(task.id, target.id, input))
    expect(await Effect.runPromise(store.getTask(task.id))).toEqual(answered)
    const cancelled = await Effect.runPromise(store.requestCancellation(task.id))
    await Effect.runPromise(
      store.pauseTaskForInput(task.id, target.id, { ...input, runId: answered.runId }),
    )
    expect(await Effect.runPromise(store.getTask(task.id))).toEqual(cancelled)
  },
)

it.each(["failed", "cancelled"] as const)(
  "preserves a recorded question after a provider failure but honors %s termination",
  async (ending) => {
    const { store } = openTestRelay()
    const target = worker()
    await Effect.runPromise(store.upsertDevice(target))
    const task = await Effect.runPromise(
      store.createDelegation({ prompt: "Build" }, target.id, "owner"),
    )
    const assigned = (await Effect.runPromise(store.assignTask(task.id))).work
    const runId = assigned.runId
    if (runId === undefined) throw new Error("Missing turn")
    await Effect.runPromise(store.acceptTask(task.id, target.id, runId))
    const question = await Effect.runPromise(
      store.requestTaskInput(
        task.id,
        target.id,
        Schema.decodeUnknownSync(RequestTaskInput)({ runId, question: "Which branch?" }),
      ),
    )
    if (ending === "cancelled") await Effect.runPromise(store.requestCancellation(task.id))
    const settled = await Effect.runPromise(
      ending === "failed"
        ? store.failTask(task.id, target.id, "Provider crashed after requesting input", runId)
        : store.acknowledgeCancellation(task.id, target.id, runId),
    )
    expect(settled.status).toBe(ending === "failed" ? "needs_input" : "cancelled")
    const answer = Schema.decodeUnknownSync(AnswerTaskInput)({
      requestId: question.id,
      answer: "main",
    })
    if (ending === "failed") {
      expect((await Effect.runPromise(store.inboxFor("owner"))).items[0]?.inputRequest).toEqual(
        question,
      )
      expect(
        (await Effect.runPromise(store.answerTaskInput(task.id, "owner", answer))).status,
      ).toBe("queued")
    } else {
      await expect(
        Effect.runPromise(store.answerTaskInput(task.id, "owner", answer)),
      ).rejects.toMatchObject({ status: 409 })
    }
  },
)

it("cancels a resumed Bot turn that has not been dispatched", async () => {
  const { store } = openTestRelay()
  const botId = BotId.make("research-bot")
  const target = Device.make({
    ...worker(),
    providers: ["grok-bot"],
    bots: [{ id: botId, name: "Research" }],
  })
  await Effect.runPromise(store.upsertDevice(target))
  const task = await Effect.runPromise(
    store.createDelegation({ prompt: "Research", botId }, target.id, "owner"),
  )
  const assigned = (await Effect.runPromise(store.assignTask(task.id))).work
  const runId = assigned.runId
  if (runId === undefined) throw new Error("Missing turn")
  await Effect.runPromise(store.markTaskDispatched(task.id))
  await Effect.runPromise(store.acceptTask(task.id, target.id, runId))
  const question = await Effect.runPromise(
    store.requestTaskInput(
      task.id,
      target.id,
      Schema.decodeUnknownSync(RequestTaskInput)({ runId, question: "Which topic?" }),
    ),
  )
  await Effect.runPromise(store.finishTask(task.id, target.id, "", undefined, undefined, runId))
  const resumed = await Effect.runPromise(
    store.answerTaskInput(
      task.id,
      "owner",
      Schema.decodeUnknownSync(AnswerTaskInput)({
        requestId: question.id,
        answer: "Release tooling",
      }),
    ),
  )
  expect(resumed.startedAt).toBeUndefined()
  expect((await Effect.runPromise(store.requestCancellation(task.id))).status).toBe("cancelled")
})

it.each([
  ["disconnect", "queued"],
  ["disconnect", "assigned"],
  ["restart", "queued"],
  ["restart", "assigned"],
] as const)(
  "waits for the interrupted turn's terminal reply after %s while %s, then saves its session",
  async (interruption, status) => {
    const directory = await mkdtemp(join(tmpdir(), "cohall-input-session-"))
    const database = join(directory, "relay.db")
    let runtime = ManagedRuntime.make(RelayStore.layer(database))
    try {
      const store = await runtime.runPromise(RelayStore.Service)
      const target = worker()
      await Effect.runPromise(store.upsertDevice(target))
      const task = await Effect.runPromise(
        store.createDelegation({ prompt: "Build" }, target.id, "owner"),
      )
      const assigned = (await Effect.runPromise(store.assignTask(task.id))).work
      const runId = assigned.runId
      if (runId === undefined) throw new Error("Missing turn")
      await Effect.runPromise(store.acceptTask(task.id, target.id, runId))
      const question = await Effect.runPromise(
        store.requestTaskInput(
          task.id,
          target.id,
          Schema.decodeUnknownSync(RequestTaskInput)({ runId, question: "Which branch?" }),
        ),
      )
      await Effect.runPromise(
        interruption === "disconnect" ? store.requeueTasksFor(target.id) : store.recover(),
      )
      const interrupted = await Effect.runPromise(store.getTask(task.id))
      expect(interrupted).toMatchObject({ status: "queued", runId, clarifications: [question] })
      if (status === "assigned") {
        expect((await Effect.runPromise(store.assignTask(task.id))).work).toMatchObject({
          status,
          runId,
        })
      }
      await expect(
        Effect.runPromise(
          store.answerTaskInput(
            task.id,
            "owner",
            Schema.decodeUnknownSync(AnswerTaskInput)({ requestId: question.id, answer: "main" }),
          ),
        ),
      ).rejects.toMatchObject({ status: 409 })
      const stale = await Effect.runPromise(
        store.finishTask(
          task.id,
          target.id,
          "Old",
          "stale-session",
          undefined,
          TaskRunId.make(crypto.randomUUID()),
        ),
      )
      expect(stale.providerSessionId).toBeUndefined()
      const paused = await Effect.runPromise(
        store.finishTask(task.id, target.id, "Asked", "late-session", undefined, runId),
      )
      expect(paused).toMatchObject({ status: "needs_input", providerSessionId: "late-session" })
      expect((await Effect.runPromise(store.getTask(task.id))).result).toBeUndefined()
      await runtime.dispose()
      runtime = ManagedRuntime.make(RelayStore.layer(database))
      const restored = await runtime.runPromise(RelayStore.Service)
      await Effect.runPromise(restored.recover())
      const answered = await Effect.runPromise(
        restored.answerTaskInput(
          task.id,
          "owner",
          Schema.decodeUnknownSync(AnswerTaskInput)({
            requestId: question.id,
            answer: "main",
          }),
        ),
      )
      expect(answered.providerSessionId).toBe("late-session")
      expect((await Effect.runPromise(restored.assignTask(task.id))).work.providerSessionId).toBe(
        "late-session",
      )
    } finally {
      await runtime.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  },
)

it("pauses, frees the worker, and resumes only the current question for its requester", async () => {
  const { store } = openTestRelay()
  const target = worker()
  await Effect.runPromise(store.upsertDevice(target))
  const pair = async (label: string) => {
    const invite = await Effect.runPromise(store.createPairing({ label, roles: ["client"] }))
    const joined = await Effect.runPromise(store.exchangePairing(invite.token))
    const session = joined.credentials[0]?.session
    if (session === undefined) throw new Error("Missing test session")
    return session
  }
  const sender = await pair("Sender")
  const other = await pair("Other sender")
  const task = await Effect.runPromise(
    store.createDelegation(
      { prompt: "Ship the change", context: "Keep the API stable" },
      target.id,
      sender,
    ),
  )
  const assigned = (await Effect.runPromise(store.assignTask(task.id))).work
  const runId = assigned.runId
  if (runId === undefined) throw new Error("Missing worker turn")
  await Effect.runPromise(store.acceptTask(task.id, target.id, runId))
  const input = Schema.decodeUnknownSync(RequestTaskInput)({ runId, question: "Which branch?" })
  await expect(
    Effect.runPromise(store.requestTaskInput(task.id, makeDeviceId(), input)),
  ).rejects.toMatchObject({ status: 403 })
  const question = await Effect.runPromise(store.requestTaskInput(task.id, target.id, input))
  expect(await Effect.runPromise(store.requestTaskInput(task.id, target.id, input))).toEqual(
    question,
  )
  const answer = Schema.decodeUnknownSync(AnswerTaskInput)({
    requestId: question.id,
    answer: "Use main",
  })
  await expect(
    Effect.runPromise(store.answerTaskInput(task.id, sender, answer)),
  ).rejects.toMatchObject({ status: 409 })
  const paused = await Effect.runPromise(
    store.finishTask(task.id, target.id, "Asked a question", "provider-session", undefined, runId),
  )
  expect(paused).toMatchObject({
    id: task.id,
    status: "needs_input",
    providerSessionId: "provider-session",
    clarifications: [question],
  })
  expect((await Effect.runPromise(store.getTask(task.id))).result).toBeUndefined()
  expect(await Effect.runPromise(store.inboxFor(sender))).toMatchObject({
    items: [{ id: task.id, status: "needs_input", inputRequest: question }],
  })
  await expect(
    Effect.runPromise(store.acknowledgeCompletion(task.id, sender)),
  ).rejects.toMatchObject({
    status: 409,
    message: `Task ${task.id} is waiting for an answer; answer or cancel it instead of acknowledging it`,
  })
  const another = await Effect.runPromise(
    store.createDelegation({ prompt: "Other work" }, target.id, other),
  )
  expect((await Effect.runPromise(store.assignTask(another.id))).work.status).toBe("assigned")
  await Effect.runPromise(store.finishTask(another.id, target.id, "Done"))
  await expect(
    Effect.runPromise(store.answerTaskInput(task.id, other, answer)),
  ).rejects.toMatchObject({ status: 403 })
  await expect(
    Effect.runPromise(
      store.answerTaskInput(task.id, sender, {
        ...answer,
        requestId: ClarificationId.make(crypto.randomUUID()),
      }),
    ),
  ).rejects.toMatchObject({ status: 409 })
  const resumed = await Effect.runPromise(store.answerTaskInput(task.id, sender, answer))
  expect(resumed).toMatchObject({
    id: task.id,
    threadId: task.threadId,
    prompt: "Ship the change",
    context: "Keep the API stable",
    status: "queued",
    providerSessionId: "provider-session",
    clarifications: [{ ...question, answer: { text: "Use main" } }],
  })
  expect(resumed.runId).not.toBe(runId)
  expect(await Effect.runPromise(store.answerTaskInput(task.id, sender, answer))).toEqual(resumed)
  const changedAnswer = Schema.decodeUnknownSync(AnswerTaskInput)({
    ...answer,
    answer: "Use the release branch",
  })
  await expect(
    Effect.runPromise(store.answerTaskInput(task.id, sender, changedAnswer)),
  ).rejects.toMatchObject({ status: 409 })
  expect((await Effect.runPromise(store.inboxFor(sender))).items).toEqual([])
  expect(
    (
      await Effect.runPromise(
        store.finishTask(task.id, target.id, "Old result", undefined, undefined, runId),
      )
    ).status,
  ).toBe("queued")
  expect(
    (await Effect.runPromise(store.finishTask(task.id, target.id, "Unidentified old result")))
      .status,
  ).toBe("queued")
  const next = (await Effect.runPromise(store.assignTask(task.id))).work
  await Effect.runPromise(store.acceptTask(task.id, target.id, next.runId))
  await Effect.runPromise(
    store.finishTask(task.id, target.id, "Shipped", "provider-session", undefined, next.runId),
  )
  const finished = await Effect.runPromise(store.getTask(task.id))
  expect(finished).toMatchObject({ status: "completed", result: "Shipped" })
  expect((await Effect.runPromise(store.inboxFor(sender))).items[0]?.status).toBe("completed")
  expect(
    (await Effect.runPromise(store.traceTask(task.id))).events.map((event) => event.kind),
  ).toContain("input_answered")
})

it("preserves an interrupted questioning turn across disconnect and restart until cancellation acknowledgement", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-input-"))
  const database = join(directory, "relay.db")
  const original = ManagedRuntime.make(RelayStore.layer(database))
  let restored: typeof original | undefined
  try {
    const store = await original.runPromise(RelayStore.Service)
    const target = worker()
    await Effect.runPromise(store.upsertDevice(target))
    const task = await Effect.runPromise(
      store.createDelegation({ prompt: "Build" }, target.id, "owner"),
    )
    const assigned = (await Effect.runPromise(store.assignTask(task.id))).work
    if (assigned.runId === undefined) throw new Error("Missing turn")
    await Effect.runPromise(store.acceptTask(task.id, target.id, assigned.runId))
    const question = await Effect.runPromise(
      store.requestTaskInput(
        task.id,
        target.id,
        Schema.decodeUnknownSync(RequestTaskInput)({
          runId: assigned.runId,
          question: "Which environment?",
        }),
      ),
    )
    await Effect.runPromise(store.requeueTasksFor(target.id))
    expect((await Effect.runPromise(store.getTask(task.id))).status).toBe("queued")
    await original.dispose()
    restored = ManagedRuntime.make(RelayStore.layer(database))
    const recovered = await restored.runPromise(RelayStore.Service)
    await Effect.runPromise(recovered.recover())
    expect(await Effect.runPromise(recovered.getTask(task.id))).toMatchObject({
      status: "queued",
      runId: assigned.runId,
      clarifications: [question],
    })
    expect(await Effect.runPromise(recovered.pendingTasksFor(target.id))).toMatchObject([
      { id: task.id },
    ])
    expect((await Effect.runPromise(recovered.usage())).byStatus.queued).toBe(1)
    await expect(
      Effect.runPromise(
        recovered.answerTaskInput(
          task.id,
          "owner",
          Schema.decodeUnknownSync(AnswerTaskInput)({
            requestId: question.id,
            answer: "Production",
          }),
        ),
      ),
    ).rejects.toMatchObject({ status: 409 })
    expect((await Effect.runPromise(recovered.assignTask(task.id))).work).toMatchObject({
      status: "assigned",
      runId: assigned.runId,
    })
    expect((await Effect.runPromise(recovered.requestCancellation(task.id))).status).toBe(
      "cancelling",
    )
    await Effect.runPromise(recovered.requeueTasksFor(target.id))
    expect(
      (await Effect.runPromise(recovered.pendingCancellationsFor(target.id)))[0],
    ).toMatchObject({
      id: task.id,
      runId: assigned.runId,
    })
    expect(
      (
        await Effect.runPromise(
          recovered.finishTask(
            task.id,
            target.id,
            "Late result",
            "late-session",
            undefined,
            assigned.runId,
          ),
        )
      ).status,
    ).toBe("cancelling")
    expect(
      (
        await Effect.runPromise(
          recovered.failTask(task.id, target.id, "Late failure", assigned.runId),
        )
      ).status,
    ).toBe("cancelling")
    await expect(
      Effect.runPromise(
        recovered.answerTaskInput(
          task.id,
          "owner",
          Schema.decodeUnknownSync(AnswerTaskInput)({
            requestId: question.id,
            answer: "Production",
          }),
        ),
      ),
    ).rejects.toMatchObject({ status: 409 })
    expect(
      (
        await Effect.runPromise(
          recovered.acknowledgeCancellation(task.id, target.id, assigned.runId),
        )
      ).status,
    ).toBe("cancelled")
  } finally {
    await original.dispose()
    await restored?.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})

it("asks a worker to retry an update until it reconnects, unless its run was replaced", async () => {
  const { store } = openTestRelay()
  const target = worker()
  await Effect.runPromise(store.upsertDevice(target))
  const task = await Effect.runPromise(
    store.createDelegation({ prompt: "Ship the change" }, target.id, "owner"),
  )
  const update = async (runId: TaskRunId) => {
    const question = Schema.decodeUnknownSync(RequestTaskInput)({ runId, question: "Which one?" })
    const { note } = Schema.decodeUnknownSync(TaskProgressInput)({ note: "Halfway" })
    const [progress, asked] = await Promise.all([
      Effect.runPromise(Effect.flip(store.reportTaskProgress(task.id, target.id, note))),
      Effect.runPromise(Effect.flip(store.requestTaskInput(task.id, target.id, question))),
    ])
    return [progress, asked]
  }
  const { runId } = (await Effect.runPromise(store.assignTask(task.id))).work
  if (runId === undefined) throw new Error("Missing worker turn")
  expect(await update(runId)).toMatchObject([{ status: 409 }, { status: 409 }])

  await Effect.runPromise(store.acceptTask(task.id, target.id, runId))
  await Effect.runPromise(store.requeueTasksFor(target.id))
  expect(await update(runId)).toMatchObject([{ status: 503 }, { status: 503 }])
  const staleRunId = TaskRunId.make(crypto.randomUUID())
  const { note } = Schema.decodeUnknownSync(TaskProgressInput)({ note: "Halfway" })
  await expect(
    Effect.runPromise(Effect.flip(store.reportTaskProgress(task.id, target.id, note, staleRunId))),
  ).resolves.toMatchObject({ status: 409 })
  expect((await update(staleRunId))[1]).toMatchObject({ status: 409 })

  const resumed = (await Effect.runPromise(store.assignTask(task.id, { markDispatched: true })))
    .work
  if (resumed.runId === undefined) throw new Error("Missing replayed worker turn")
  await Effect.runPromise(store.acceptTask(task.id, target.id, resumed.runId))
  const asked = await Effect.runPromise(
    store.requestTaskInput(
      task.id,
      target.id,
      Schema.decodeUnknownSync(RequestTaskInput)({ runId: resumed.runId, question: "Which one?" }),
    ),
  )
  await Effect.runPromise(
    store.finishTask(task.id, target.id, "Asked", "session-1", undefined, resumed.runId),
  )
  const queuedTurn = await Effect.runPromise(
    store.answerTaskInput(
      task.id,
      "owner",
      Schema.decodeUnknownSync(AnswerTaskInput)({ requestId: asked.id, answer: "First" }),
    ),
  )
  if (queuedTurn.runId === undefined) throw new Error("Missing resumed worker turn")
  expect(await update(queuedTurn.runId)).toMatchObject([{ status: 409 }, { status: 409 }])
  await expect(
    Effect.runPromise(
      Effect.flip(store.reportTaskProgress(task.id, target.id, note, resumed.runId)),
    ),
  ).resolves.toMatchObject({ status: 409 })
})
