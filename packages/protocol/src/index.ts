import { compareParsedVersions, parseVersion } from "./semver.ts"
export { compareVersions, parseVersion } from "./semver.ts"
import { Effect, Schema, Struct } from "effect"

export { version } from "./version.ts"

export const maxSocketPayloadBytes = 1024 * 1024
export const maxAuthTokenBytes = 512
export const maxAttachmentBytes = 256 * 1024
export const maxTaskAttachments = 2
export const maxThreadItems = 20
export const maxDeviceCapabilities = 64
export const maxDeviceWorkspaces = 64
export const maxProgressNoteBytes = 1024
export const maxErrorMessageLength = 2048
export const maxWorkerErrorLength = 16_384

// Preserve both the failing command and its final diagnostic within the wire limit.
export const shortenWorkerError = (message: string): string => {
  if (message.length <= maxWorkerErrorLength) return message
  const trimmed = message.trim()
  if (trimmed.length <= maxWorkerErrorLength) return trimmed
  const omitted = "\n[Middle of error output omitted]\n"
  const available = maxWorkerErrorLength - omitted.length
  const head = Math.floor(available / 2)
  const tail = available - head
  const start = trimmed.slice(0, head).replace(/\p{Surrogate}$/u, "")
  const end = trimmed.slice(-tail).replace(/^\p{Surrogate}/u, "")
  return start + omitted + end
}

const bounded = (maxLength: number) =>
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maxLength))
const optionalText = (maxLength: number) => Schema.String.check(Schema.isMaxLength(maxLength))
const boundedArray = <S extends Schema.Top>(schema: S, maxLength: number) =>
  Schema.Array(schema).check(Schema.isMaxLength(maxLength))
const count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))

export const fitsAuthorizationHeader = (token: string): boolean =>
  token.trim() === token && /^[\t\x20-\x7e\x80-\xff]+$/.test(token)

export const assertOwnerToken = (token: string): void => {
  if (token.length < 32) {
    throw new Error("The Cohall relay owner token must be at least 32 characters")
  }
  if (new TextEncoder().encode(token).byteLength > maxAuthTokenBytes) {
    throw new Error(`The Cohall relay owner token must be at most ${maxAuthTokenBytes} UTF-8 bytes`)
  }
  if (!fitsAuthorizationHeader(token)) {
    throw new Error(
      "The Cohall relay owner token must fit an HTTP header without leading or trailing whitespace",
    )
  }
}

const Uuid = Schema.String.check(Schema.isUUID(4))

export const BotId = bounded(256).pipe(Schema.brand("BotId"))
export type BotId = typeof BotId.Type

export const maxBotNameLength = 128
export const maxBotDescriptionLength = 512
export const Bot = Schema.Struct({
  id: BotId,
  name: bounded(maxBotNameLength),
  description: Schema.optionalKey(optionalText(maxBotDescriptionLength)),
})
export interface Bot extends Schema.Schema.Type<typeof Bot> {}

export const DeviceId = Uuid.pipe(Schema.brand("DeviceId"))
export type DeviceId = typeof DeviceId.Type
export const ThreadId = Uuid.pipe(Schema.brand("ThreadId"))
export type ThreadId = typeof ThreadId.Type
export const MessageId = Uuid.pipe(Schema.brand("MessageId"))
export type MessageId = typeof MessageId.Type
export const TaskId = Uuid.pipe(Schema.brand("TaskId"))
export type TaskId = typeof TaskId.Type
export const TaskRequestId = Uuid.pipe(Schema.brand("TaskRequestId"))
export type TaskRequestId = typeof TaskRequestId.Type
export const TaskRunId = Uuid.pipe(Schema.brand("TaskRunId"))
export type TaskRunId = typeof TaskRunId.Type
export const ClarificationId = Uuid.pipe(Schema.brand("ClarificationId"))
export type ClarificationId = typeof ClarificationId.Type
export const AuthSessionId = Uuid.pipe(Schema.brand("AuthSessionId"))
export type AuthSessionId = typeof AuthSessionId.Type
export const OperationId = Uuid.pipe(Schema.brand("OperationId"))
export type OperationId = typeof OperationId.Type
export const Timestamp = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/, {
    expected: "an ISO-8601 UTC timestamp",
  }),
).pipe(Schema.brand("Timestamp"))
export type Timestamp = typeof Timestamp.Type

export const TaskDeadline = Timestamp.check(
  Schema.makeFilter((value) => {
    const time = Date.parse(value)
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19)
      ? undefined
      : "Expected a valid ISO-8601 UTC deadline"
  }),
)
export const taskDeadlineError = "Task deadline exceeded"
export const taskDeadlinePassed = (task: { readonly expiresAt?: Timestamp }, time = Date.now()) =>
  task.expiresAt !== undefined && Date.parse(task.expiresAt) <= time

export const Platform = Schema.Literals(["darwin", "linux", "windows", "unknown"])
export type Platform = typeof Platform.Type
export const Provider = Schema.Literals(["codex", "claude-code", "opencode", "grok-bot"])
export type Provider = typeof Provider.Type
export const DeviceStatus = Schema.Literals(["online", "busy", "offline"])
export type DeviceStatus = typeof DeviceStatus.Type
export const noVisibleDevicesError =
  "No Cohall devices are visible to this client. Run cohall device on the computer that should do the work, or check which devices this client was paired to see"
export const TaskStatus = Schema.Literals([
  "queued",
  "assigned",
  "running",
  "needs_input",
  "cancelling",
  "completed",
  "failed",
  "cancelled",
])
export type TaskStatus = typeof TaskStatus.Type
export const OperationStatus = Schema.Literals([
  "queued",
  "assigned",
  "running",
  "completed",
  "failed",
])
export type OperationStatus = typeof OperationStatus.Type
export const TaskTraceEventKind = Schema.Literals([
  ...TaskStatus.literals,
  "requeued",
  "input_requested",
  "input_answered",
])
export type TaskTraceEventKind = typeof TaskTraceEventKind.Type
export const MessageRole = Schema.Literals(["human", "agent", "system"])
export type MessageRole = typeof MessageRole.Type
export const ConnectionRole = Schema.Literals(["client", "device"])
export type ConnectionRole = typeof ConnectionRole.Type

export const ClientScope = Schema.Struct({
  tasks: Schema.Literal("own"),
  targets: Schema.optionalKey(Schema.NonEmptyArray(DeviceId).check(Schema.isMaxLength(256))),
})
export interface ClientScope extends Schema.Schema.Type<typeof ClientScope> {}

export const AuthSession = Schema.Struct({
  id: AuthSessionId,
  label: bounded(128),
  role: ConnectionRole,
  scope: Schema.optionalKey(ClientScope),
  createdAt: Timestamp,
  expiresAt: Timestamp,
  lastSeenAt: Timestamp,
  deviceId: Schema.optionalKey(DeviceId),
  revokedAt: Schema.optionalKey(Timestamp),
})
export interface AuthSession extends Schema.Schema.Type<typeof AuthSession> {}

export const maxListedSessions = 1_000
export const AuthSessionList = boundedArray(AuthSession, maxListedSessions)
// Each restricted client can have 256 device UUIDs plus a JSON-escaped label and session metadata.
export const maxSessionListBytes = 12 * 1024 * 1024

export const CreatePairingInput = Schema.Struct({
  label: bounded(128),
  roles: Schema.NonEmptyArray(ConnectionRole).check(Schema.isMaxLength(2)),
  scope: Schema.optionalKey(ClientScope),
}).check(
  Schema.makeFilter(
    (input) =>
      input.scope === undefined ||
      input.roles.includes("client") ||
      "Only client credentials can have a task scope",
  ),
)
export interface CreatePairingInput extends Schema.Schema.Type<typeof CreatePairingInput> {}

export const PairingCredential = Schema.Struct({
  token: bounded(256),
  expiresAt: Timestamp,
})
export interface PairingCredential extends Schema.Schema.Type<typeof PairingCredential> {}

export const ExchangePairingInput = Schema.Struct({
  token: bounded(256),
  mode: Schema.optionalKey(Schema.Literals(["client-only", "worker"])),
})
export interface ExchangePairingInput extends Schema.Schema.Type<typeof ExchangePairingInput> {}

export const SessionCredential = Schema.Struct({
  token: bounded(256),
  session: AuthSession,
})
export interface SessionCredential extends Schema.Schema.Type<typeof SessionCredential> {}

export const PairingResult = Schema.Struct({
  credentials: boundedArray(SessionCredential, 2),
})
export interface PairingResult extends Schema.Schema.Type<typeof PairingResult> {}

export const Capability = Schema.Struct({
  id: bounded(64),
  label: bounded(128),
  detail: Schema.optionalKey(optionalText(512)),
})
export interface Capability extends Schema.Schema.Type<typeof Capability> {}

export const Workspace = Schema.Struct({
  path: bounded(4096),
  label: bounded(256),
})
export interface Workspace extends Schema.Schema.Type<typeof Workspace> {}

export const Device = Schema.Struct({
  id: DeviceId,
  name: bounded(128),
  description: Schema.optionalKey(optionalText(512)),
  hostname: bounded(256),
  platform: Platform,
  architecture: bounded(64),
  status: DeviceStatus,
  providers: boundedArray(Provider, Provider.literals.length),
  bots: Schema.optionalKey(boundedArray(Bot, 256)),
  // The device could not read its Grok Bot gateway, so an empty roster does not mean it has no bots.
  botsUnavailable: Schema.optionalKey(Schema.Boolean),
  capabilities: boundedArray(Capability, maxDeviceCapabilities),
  workspaces: boundedArray(Workspace, maxDeviceWorkspaces),
  version: bounded(32),
  lastSeenAt: Timestamp,
  connectedAt: Schema.optionalKey(Timestamp),
  queue: Schema.optionalKey(
    Schema.Struct({
      queued: count,
      oldestQueuedAt: Schema.optionalKey(Timestamp),
    }),
  ),
})
export interface Device extends Schema.Schema.Type<typeof Device> {}

export const DeviceVersion = Schema.Struct({
  id: Device.fields.id,
  name: Device.fields.name,
  status: Device.fields.status,
  version: Device.fields.version,
})
export interface DeviceVersion extends Schema.Schema.Type<typeof DeviceVersion> {}

export const DeviceConnection = Schema.Struct({
  ...DeviceVersion.fields,
  // Relays on 0.18.0 and older leave this out.
  lastSeenAt: Schema.optionalKey(Device.fields.lastSeenAt),
})

export const DeviceHealth = Device.mapFields(Struct.omit(["bots", "capabilities", "connectedAt"]))
export interface DeviceHealth extends Schema.Schema.Type<typeof DeviceHealth> {}

export const DeviceOverview = Schema.Struct({
  ...DeviceVersion.fields,
  description: Device.fields.description,
  lastSeenAt: Device.fields.lastSeenAt,
  queued: count,
  active: count,
  needsInput: count,
  cancelling: count,
  oldestQueuedAt: Schema.optionalKey(Timestamp),
})
export interface DeviceOverview extends Schema.Schema.Type<typeof DeviceOverview> {}

export const BotHost = Device.mapFields(
  Struct.pick(["id", "name", "hostname", "status", "bots", "botsUnavailable"]),
)
export interface BotHost extends Schema.Schema.Type<typeof BotHost> {}
export const DeviceTarget = Schema.Struct({
  ...BotHost.fields,
  bots: Schema.optionalKey(boundedArray(Bot.mapFields(Struct.pick(["id", "name"])), 256)),
})
export interface DeviceTarget extends Schema.Schema.Type<typeof DeviceTarget> {}
// A hostname, a slash and a bot ID fit in 513 characters before header encoding.
export const DeviceTargetHint = Schema.StringFromUriComponent.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(513),
)
export const DeviceView = Schema.Literals(["full", "versions", "bots", "targets", "health"])
export type DeviceView = typeof DeviceView.Type

export const maxDevicePageDevices = 256
// Version rows have just four fields. Bound the work per request even when
// thousands of them would fit in the response.
export const maxVersionPageDevices = 2_048
// Detailed device rows usually hit the byte budget first. Cap the work for small rows too.
export const maxInventoryPageDevices = 4_096
export const largeDevicePageSize = (view: DeviceView) =>
  view === "versions" ? maxVersionPageDevices : maxInventoryPageDevices
// A watch snapshot omits capabilities, workspaces and bots. Keep thousands of
// short rows in one refresh when they fit within the same byte budget.
export const maxOverviewPageDevices = 8_192
// A normal ETag on the first page alone cannot validate the rest of the list.
export const pagedOverviewTagPrefix = 'W/"cohall-pages:'
// Clients predating the limit parameter reject full and bot pages larger than 16.
export const defaultDevicePageSize = (view: DeviceView) =>
  view === "full" || view === "bots" ? 16 : maxDevicePageDevices
export const maxDevicePageResponseBytes = 3 * 1024 * 1024
export const devicePageSchema = <
  S extends Schema.Top & { readonly Type: { readonly id: DeviceId } },
>(
  entry: S,
  maxDevices = maxDevicePageDevices,
) =>
  Schema.Struct({
    devices: boundedArray(entry, maxDevices),
    nextCursor: Schema.optionalKey(DeviceId),
  }).check(
    Schema.makeFilter((page) => {
      let previous: DeviceId | undefined
      for (const device of page.devices) {
        if (previous !== undefined && device.id <= previous)
          return "Device pages must be ordered by ID"
        previous = device.id
      }
      return page.nextCursor === undefined || page.nextCursor === previous
        ? undefined
        : "The next cursor must be the last device ID"
    }),
  )
export const DevicePage = devicePageSchema(Device)
export interface DevicePage extends Schema.Schema.Type<typeof DevicePage> {}

const minimumDeviceOperationVersion = "0.5.0"
export const maxUpgradeDevices = 256

const minimumDeviceVersion = parseVersion(minimumDeviceOperationVersion)
export const supportsDeviceOperations = (candidate: string): boolean => {
  if (candidate === "0.0.0-development") return true
  const version = parseVersion(candidate.replace(/^v/, ""))
  return (
    version !== undefined &&
    minimumDeviceVersion !== undefined &&
    version.core.every((part) => Number.isSafeInteger(Number(part))) &&
    compareParsedVersions(version, minimumDeviceVersion) >= 0
  )
}

export const assertDeviceOperationSupport = (
  devices: ReadonlyArray<{ readonly name: string; readonly version: string }>,
): void => {
  if (devices.length === 0) {
    throw new Error("No Cohall devices are registered")
  }
  if (devices.length > maxUpgradeDevices) {
    throw new Error(
      `All-device operations support at most ${maxUpgradeDevices} registered devices. Run cohall versions, then cohall upgrade --device <device-id> for each worker.`,
    )
  }
  const unsupported = devices.filter((device) => !supportsDeviceOperations(device.version))
  if (unsupported.length === 0) {
    return
  }
  throw new Error(
    `Remote upgrades require Cohall ${minimumDeviceOperationVersion} or newer on each selected device. Upgrade locally first: ${unsupported.map((device) => `${device.name} (${device.version})`).join(", ")}`,
  )
}

export const Thread = Schema.Struct({
  id: ThreadId,
  title: bounded(256),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  defaultDeviceId: Schema.optionalKey(DeviceId),
})
export interface Thread extends Schema.Schema.Type<typeof Thread> {}

export const Message = Schema.Struct({
  id: MessageId,
  threadId: ThreadId,
  role: MessageRole,
  authorName: bounded(128),
  content: optionalText(131_072),
  createdAt: Timestamp,
  taskId: Schema.optionalKey(TaskId),
  deviceId: Schema.optionalKey(DeviceId),
})
export interface Message extends Schema.Schema.Type<typeof Message> {}

export const AttachmentName = Schema.String.check(
  Schema.isMinLength(1),
  Schema.makeFilter((name) =>
    name.isWellFormed() &&
    name !== "." &&
    name !== ".." &&
    !/[<>:"/\\|?*]/.test(name) &&
    !/[. ]$/.test(name) &&
    !/^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(name) &&
    new TextEncoder().encode(name).byteLength <= 128 &&
    [...name].every((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127)
      ? undefined
      : `Rename ${JSON.stringify(name)}: use at most 128 UTF-8 bytes, no control characters or any of < > : " / \\ | ? *, no dot or space at the end, and no reserved Windows name such as CON`,
  ),
)
export type AttachmentName = typeof AttachmentName.Type

export const AttachmentDirection = Schema.Literals(["input", "output"])
export type AttachmentDirection = typeof AttachmentDirection.Type

export const TaskAttachment = Schema.Struct({
  name: AttachmentName,
  direction: AttachmentDirection,
  bytes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxAttachmentBytes })),
})
export interface TaskAttachment extends Schema.Schema.Type<typeof TaskAttachment> {}

export const InputAttachment = Schema.Struct({
  name: AttachmentName,
  data: Schema.String.check(
    Schema.isMaxLength(Math.ceil(maxAttachmentBytes / 3) * 4),
    Schema.makeFilter((value) => {
      const invalid = "Expected nonempty base64 data"
      if (value.length === 0 || value.length % 4 !== 0) return invalid
      const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0
      const bytes = (value.length / 4) * 3 - padding
      if (bytes > maxAttachmentBytes) return invalid
      try {
        // atob ignores whitespace. Require every quartet to account for its decoded bytes.
        return atob(value).length === bytes ? undefined : invalid
      } catch {
        return invalid
      }
    }),
  ),
})
export interface InputAttachment extends Schema.Schema.Type<typeof InputAttachment> {}

const attachments = boundedArray(InputAttachment, maxTaskAttachments).check(
  Schema.makeFilter((files) =>
    new Set(files.map((file) => file.name.normalize("NFC").toLocaleLowerCase("en-US"))).size ===
    files.length
      ? undefined
      : "Attachment names must be unique",
  ),
)

const validBotTarget = (input: {
  readonly provider?: Provider
  readonly botId?: BotId
  readonly workspace?: string
}) => {
  const provider = input.provider ?? (input.botId === undefined ? "codex" : "grok-bot")
  if (provider === "grok-bot" && input.workspace !== undefined) {
    return "Grok Bots use their own computer context; omit workspace"
  }
  return (provider === "grok-bot") === (input.botId !== undefined)
    ? undefined
    : "The grok-bot provider requires botId; other providers cannot select a bot"
}

const nonblankText = (maxBytes: number, description: string) =>
  bounded(maxBytes).check(
    Schema.makeFilter((value) =>
      value.trim().length > 0 && new TextEncoder().encode(value).byteLength <= maxBytes
        ? undefined
        : `Expected ${description} of at most ${maxBytes} UTF-8 bytes`,
    ),
  )

export const TaskProgressInput = Schema.Struct({
  runId: Schema.optionalKey(TaskRunId),
  note: nonblankText(maxProgressNoteBytes, "a nonblank progress note").pipe(
    Schema.brand("TaskProgressNote"),
  ),
})
export interface TaskProgressInput extends Schema.Schema.Type<typeof TaskProgressInput> {}

export const TaskProgress = Schema.Struct({ note: TaskProgressInput.fields.note, at: Timestamp })
export interface TaskProgress extends Schema.Schema.Type<typeof TaskProgress> {}

export const maxClarificationBytes = 4096
export const maxTaskClarifications = 10
const clarificationText = nonblankText(maxClarificationBytes, "nonblank text").pipe(
  Schema.brand("ClarificationText"),
)

export const RequestTaskInput = Schema.Struct({ runId: TaskRunId, question: clarificationText })
export interface RequestTaskInput extends Schema.Schema.Type<typeof RequestTaskInput> {}
export const AnswerTaskInput = Schema.Struct({
  requestId: ClarificationId,
  answer: clarificationText,
})
export interface AnswerTaskInput extends Schema.Schema.Type<typeof AnswerTaskInput> {}
export const TaskClarification = Schema.Struct({
  id: ClarificationId,
  question: RequestTaskInput.fields.question,
  at: Timestamp,
  answer: Schema.optionalKey(Schema.Struct({ text: AnswerTaskInput.fields.answer, at: Timestamp })),
})
export interface TaskClarification extends Schema.Schema.Type<typeof TaskClarification> {}
const clarifications = boundedArray(TaskClarification, maxTaskClarifications).check(
  Schema.makeFilter(
    (history) =>
      history.every(
        (question, index) => question.answer !== undefined || index === history.length - 1,
      ) || "Only the latest clarification can be unanswered",
  ),
)

const validClarificationState = (task: {
  readonly status: TaskStatus
  readonly clarifications?: ReadonlyArray<TaskClarification>
}) =>
  task.status !== "needs_input" ||
  (task.clarifications?.at(-1) !== undefined && task.clarifications.at(-1)?.answer === undefined)
    ? undefined
    : "A task awaiting input must have an unanswered question"

export const Task = Schema.Struct({
  id: TaskId,
  runId: Schema.optionalKey(TaskRunId),
  threadId: ThreadId,
  prompt: bounded(131_072),
  context: Schema.optionalKey(optionalText(131_072)),
  provider: Provider,
  botId: Schema.optionalKey(BotId),
  status: TaskStatus,
  sourceDeviceId: Schema.optionalKey(DeviceId),
  targetDeviceId: DeviceId,
  parentTaskId: Schema.optionalKey(TaskId),
  workspace: Schema.optionalKey(bounded(4096)),
  providerSessionId: Schema.optionalKey(bounded(4096)),
  result: Schema.optionalKey(optionalText(131_072)),
  inputAttachmentNames: Schema.optionalKey(boundedArray(AttachmentName, maxTaskAttachments)),
  error: Schema.optionalKey(optionalText(maxWorkerErrorLength)),
  progress: Schema.optionalKey(TaskProgress),
  clarifications: Schema.optionalKey(clarifications),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  startedAt: Schema.optionalKey(Timestamp),
  completedAt: Schema.optionalKey(Timestamp),
  expiresAt: Schema.optionalKey(TaskDeadline),
}).check(Schema.makeFilter(validBotTarget), Schema.makeFilter(validClarificationState))
export interface Task extends Schema.Schema.Type<typeof Task> {}

export const TaskTurn = Schema.Struct(Struct.pick(Task.fields, ["id", "runId"]))
export interface TaskTurn extends Schema.Schema.Type<typeof TaskTurn> {}

export const TaskSnapshot = Schema.Struct({
  ...Struct.pick(Task.fields, [
    "id",
    "threadId",
    "status",
    "provider",
    "targetDeviceId",
    "botId",
    "result",
    "error",
    "progress",
    "clarifications",
    "expiresAt",
  ]),
  inboxPending: Schema.optionalKey(Schema.Boolean),
}).check(Schema.makeFilter(validBotTarget), Schema.makeFilter(validClarificationState))
export interface TaskSnapshot extends Schema.Schema.Type<typeof TaskSnapshot> {}

export const TaskInboxItem = Schema.Struct({
  id: TaskId,
  threadId: ThreadId,
  targetDeviceId: DeviceId,
  provider: Provider,
  botId: Schema.optionalKey(BotId),
  status: Schema.Literals(["needs_input", "completed", "failed", "cancelled"]),
  promptPreview: optionalText(320),
  resultPreview: Schema.optionalKey(optionalText(1024)),
  errorPreview: Schema.optionalKey(optionalText(1024)),
  completedAt: Schema.optionalKey(Timestamp),
  inputRequest: Schema.optionalKey(TaskClarification),
}).check(
  Schema.makeFilter(validBotTarget),
  Schema.makeFilter((item) =>
    item.status === "needs_input"
      ? item.inputRequest !== undefined &&
        item.inputRequest.answer === undefined &&
        item.completedAt === undefined
        ? undefined
        : "An input request must have an unanswered question and no completion time"
      : item.completedAt !== undefined && item.inputRequest === undefined
        ? undefined
        : "A completion must have a completion time and no input request",
  ),
)
export interface TaskInboxItem extends Schema.Schema.Type<typeof TaskInboxItem> {}

export const inboxPageSize = 20
export const TaskCursor = Schema.TemplateLiteral([Timestamp, "_", TaskId])
export type TaskCursor = typeof TaskCursor.Type

export const TaskInbox = Schema.Struct({
  items: boundedArray(TaskInboxItem, inboxPageSize),
  hasMore: Schema.Boolean,
  nextCursor: Schema.optionalKey(TaskCursor),
})
export interface TaskInbox extends Schema.Schema.Type<typeof TaskInbox> {}

export const ClearedInbox = Schema.Struct({ cleared: Schema.Number })
export interface ClearedInbox extends Schema.Schema.Type<typeof ClearedInbox> {}

export const taskPageSize = 20

export const TaskSummary = Schema.Struct({
  ...Struct.pick(Task.fields, [
    "id",
    "threadId",
    "status",
    "provider",
    "botId",
    "targetDeviceId",
    "progress",
    "createdAt",
    "completedAt",
    "expiresAt",
  ]),
  targetDeviceName: Device.fields.name,
  promptPreview: optionalText(320),
}).check(Schema.makeFilter(validBotTarget))
export interface TaskSummary extends Schema.Schema.Type<typeof TaskSummary> {}

export const TaskList = Schema.Struct({
  items: boundedArray(TaskSummary, taskPageSize),
  hasMore: Schema.Boolean,
  nextCursor: Schema.optionalKey(TaskCursor),
})
export interface TaskList extends Schema.Schema.Type<typeof TaskList> {}

export const taskSlot = (task: Pick<Task, "provider" | "botId">): string =>
  task.provider === "grok-bot" ? `grok-bot:${task.botId}` : "cli"

// Preserve the wire format of operations stored by earlier relays.
const storedUpgradeVersion = Schema.String.check(
  Schema.isPattern(/^(?:latest|v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/, {
    expected: "latest or an exact semantic version",
  }),
)

export const CreateUpgradeOperationsInput = Schema.Struct({
  target: Schema.String.check(
    Schema.makeFilter(
      (value) =>
        value === "latest" ||
        parseVersion(value.replace(/^v/, "")) !== undefined ||
        "Expected an exact semantic version",
    ),
  ),
  restart: Schema.Boolean,
})
export interface CreateUpgradeOperationsInput extends Schema.Schema.Type<
  typeof CreateUpgradeOperationsInput
> {}

export const DeviceOperation = Schema.Struct({
  id: OperationId,
  kind: Schema.Literal("upgrade"),
  status: OperationStatus,
  targetDeviceId: DeviceId,
  requestedVersion: storedUpgradeVersion,
  restart: Schema.Boolean,
  result: Schema.optionalKey(optionalText(16_384)),
  error: Schema.optionalKey(optionalText(maxWorkerErrorLength)),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  completedAt: Schema.optionalKey(Timestamp),
})
export interface DeviceOperation extends Schema.Schema.Type<typeof DeviceOperation> {}

export const TaskStatusCounts = Schema.Struct({
  queued: count,
  assigned: count,
  running: count,
  needs_input: Schema.optionalKey(count),
  cancelling: count,
  completed: count,
  failed: count,
  cancelled: count,
})
export interface TaskStatusCounts extends Schema.Schema.Type<typeof TaskStatusCounts> {}

export const ProviderUsage = Schema.Struct({
  provider: Provider,
  tasks: count,
})
export interface ProviderUsage extends Schema.Schema.Type<typeof ProviderUsage> {}

export const DeviceUsage = Schema.Struct({
  deviceId: DeviceId,
  deviceName: bounded(128),
  tasks: count,
  byStatus: TaskStatusCounts,
  byProvider: boundedArray(ProviderUsage, Provider.literals.length),
})
export interface DeviceUsage extends Schema.Schema.Type<typeof DeviceUsage> {}

export const UsageSummary = Schema.Struct({
  retainedTasks: count,
  byStatus: TaskStatusCounts,
  byProvider: boundedArray(ProviderUsage, Provider.literals.length),
  devices: Schema.Array(DeviceUsage),
})
export interface UsageSummary extends Schema.Schema.Type<typeof UsageSummary> {}

// A count appears only once per provider and status on a device.
export const DeviceTaskCounts = Schema.Struct({
  id: DeviceId,
  name: Device.fields.name,
  counts: boundedArray(
    Schema.Struct({ status: TaskStatus, provider: Provider, tasks: count }),
    TaskStatus.literals.length * Provider.literals.length,
  ),
})
export interface DeviceTaskCounts extends Schema.Schema.Type<typeof DeviceTaskCounts> {}
export const maxUsagePageDevices = 8_192
export const UsagePage = devicePageSchema(DeviceTaskCounts, maxUsagePageDevices)

const emptyStatusCounts = (): Record<TaskStatus, number> => ({
  queued: 0,
  assigned: 0,
  running: 0,
  needs_input: 0,
  cancelling: 0,
  completed: 0,
  failed: 0,
  cancelled: 0,
})

const providerUsage = (providers: ReadonlyMap<Provider, number>) =>
  Provider.literals.flatMap((provider) => {
    const tasks = providers.get(provider)
    return tasks === undefined ? [] : [{ provider, tasks }]
  })

export const summarizeUsage = (devices: ReadonlyArray<DeviceTaskCounts>): UsageSummary => {
  let retainedTasks = 0
  const totalStatus = emptyStatusCounts()
  const totalProviders = new Map<Provider, number>()
  const usage = devices.map(({ id, name, counts }) => {
    const byStatus = emptyStatusCounts()
    const providers = new Map<Provider, number>()
    let tasks = 0
    for (const { status, provider, tasks: n } of counts) {
      retainedTasks += n
      tasks += n
      totalStatus[status] += n
      byStatus[status] += n
      totalProviders.set(provider, (totalProviders.get(provider) ?? 0) + n)
      providers.set(provider, (providers.get(provider) ?? 0) + n)
    }
    return { deviceId: id, deviceName: name, tasks, byStatus, byProvider: providerUsage(providers) }
  })
  return {
    retainedTasks,
    byStatus: totalStatus,
    byProvider: providerUsage(totalProviders),
    devices: usage,
  }
}

export const TaskTraceEvent = Schema.Struct({
  kind: TaskTraceEventKind,
  at: Timestamp,
  detail: Schema.optionalKey(optionalText(512)),
})
export interface TaskTraceEvent extends Schema.Schema.Type<typeof TaskTraceEvent> {}

export const TaskTrace = Schema.Struct({
  taskId: TaskId,
  revision: Schema.optionalKey(bounded(64)),
  threadId: ThreadId,
  status: TaskStatus,
  provider: Provider,
  botId: Schema.optionalKey(BotId),
  sourceDeviceId: Schema.optionalKey(DeviceId),
  targetDevice: Device,
  parentTaskId: Schema.optionalKey(TaskId),
  workspace: Schema.optionalKey(bounded(4096)),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  startedAt: Schema.optionalKey(Timestamp),
  completedAt: Schema.optionalKey(Timestamp),
  expiresAt: Schema.optionalKey(TaskDeadline),
  events: boundedArray(TaskTraceEvent, 100),
  truncated: Schema.Boolean,
  error: Schema.optionalKey(optionalText(maxWorkerErrorLength)),
  progress: Schema.optionalKey(TaskProgress),
  clarifications: Schema.optionalKey(clarifications),
}).check(Schema.makeFilter(validBotTarget), Schema.makeFilter(validClarificationState))
export interface TaskTrace extends Schema.Schema.Type<typeof TaskTrace> {}

export const ThreadRootTask = Schema.Struct({
  provider: Task.fields.provider,
  botId: Task.fields.botId,
  targetDeviceId: Task.fields.targetDeviceId,
}).check(Schema.makeFilter(validBotTarget))

export const ThreadContext = Schema.Struct({
  thread: Thread,
  messages: boundedArray(Message, maxThreadItems),
  tasks: boundedArray(Task, maxThreadItems),
  latestRootTask: Schema.optionalKey(ThreadRootTask),
  truncated: Schema.Boolean,
})
export interface ThreadContext extends Schema.Schema.Type<typeof ThreadContext> {}

export const ThreadTask = Schema.Struct(
  Struct.omit(Task.fields, ["prompt", "context", "result"]),
).check(Schema.makeFilter(validBotTarget), Schema.makeFilter(validClarificationState))
export const ThreadHistory = Schema.Struct({
  thread: Thread,
  messages: ThreadContext.fields.messages,
  tasks: boundedArray(ThreadTask, maxThreadItems),
  truncated: Schema.Boolean,
})
export interface ThreadHistory extends Schema.Schema.Type<typeof ThreadHistory> {}

const maxThreadResultPreview = 4_000
export const previewThreadResults = (history: ThreadHistory): ThreadHistory => ({
  ...history,
  messages: history.messages.map((message) =>
    message.role === "human" || message.content.length <= maxThreadResultPreview
      ? message
      : {
          ...message,
          content: `${message.content.slice(0, maxThreadResultPreview).toWellFormed()}\n[Shortened. Read the full result with task_status.]`,
        },
  ),
})

export const CreateTaskInput = Schema.Struct({
  requestId: Schema.optionalKey(TaskRequestId),
  threadId: Schema.optionalKey(ThreadId),
  title: Schema.optionalKey(bounded(256)),
  prompt: bounded(131_072),
  context: Schema.optionalKey(optionalText(131_072)),
  provider: Schema.optionalKey(Provider),
  botId: Schema.optionalKey(BotId),
  targetDeviceId: Schema.optionalKey(DeviceId),
  parentTaskId: Schema.optionalKey(TaskId),
  expiresAt: Schema.optionalKey(TaskDeadline),
  workspace: Schema.optionalKey(bounded(4096)),
  attachments: Schema.optionalKey(attachments),
}).check(Schema.makeFilter(validBotTarget))
export interface CreateTaskInput extends Schema.Schema.Type<typeof CreateTaskInput> {}

export const SocketEvent = Schema.TaggedUnion({
  Authenticate: {
    token: bounded(maxAuthTokenBytes).check(
      Schema.makeFilter((token) =>
        new TextEncoder().encode(token).byteLength <= maxAuthTokenBytes
          ? undefined
          : `Authentication token exceeds ${maxAuthTokenBytes} UTF-8 bytes`,
      ),
    ),
  },
  Connected: {
    serverVersion: bounded(32),
    connectedAt: Timestamp,
    taskAttachments: Schema.optionalKey(Schema.Boolean),
    taskClarification: Schema.optionalKey(Schema.Boolean),
    taskDeadlines: Schema.optionalKey(Schema.Boolean),
  },
  DeviceHello: { device: Device },
  DeviceHeartbeat: {
    deviceId: DeviceId,
    status: DeviceStatus,
    bots: Schema.optionalKey(boundedArray(Bot, 256)),
    botsUnavailable: Schema.optionalKey(Schema.Boolean),
  },
  TaskAssigned: { task: Task },
  TaskAccepted: { taskId: TaskId, runId: Schema.optionalKey(TaskRunId) },
  TaskFinished: {
    taskId: TaskId,
    runId: Schema.optionalKey(TaskRunId),
    result: optionalText(131_072),
    attachments: Schema.optionalKey(attachments),
    providerSessionId: Schema.optionalKey(bounded(4096)),
  },
  TaskInputRequested: {
    taskId: TaskId,
    ...RequestTaskInput.fields,
  },
  TaskFailed: {
    taskId: TaskId,
    runId: Schema.optionalKey(TaskRunId),
    error: bounded(maxWorkerErrorLength),
    providerSessionId: Schema.optionalKey(bounded(4096)),
  },
  TaskCancelled: { taskId: TaskId, runId: Schema.optionalKey(TaskRunId) },
  TaskSettled: { taskId: TaskId, runId: Schema.optionalKey(TaskRunId) },
  CancelTask: { taskId: TaskId, runId: Schema.optionalKey(TaskRunId) },
  OperationAssigned: { operation: DeviceOperation },
  OperationAccepted: { operationId: OperationId },
  OperationFinished: { operationId: OperationId, result: optionalText(16_384) },
  OperationFailed: { operationId: OperationId, error: bounded(maxWorkerErrorLength) },
  OperationSettled: { operationId: OperationId },
  Error: { code: bounded(64), message: bounded(maxErrorMessageLength) },
})
export type SocketEvent = typeof SocketEvent.Type

export const relayStorageUnavailable = "Relay storage is unavailable; retry shortly"

export const ErrorResponse = Schema.Struct({
  error: bounded(maxErrorMessageLength),
})
export interface ErrorResponse extends Schema.Schema.Type<typeof ErrorResponse> {}

export const terminalTaskStatuses: ReadonlySet<TaskStatus> = new Set([
  "completed",
  "failed",
  "cancelled",
])
export const isTerminalTask = (task: Pick<Task, "status">): boolean =>
  terminalTaskStatuses.has(task.status)
/** The worker's turn is over: the task finished or waits for an answer. */
export const isSettledTask = (task: Pick<Task, "status">): boolean =>
  isTerminalTask(task) || task.status === "needs_input"
export const TaskWaitSeconds = Schema.NumberFromString.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 1, maximum: 25 }),
)
export const now = (): Timestamp => Timestamp.make(new Date().toISOString())
export const makeDeviceId = (): DeviceId => DeviceId.make(crypto.randomUUID())
export const makeThreadId = (): ThreadId => ThreadId.make(crypto.randomUUID())
export const makeMessageId = (): MessageId => MessageId.make(crypto.randomUUID())
export const makeTaskId = (): TaskId => TaskId.make(crypto.randomUUID())
export const makeTaskRequestId = (): TaskRequestId => TaskRequestId.make(crypto.randomUUID())
export const makeAuthSessionId = (): AuthSessionId => AuthSessionId.make(crypto.randomUUID())
export const makeOperationId = (): OperationId => OperationId.make(crypto.randomUUID())

export const decodeCreatePairingInput = Schema.decodeUnknownEffect(CreatePairingInput, {
  onExcessProperty: "error",
})
export const decodeTaskProgressInput = Schema.decodeUnknownEffect(TaskProgressInput)
export const decodeRequestTaskInput = Schema.decodeUnknownEffect(RequestTaskInput)
export const decodeAnswerTaskInput = Schema.decodeUnknownEffect(AnswerTaskInput)
export const decodeExchangePairingInput = Schema.decodeUnknownEffect(ExchangePairingInput)
export const decodeCreateTaskInput = (input: unknown) =>
  Schema.decodeUnknownEffect(CreateTaskInput)(input).pipe(
    // The relay resolves an omitted coding provider, from the thread for a follow-up.
    Effect.map((task): CreateTaskInput =>
      task.provider !== undefined || task.botId === undefined
        ? task
        : { ...task, provider: "grok-bot" },
    ),
  )
export const decodeCreateUpgradeOperationsInput = Schema.decodeUnknownEffect(
  CreateUpgradeOperationsInput,
  { onExcessProperty: "error" },
)
export const decodeDevice = Schema.decodeUnknownEffect(Device)
export const decodeSocketEvent = Schema.decodeUnknownEffect(SocketEvent)
