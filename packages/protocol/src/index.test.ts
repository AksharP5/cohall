import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import {
  BotId,
  CreateTaskInput,
  CreateUpgradeOperationsInput,
  Device,
  DevicePage,
  DeviceId,
  SocketEvent,
  Task,
  TaskProgressInput,
  AnswerTaskInput,
  RequestTaskInput,
  TaskClarification,
  TaskInboxItem,
  TaskRunId,
  TaskDeadline,
  ClarificationId,
  maxClarificationBytes,
  maxTaskClarifications,
  maxProgressNoteBytes,
  assertDeviceOperationSupport,
  decodeCreateTaskInput,
  makeDeviceId,
  makeTaskId,
  makeThreadId,
  maxSocketPayloadBytes,
  maxAttachmentBytes,
  now,
  supportsDeviceOperations,
  taskSlot,
} from "./index.ts"

it("rejects device pages with invalid or nonadvancing cursors", () => {
  const makeDevice = (index: number) =>
    Device.make({
      id: DeviceId.make(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`),
      name: `device-${index}`,
      hostname: "localhost",
      platform: "linux",
      architecture: "x64",
      status: "online",
      providers: ["codex"],
      capabilities: [],
      workspaces: [],
      version: "0.9.0",
      lastSeenAt: now(),
    })
  const first = makeDevice(1)
  const second = makeDevice(2)
  expect(Schema.decodeUnknownSync(DevicePage)({ devices: [first], nextCursor: first.id })).toEqual({
    devices: [first],
    nextCursor: first.id,
  })
  for (const page of [
    { devices: [first], nextCursor: "invalid" },
    { devices: [first], nextCursor: second.id },
    { devices: [second, first], nextCursor: first.id },
    { devices: [], nextCursor: first.id },
  ])
    expect(() => Schema.decodeUnknownSync(DevicePage)(page)).toThrow()
})

it("accepts valid UTC deadlines and rejects impossible dates", () => {
  const decode = Schema.decodeUnknownSync(TaskDeadline)
  expect(decode("2030-01-01T00:00:00Z")).toBe("2030-01-01T00:00:00Z")
  expect(decode("2032-02-29T23:59:59.123Z")).toBe("2032-02-29T23:59:59.123Z")
  for (const value of [
    "2030-02-29T00:00:00Z",
    "2030-04-31T00:00:00Z",
    "2030-01-01T24:00:00Z",
    "2030-01-01T00:00:00+01:00",
    "tomorrow",
  ])
    expect(() => decode(value)).toThrow()
})

it("bounds clarification text and rejects incomplete paused tasks at the boundary", () => {
  const runId = TaskRunId.make(crypto.randomUUID())
  const requestId = ClarificationId.make(crypto.randomUUID())
  const question = "é".repeat(maxClarificationBytes / 2)
  expect(Schema.decodeUnknownSync(RequestTaskInput)({ runId, question }).question).toBe(question)
  for (const text of ["", " \n\t", `${question}é`]) {
    expect(() => Schema.decodeUnknownSync(RequestTaskInput)({ runId, question: text })).toThrow()
    expect(() => Schema.decodeUnknownSync(AnswerTaskInput)({ requestId, answer: text })).toThrow()
  }
  const inputRequest = Schema.decodeUnknownSync(TaskClarification)({
    id: requestId,
    question,
    at: now(),
  })
  const task = {
    id: makeTaskId(),
    runId,
    threadId: makeThreadId(),
    targetDeviceId: makeDeviceId(),
    provider: "codex",
    status: "needs_input",
    prompt: "Finish",
    createdAt: now(),
    updatedAt: now(),
  }
  expect(() => Schema.decodeUnknownSync(Task)(task)).toThrow("unanswered question")
  expect(Schema.decodeUnknownSync(Task)({ ...task, clarifications: [inputRequest] }).status).toBe(
    "needs_input",
  )
  expect(() =>
    Schema.decodeUnknownSync(Task)({
      ...task,
      clarifications: Array.from({ length: maxTaskClarifications + 1 }, () => inputRequest),
    }),
  ).toThrow()
  const inbox = { ...task, promptPreview: "Finish", inputRequest }
  expect(Schema.decodeUnknownSync(TaskInboxItem)(inbox).inputRequest).toEqual(inputRequest)
  expect(() => Schema.decodeUnknownSync(TaskInboxItem)({ ...inbox, completedAt: now() })).toThrow()
  expect(() => Schema.decodeUnknownSync(TaskInboxItem)({ ...inbox, status: "completed" })).toThrow()
})

it("bounds progress notes by UTF-8 bytes and rejects blank updates", () => {
  const decode = Schema.decodeUnknownSync(TaskProgressInput)
  expect(decode({ note: "😀".repeat(maxProgressNoteBytes / 4) }).note).toBe("😀".repeat(256))
  for (const note of ["", " \n\t", "x".repeat(maxProgressNoteBytes + 1), "😀".repeat(257)]) {
    expect(() => decode({ note })).toThrow()
  }
})

it("infers the Grok provider from a bot and rejects incompatible task targets", async () => {
  const botId = BotId.make("bot-reacher")
  await expect(
    Effect.runPromise(decodeCreateTaskInput({ prompt: "Hello", botId })),
  ).resolves.toEqual({
    prompt: "Hello",
    botId,
    provider: "grok-bot",
  })
  for (const input of [
    { prompt: "Hello", provider: "grok-bot" },
    { prompt: "Hello", provider: "codex", botId },
    { prompt: "Hello", provider: "grok-bot", botId, workspace: "/workspace" },
    { prompt: "Hello", botId: "" },
    { prompt: "Hello", botId: "x".repeat(257) },
  ]) {
    expect(() => Schema.decodeUnknownSync(CreateTaskInput)(input)).toThrow()
  }
  expect(taskSlot({ provider: "grok-bot", botId })).toBe("grok-bot:bot-reacher")
  expect(taskSlot({ provider: "codex" })).toBe(taskSlot({ provider: "claude-code" }))
})

it("bounds attachment names, count, and decoded bytes at the task boundary", () => {
  const file = { name: "screen.png", data: Buffer.from("image").toString("base64") }
  expect(
    Schema.decodeUnknownSync(CreateTaskInput)({ prompt: "Inspect", attachments: [file] })
      .attachments,
  ).toEqual([file])
  for (const attachments of [
    [file, file],
    [file, { ...file, name: "SCREEN.PNG" }],
    [file, { ...file, name: "other.png" }, { ...file, name: "third.png" }],
    [{ ...file, name: "../private" }],
    [{ ...file, name: "" }],
    [{ ...file, name: "CON.txt" }],
    [{ ...file, name: "CONIN$.txt" }],
    [{ ...file, name: "CONOUT$.txt" }],
    [{ ...file, name: "COM¹.txt" }],
    [{ ...file, name: "LPT².txt" }],
    [{ ...file, name: "bad:name.txt" }],
    [{ ...file, name: "bad\ud800.txt" }],
    [{ ...file, data: "not base64" }],
    [{ ...file, data: "AB=C" }],
    [{ ...file, data: "A===" }],
    [{ ...file, data: "AAA" }],
    [{ ...file, data: "AA A" }],
    [{ ...file, data: Buffer.alloc(maxAttachmentBytes + 1).toString("base64") }],
  ]) {
    expect(() =>
      Schema.decodeUnknownSync(CreateTaskInput)({ prompt: "Inspect", attachments }),
    ).toThrow()
  }
  expect(() =>
    Schema.decodeUnknownSync(SocketEvent)({
      _tag: "TaskFinished",
      taskId: makeTaskId(),
      result: "Done",
      attachments: [file, { ...file, name: "SCREEN.PNG" }],
    }),
  ).toThrow()
})

it("fits two maximum output files and a text result in a socket frame", () => {
  const data = Buffer.alloc(maxAttachmentBytes).toString("base64")
  const event = SocketEvent.make({
    _tag: "TaskFinished",
    taskId: makeTaskId(),
    result: "x".repeat(131_072),
    attachments: [
      { name: "one.bin", data },
      { name: "two.bin", data },
    ],
  })
  expect(Buffer.byteLength(JSON.stringify(event))).toBeLessThan(maxSocketPayloadBytes)
})

it("keeps bot target invariants on assigned tasks and accepts roster-clearing heartbeats", () => {
  const task = {
    id: makeTaskId(),
    threadId: makeThreadId(),
    prompt: "Hello",
    provider: "grok-bot",
    status: "queued",
    targetDeviceId: makeDeviceId(),
    createdAt: now(),
    updatedAt: now(),
  }
  expect(() => Schema.decodeUnknownSync(Task)(task)).toThrow()
  expect(Schema.decodeUnknownSync(Task)({ ...task, botId: "bot-reacher" }).botId).toBe(
    "bot-reacher",
  )
  expect(
    Schema.decodeUnknownSync(SocketEvent)({
      _tag: "DeviceHeartbeat",
      deviceId: task.targetDeviceId,
      status: "online",
      bots: [],
    }),
  ).toHaveProperty("bots", [])
})

it("accepts only fleet sizes the relay can upgrade", () => {
  const devices = Array.from({ length: 256 }, (_, i) => ({ name: String(i), version: "0.13.0" }))
  expect(() => assertDeviceOperationSupport([])).toThrow("No Cohall devices")
  expect(() => assertDeviceOperationSupport(devices)).not.toThrow()
  expect(() =>
    assertDeviceOperationSupport([...devices, { name: "extra", version: "0.13.0" }]),
  ).toThrow("at most 256")
})

it("requires the device-operation protocol before queuing all-device work", () => {
  expect(supportsDeviceOperations("0.4.10")).toBe(false)
  expect(supportsDeviceOperations("0.5.0-beta.1")).toBe(false)
  expect(supportsDeviceOperations("0.5.0")).toBe(true)
  expect(supportsDeviceOperations("0.6.0-beta.1")).toBe(true)
  expect(supportsDeviceOperations("0.0.0-development")).toBe(true)
  expect(() =>
    assertDeviceOperationSupport([
      { name: "current", version: "0.5.0" },
      { name: "legacy", version: "0.4.10" },
    ]),
  ).toThrow("Upgrade locally first: legacy (0.4.10)")
})

it("allows only explicit versions in all-device upgrades", async () => {
  await expect(
    Effect.runPromise(
      Schema.decodeUnknownEffect(CreateUpgradeOperationsInput)({
        target: "1.2.3",
        restart: true,
      }),
    ),
  ).resolves.toEqual({ target: "1.2.3", restart: true })
  await expect(
    Effect.runPromise(
      Schema.decodeUnknownEffect(CreateUpgradeOperationsInput)({
        target: "next; reboot",
        restart: true,
      }),
    ),
  ).rejects.toBeDefined()
})

const encodedBytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value))

it("fits every maximum task transport event inside the shared socket budget", () => {
  const taskId = makeTaskId()
  const assignment = SocketEvent.make({
    _tag: "TaskAssigned",
    task: Task.make({
      id: taskId,
      threadId: makeThreadId(),
      prompt: "p".repeat(131_072),
      context: "c".repeat(131_072),
      provider: "codex",
      status: "queued",
      targetDeviceId: makeDeviceId(),
      workspace: "w".repeat(4_096),
      clarifications: Array.from({ length: maxTaskClarifications }, () =>
        Schema.decodeUnknownSync(TaskClarification)({
          id: crypto.randomUUID(),
          question: `?${"\0".repeat(maxClarificationBytes - 1)}`,
          at: now(),
          answer: { text: `!${"\0".repeat(maxClarificationBytes - 1)}`, at: now() },
        }),
      ),
      createdAt: now(),
      updatedAt: now(),
    }),
  })
  const completion = SocketEvent.make({
    _tag: "TaskFinished",
    taskId,
    result: "\0".repeat(131_072),
    providerSessionId: "s".repeat(4_096),
  })

  expect(encodedBytes(assignment)).toBeLessThan(maxSocketPayloadBytes)
  expect(encodedBytes(completion)).toBeLessThan(maxSocketPayloadBytes)
})
