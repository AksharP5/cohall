import { Schema } from "effect"
import { FastCheck as fc } from "effect/testing"
import { expect, it } from "vitest"
import {
  AttachmentName,
  CreateUpgradeOperationsInput,
  DeviceOperation,
  compareVersions,
  supportsDeviceOperations,
  CreateTaskInput,
  Device,
  DeviceId,
  DevicePage,
  Provider,
  Task,
  TaskInboxItem,
  TaskTrace,
  ThreadRootTask,
  TaskProgressInput,
  RequestTaskInput,
  AnswerTaskInput,
  TaskDeadline,
  maxDevicePageDevices,
  maxProgressNoteBytes,
  maxTaskClarifications,
  maxClarificationBytes,
  makeDeviceId,
  makeTaskId,
  makeThreadId,
  now,
} from "./index.ts"

const time = now()
const device = Device.make({
  id: makeDeviceId(),
  name: "worker",
  hostname: "localhost",
  architecture: "x64",
  platform: "linux",
  status: "online",
  providers: [],
  workspaces: [],
  capabilities: [],
  version: "1",
  lastSeenAt: time,
})

it("preserves bot identity in every task view, including inbox and follow-up routing", () => {
  for (const provider of Provider.literals) {
    for (const botId of [undefined, "bot"]) {
      const target = {
        provider,
        ...(botId === undefined ? {} : { botId }),
        targetDeviceId: device.id,
      }
      const valid = provider === "grok-bot" ? botId !== undefined : botId === undefined
      const task = {
        ...target,
        id: makeTaskId(),
        threadId: makeThreadId(),
        prompt: "hello",
        status: "completed",
        createdAt: time,
        updatedAt: time,
        completedAt: time,
      }
      expect(Schema.is(CreateTaskInput)(task)).toBe(valid)
      expect(Schema.is(Task)(task)).toBe(valid)
      expect(
        Schema.is(TaskTrace)({
          ...task,
          taskId: task.id,
          targetDevice: device,
          events: [],
          truncated: false,
        }),
      ).toBe(valid)
      expect(Schema.is(TaskInboxItem)({ ...task, promptPreview: "hello" })).toBe(valid)
      expect(Schema.is(ThreadRootTask)(target)).toBe(valid)
    }
  }
})

it("accepts exactly ascending device pages with an absent cursor or a cursor at the end", () => {
  const ids = Array.from({ length: maxDevicePageDevices + 1 }, (_, index) =>
    DeviceId.make(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`),
  )
  fc.assert(
    fc.property(
      fc.array(fc.constantFrom(...ids), { maxLength: ids.length }),
      fc.option(fc.constantFrom(...ids), { nil: undefined }),
      (input, cursor) => {
        const ordered = [...new Set(input)].sort()
        const valid =
          input.length <= maxDevicePageDevices &&
          ordered.length === input.length &&
          ordered.every((id, i) => id === input[i]) &&
          (cursor === undefined || cursor === input.at(-1))
        expect(
          Schema.is(DevicePage)({
            devices: input.map((id) => ({ ...device, id })),
            ...(cursor && { nextCursor: cursor }),
          }),
        ).toBe(valid)
      },
    ),
    {
      examples: [
        [ids, undefined],
        [ids.slice(1), ids.at(-1)],
      ],
    },
  )
})

it("every accepted attachment name survives URL and filesystem UTF-8 encoding unchanged", () => {
  const codeUnit = fc.integer({ min: 0, max: 0xffff })
  fc.assert(
    fc.property(fc.array(codeUnit, { maxLength: 130 }), (units) => {
      const name = String.fromCharCode(...units)
      if (Schema.is(AttachmentName)(name)) {
        expect(decodeURIComponent(encodeURIComponent(name))).toBe(name)
        expect(Buffer.from(name).toString()).toBe(name)
        expect(Buffer.byteLength(name)).toBeLessThanOrEqual(128)
      }
    }),
  )
  // Every unpaired surrogate must be rejected even inside an otherwise usable filename.
  const accepts = Schema.is(AttachmentName)
  for (let unit = 0xd800; unit <= 0xdfff; unit++)
    expect(accepts(`a${String.fromCharCode(unit)}.txt`)).toBe(false)
})

it("bounds question, answer and progress text by encoded bytes across all UTF-8 widths", () => {
  for (const [schema, limit] of [
    [TaskProgressInput.fields.note, maxProgressNoteBytes],
    [RequestTaskInput.fields.question, maxClarificationBytes],
    [AnswerTaskInput.fields.answer, maxClarificationBytes],
  ] as const) {
    const accepts = Schema.is(schema)
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom("a", "é", "水", "🜁", "\t", " "), { minLength: 1, maxLength: 25 }),
        fc.integer({ min: -3, max: 3 }),
        (chars, delta) => {
          const unit = chars.join("")
          const text = unit.repeat(Math.floor(limit / Buffer.byteLength(unit)) + delta)
          expect(accepts(text)).toBe(Boolean(text.trim()) && Buffer.byteLength(text) <= limit)
        },
      ),
    )
  }
})

it("accepts real UTC calendar days and rejects normalized overflow days", () => {
  const accepts = Schema.is(TaskDeadline)
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 9999 }),
      fc.integer({ min: 1, max: 12 }),
      fc.integer({ min: 0, max: 32 }),
      (year, month, day) => {
        const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
        const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
        const date = [
          String(year).padStart(4, "0"),
          String(month).padStart(2, "0"),
          String(day).padStart(2, "0"),
        ].join("-")
        expect(accepts(`${date}T23:59:59.123456789Z`)).toBe(
          day >= 1 && day <= (days[month - 1] ?? 0),
        )
      },
    ),
  )
})

it("admits only installable upgrade targets while keeping earlier operation receipts readable", () => {
  const target = Schema.is(CreateUpgradeOperationsInput.fields.target)
  const stored = Schema.is(DeviceOperation.fields.requestedVersion)
  const accepts = (value: string) => supportsDeviceOperations(value)
  fc.assert(
    fc.property(fc.nat(30), fc.nat(30), fc.nat(30), fc.boolean(), (major, minor, patch, tagged) => {
      const prefix = tagged ? "v" : ""
      const core = `${prefix}${major}.${minor}.${patch}`
      for (const suffix of ["", "-beta.1", "+build.02", "-rc.2+linux"]) {
        expect(target(core + suffix)).toBe(true)
        const newer =
          major > 0 || minor > 5 || (minor === 5 && (patch > 0 || !suffix.startsWith("-")))
        expect(accepts(core + suffix)).toBe(newer)
      }
      for (const invalid of [
        `${prefix}0${major}.${minor}.${patch}`,
        core + "-01",
        core + "+.",
        core + "-a..b",
      ]) {
        expect(stored(invalid)).toBe(true)
        expect(target(invalid)).toBe(false)
        expect(accepts(invalid)).toBe(false)
      }
    }),
  )
})

it("orders numeric version identifiers exactly across each core and prerelease position", () => {
  const number = fc.bigInt({ min: 0n, max: 10n ** 100n })
  fc.assert(
    fc.property(number, number, (a, b) => {
      const order = a === b ? 0 : a < b ? -1 : 1
      for (const version of [
        (n: bigint) => `${n}.1.0`,
        (n: bigint) => `1.${n}.0`,
        (n: bigint) => `1.0.${n}`,
        (n: bigint) => `1.0.0-rc.${n}`,
      ]) {
        expect(compareVersions(version(a) + "+local", version(b) + "+other")).toBe(order)
      }
    }),
    {
      examples: [
        [9007199254740992n, 9007199254740993n],
        [9n, 10n],
        [0n, 0n],
      ],
    },
  )
})

it("only the last clarification can be unanswered in every possible answer history", () => {
  const at = now()
  const questions = Array.from({ length: maxTaskClarifications }, () => ({
    id: crypto.randomUUID(),
    question: "Which file?",
    at,
  }))
  const task = {
    id: makeTaskId(),
    threadId: makeThreadId(),
    targetDeviceId: makeDeviceId(),
    provider: "codex",
    prompt: "Inspect",
    createdAt: at,
    updatedAt: at,
  }
  const accepts = Schema.is(Task)
  for (let length = 0; length <= questions.length; length++) {
    const histories = 2 ** length
    for (let mask = 0; mask < histories; mask++) {
      const clarifications = questions
        .slice(0, length)
        .map((question, index) =>
          mask & (1 << index) ? { ...question, answer: { text: "main.ts", at } } : question,
        )
      const allAnswered = mask === histories - 1
      const awaitingLast = length > 0 && mask === histories / 2 - 1
      expect(accepts({ ...task, status: "running", clarifications })).toBe(
        allAnswered || awaitingLast,
      )
      expect(accepts({ ...task, status: "needs_input", clarifications })).toBe(awaitingLast)
    }
  }
})
