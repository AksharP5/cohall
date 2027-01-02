import {
  AuthSession,
  AuthSessionId,
  maxListedSessions,
  ClientScope,
  BotId,
  ConnectionRole,
  Device,
  DeviceHealth,
  DeviceOverview,
  DeviceTarget,
  DeviceConnection,
  DeviceVersion,
  BotHost,
  type DeviceView,
  DeviceId,
  DeviceOperation,
  DeviceTaskCounts,
  maxUsagePageDevices,
  summarizeUsage,
  TaskCursor,
  inboxPageSize,
  Message,
  OperationId,
  PairingCredential,
  PairingResult,
  Provider,
  type SocketEvent,
  Task,
  TaskSnapshot,
  TaskTurn,
  TaskProgress,
  TaskClarification,
  TaskRunId,
  ClarificationId,
  type RequestTaskInput,
  type AnswerTaskInput,
  type TaskProgressInput,
  TaskAttachment,
  TaskId,
  TaskInbox,
  TaskInboxItem,
  TaskList,
  ClearedInbox,
  TaskSummary,
  taskPageSize,
  TaskStatus,
  TaskTrace,
  TaskTraceEvent,
  Timestamp,
  Thread,
  ThreadContext,
  ThreadHistory,
  ThreadTask,
  ThreadRootTask,
  assertDeviceOperationSupport,
  makeAuthSessionId,
  makeDeviceId,
  makeMessageId,
  makeOperationId,
  makeTaskId,
  makeThreadId,
  maxAttachmentBytes,
  maxDeviceCapabilities,
  maxDeviceWorkspaces,
  maxErrorMessageLength,
  maxSocketPayloadBytes,
  defaultDevicePageSize,
  maxDevicePageResponseBytes,
  maxDevicePageDevices,
  maxOverviewPageDevices,
  maxUpgradeDevices,
  maxTaskAttachments,
  maxTaskClarifications,
  maxThreadItems,
  taskDeadlinePassed,
  taskDeadlineError,
  now,
  isSettledTask,
  isTerminalTask,
  terminalTaskStatuses,
  compareVersions,
  parseVersion,
  type AttachmentDirection,
  type AttachmentName as AttachmentNameType,
  type ConnectionRole as ConnectionRoleName,
  type CreatePairingInput,
  type ExchangePairingInput,
  type CreateTaskInput,
  type InputAttachment,
  type CreateUpgradeOperationsInput,
  type OperationStatus,
  type TaskTraceEventKind,
  type ThreadId,
} from "@cohall/protocol"
import { Context, Effect, Layer, Schema, Struct } from "effect"
import { createHash, randomBytes } from "node:crypto"
import { EventEmitter } from "node:events"
import { posix } from "node:path"
import { scheduler } from "node:timers/promises"
import { Database, lockRelay } from "./database.ts"
import type { RelayConfiguration } from "./config.ts"

export class PersistenceError extends Schema.TaggedError<PersistenceError>()(
  "RelayStore.PersistenceError",
  {
    operation: Schema.String,
    message: Schema.String,
    missingRecord: Schema.optionalKey(Schema.Literals(["task", "operation"])),
  },
) {}

export class TaskProgressError extends Schema.TaggedError<TaskProgressError>()(
  "RelayStore.TaskProgressError",
  { status: Schema.Literals([403, 409, 503]), message: Schema.String },
) {}

export class TaskInputError extends Schema.TaggedError<TaskInputError>()(
  "RelayStore.TaskInputError",
  { status: Schema.Literals([403, 409, 503]), message: Schema.String },
) {}

export class BotCancellationError extends Schema.TaggedError<BotCancellationError>()(
  "RelayStore.BotCancellationError",
  { status: Schema.Literal(409), message: Schema.String },
) {}

export class InvalidPairingError extends Schema.TaggedError<InvalidPairingError>()(
  "RelayStore.InvalidPairingError",
  { message: Schema.String },
) {}

export class TaskDeadlineError extends Schema.TaggedError<TaskDeadlineError>()(
  "RelayStore.TaskDeadlineError",
  { status: Schema.Literals([400, 409]), message: Schema.String },
) {}

export class TaskRequestError extends Schema.TaggedError<TaskRequestError>()(
  "RelayStore.TaskRequestError",
  { status: Schema.Literals([409, 410]), message: Schema.String },
) {}

interface ThreadRow {
  readonly id: string
  readonly title: string
  readonly created_at: string
  readonly updated_at: string
  readonly default_device_id: string | null
}

interface MessageRow {
  readonly id: string
  readonly thread_id: string
  readonly role: string
  readonly author_name: string
  readonly content: string
  readonly created_at: string
  readonly task_id: string | null
  readonly device_id: string | null
}

interface RosterRow {
  readonly bots_json: string | null
  readonly bots_unavailable: number | null
}

interface RoutingRow extends RosterRow {
  readonly id: string
  readonly name: string
  readonly platform: string
  readonly status: string
  readonly providers_json: string
  readonly capabilities_json: string
  readonly workspaces_json: string
}

interface DeviceRow extends RoutingRow {
  readonly description: string | null
  readonly hostname: string
  readonly architecture: string
  readonly version: string
  readonly last_seen_at: string
  readonly connected_at: string | null
  readonly queued_tasks?: number
  readonly oldest_queued_at?: string | null
}

type BotHostRow = Pick<
  DeviceRow,
  "id" | "name" | "hostname" | "status" | "bots_json" | "bots_unavailable"
>

interface TaskRow {
  readonly id: string
  readonly run_id: string | null
  readonly clarifications_json: string | null
  readonly thread_id: string
  readonly prompt: string
  readonly context: string | null
  readonly provider: string
  readonly bot_id: string | null
  readonly status: string
  readonly source_device_id: string | null
  readonly requester_id: string | null
  readonly completion_seen_at: string | null
  readonly target_device_id: string
  readonly parent_task_id: string | null
  readonly workspace: string | null
  readonly provider_session_id: string | null
  readonly result: string | null
  readonly error: string | null
  readonly created_at: string
  readonly updated_at: string
  readonly started_at: string | null
  readonly completed_at: string | null
  readonly dispatched_at: string | null
  readonly expires_at: string | null
  readonly progress_note: string | null
  readonly progress_at: string | null
}

export type CancellationTarget = Pick<Task, "id" | "targetDeviceId" | "runId">

type CancellationTargetRow = Pick<TaskRow, "id" | "target_device_id" | "run_id">
type StopRow = CancellationTargetRow & Pick<TaskRow, "status" | "dispatched_at">
type CancellationRow = StopRow & Pick<TaskRow, "provider" | "started_at" | "expires_at">

const cancellationTarget = (row: CancellationTargetRow): CancellationTarget => ({
  id: TaskId.make(row.id),
  targetDeviceId: DeviceId.make(row.target_device_id),
  ...(row.run_id === null ? {} : { runId: TaskRunId.make(row.run_id) }),
})

interface InboxRow {
  readonly id: string
  readonly thread_id: string
  readonly target_device_id: string
  readonly provider: string
  readonly bot_id: string | null
  readonly status: string
  readonly prompt_preview: string
  readonly result_preview: string | null
  readonly error_preview: string | null
  readonly completed_at: string | null
  readonly input_request_json: string | null
}

type TaskSummaryRow = Pick<
  TaskRow,
  | "id"
  | "thread_id"
  | "provider"
  | "bot_id"
  | "status"
  | "target_device_id"
  | "created_at"
  | "completed_at"
  | "expires_at"
  | "progress_note"
  | "progress_at"
> &
  Pick<InboxRow, "prompt_preview"> & { readonly target_device_name: string }

interface TaskTraceEventRow {
  readonly id: number
  readonly kind: string
  readonly created_at: string
  readonly detail: string | null
}

interface DeviceOperationRow {
  readonly id: string
  readonly kind: string
  readonly status: string
  readonly target_device_id: string
  readonly requested_version: string
  readonly restart: number
  readonly result: string | null
  readonly error: string | null
  readonly created_at: string
  readonly updated_at: string
  readonly completed_at: string | null
}

interface UsageRow {
  readonly device_id: string
  readonly device_name: string
  readonly status: string
  readonly provider: string
  readonly tasks: number
}

interface PairingRow {
  readonly token_hash: string
  readonly label: string
  readonly roles_json: string
  readonly scope_json: string | null
  readonly expires_at: string
  readonly used_at: string | null
}

interface AuthSessionRow {
  readonly id: string
  readonly token_hash: string
  readonly label: string
  readonly roles_json: string
  readonly scope_json: string | null
  readonly created_at: string
  readonly expires_at: string
  readonly last_seen_at: string
  readonly bound_device_id: string | null
  readonly revoked_at: string | null
}

interface Assignment<A> {
  readonly work: A
  readonly claimed: boolean
}

export interface Interface extends Readonly<ReturnType<typeof makeService>> {}

export class Service extends Context.Service<Service, Interface>()("@cohall/RelayStore") {}

const operationError =
  (operation: string) =>
  (cause: unknown): PersistenceError =>
    new PersistenceError({
      operation,
      message: cause instanceof Error ? cause.message : String(cause),
    })

const persist = <A>(operation: string, action: () => A): Effect.Effect<A, PersistenceError> =>
  Effect.try({ try: action, catch: operationError(operation) })

const PendingTaskSchema = Schema.Struct({
  id: TaskId,
  provider: Provider,
  botId: Schema.optionalKey(BotId),
})

export type PendingTask = typeof PendingTaskSchema.Type

type PendingTaskRow = Pick<TaskRow, "id" | "provider" | "bot_id">

const decode = <S extends Schema.Top & { readonly DecodingServices: never }>(
  operation: string,
  schema: S,
  value: unknown,
): Effect.Effect<S["Type"], PersistenceError> =>
  Schema.decodeUnknownEffect(schema)(value).pipe(Effect.mapError(operationError(operation)))

const threadFromRow = (row: ThreadRow): Effect.Effect<Thread, PersistenceError> =>
  decode("RelayStore.decodeThread", Thread, {
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.default_device_id === null ? {} : { defaultDeviceId: row.default_device_id }),
  })

const decodeDeviceVersion = Schema.decodeUnknownSync(DeviceVersion)
const decodeDeviceConnection = Schema.decodeUnknownSync(DeviceConnection)
const decodeDeviceOverview = Schema.decodeUnknownSync(DeviceOverview)
const decodeMessage = Schema.decodeUnknownSync(Message)
const decodeAncestor = Schema.decodeUnknownSync(
  Schema.Struct(
    Struct.pick(Task.fields, [
      "id",
      "threadId",
      "targetDeviceId",
      "provider",
      "botId",
      "status",
      "expiresAt",
    ]),
  ),
)
const decodeTask = Schema.decodeUnknownSync(Task)
const decodeTaskStatus = Schema.decodeUnknownSync(TaskStatus)
const decodeThreadTask = Schema.decodeUnknownSync(ThreadTask)
const decodeThreadRootTask = Schema.decodeUnknownSync(ThreadRootTask)

const messageFromRow = (row: MessageRow): Message =>
  decodeMessage({
    id: row.id,
    threadId: row.thread_id,
    role: row.role === "tool" ? "agent" : row.role,
    authorName: row.author_name,
    content: row.content,
    createdAt: row.created_at,
    ...(row.task_id === null ? {} : { taskId: row.task_id }),
    ...(row.device_id === null ? {} : { deviceId: row.device_id }),
  })

const RoutingProfile = Device.mapFields(
  Struct.pick([
    "id",
    "name",
    "platform",
    "status",
    "providers",
    "bots",
    "capabilities",
    "workspaces",
  ]),
)
const decodeRoutingProfile = Schema.decodeUnknownSync(RoutingProfile)

// When a hint has no match we can visit the entire fleet. Skip labels and
// descriptions that never contribute to a routing decision.
const RoutingDevice = RoutingProfile.mapFields(({ capabilities, workspaces, ...fields }) => ({
  ...fields,
  capabilities: Schema.Array(capabilities.value.mapFields(Struct.pick(["id"]))).check(
    Schema.isMaxLength(maxDeviceCapabilities),
  ),
  workspaces: Schema.Array(workspaces.value.mapFields(Struct.pick(["path"]))).check(
    Schema.isMaxLength(maxDeviceWorkspaces),
  ),
}))
export type RoutingDevice = typeof RoutingDevice.Type & { readonly atCapacity?: boolean }
const decodeRoutingDevice = Schema.decodeUnknownSync(RoutingDevice)
const decodeRoutingOptions = Schema.decodeUnknownSync(
  RoutingDevice.mapFields(Struct.pick(["platform", "workspaces", "providers"])),
)

export type RoutingMatch = (device: RoutingDevice) => boolean
export type RoutingTool = "xcode" | "browser-session"

// A worker with a single canonical Unix root can only match an ancestor of
// the requested path. Pass other layouts to the platform-aware matcher.
const firstRootSql = "json_extract(workspaces_json, '$[0].path')"
const workspaceRootSql = `CASE
  WHEN platform = 'windows' OR json_array_length(workspaces_json) > 1
    OR instr(${firstRootSql}, '//') OR instr(${firstRootSql} || '/', '/./')
    OR instr(${firstRootSql} || '/', '/../') THEN ''
  ELSE rtrim(${firstRootSql}, '/')
END`

const routingOrder = {
  all: {
    filter: "",
    order: "CASE WHEN devices.status = 'offline' THEN last_seen_at END DESC, queue_depth,",
  },
  connected: { filter: "AND devices.status <> 'offline'", order: "" },
  // Offline queues are either full or eligible. Capacity is checked before ranking.
  offline: { filter: "AND devices.status = 'offline'", order: "last_seen_at DESC," },
}
export type RoutingAvailability = keyof typeof routingOrder

const routingFields = (row: RoutingRow) => ({
  id: row.id,
  name: row.name,
  platform: row.platform,
  status: row.status,
  providers: JSON.parse(row.providers_json) as unknown,
  capabilities: JSON.parse(row.capabilities_json) as unknown,
  workspaces: JSON.parse(row.workspaces_json) as unknown,
})

const rosterFields = (row: RosterRow) => ({
  ...(row.bots_json === null ? {} : { bots: JSON.parse(row.bots_json) as unknown }),
  ...(row.bots_unavailable === 1 ? { botsUnavailable: true } : {}),
})

const deviceFields = (row: DeviceRow) => ({
  ...routingFields(row),
  ...rosterFields(row),
  ...(row.description === null ? {} : { description: row.description }),
  hostname: row.hostname,
  architecture: row.architecture,
  version: row.version,
  lastSeenAt: row.last_seen_at,
  ...(row.connected_at === null ? {} : { connectedAt: row.connected_at }),
  ...(row.queued_tasks === undefined
    ? {}
    : {
        queue: {
          queued: row.queued_tasks,
          ...(row.oldest_queued_at === undefined || row.oldest_queued_at === null
            ? {}
            : { oldestQueuedAt: row.oldest_queued_at }),
        },
      }),
})

const deviceFromRow = (row: DeviceRow) =>
  decode("RelayStore.decodeDevice", Device, deviceFields(row))

const decodeFullDevice = Schema.decodeUnknownSync(Device)
const decodeDeviceHealth = Schema.decodeUnknownSync(DeviceHealth)
const decodeUsageDevice = Schema.decodeUnknownSync(DeviceTaskCounts)
const decodeBotHost = Schema.decodeUnknownSync(BotHost)
const decodeTargetRoster = Schema.decodeUnknownSync(
  DeviceTarget.mapFields(Struct.pick(["bots", "botsUnavailable"])),
)

interface DevicePageOptions {
  readonly limit?: number
  readonly target?: string
  readonly bots?: "omit" | "only"
  readonly targets?: ClientScope["targets"]
}

interface DevicePageBuffer<D> {
  readonly devices: D[]
  bytes: number
}

const readDevicePage = <Row, D extends Pick<Device, "id">>(
  rows: Iterable<Row>,
  limit: number,
  decodeRow: (row: Row) => D,
  page: DevicePageBuffer<D> = { devices: [], bytes: 0 },
) => {
  const { devices } = page
  const end = devices.length + limit
  const targetBytes = 2 * 1024 * 1024 - 1024
  const finish = (nextCursor?: DeviceId) => {
    const cursor = nextCursor === undefined ? {} : { nextCursor }
    if (
      page.bytes > targetBytes &&
      page.bytes + Buffer.byteLength(JSON.stringify({ devices: [], ...cursor })) >
        maxDevicePageResponseBytes
    )
      throw new Error("A device page exceeds the transfer limit")
    return { devices, ...cursor }
  }
  for (const row of rows) {
    const last = devices.at(-1)
    if (last && (devices.length === end || page.bytes >= targetBytes)) return finish(last.id)
    const device = decodeRow(row)
    const size = Buffer.byteLength(JSON.stringify(device)) + (last ? 1 : 0)
    if (last && page.bytes + size > targetBytes) return finish(last.id)
    devices.push(device)
    page.bytes += size
  }
  return finish()
}

const readBatchedPage = <Row, D extends Pick<Device, "id">>(
  operation: string,
  after: DeviceId | undefined,
  limit: number,
  rows: (after: DeviceId | undefined, limit: number) => Iterable<Row>,
  decode: (row: Row) => D,
) =>
  Effect.gen(function* () {
    const page: DevicePageBuffer<D> = { devices: [], bytes: 0 }
    let cursor = after
    for (;;) {
      const batch = Math.min(maxDevicePageDevices, limit - page.devices.length)
      const end = page.devices.length + batch
      const result = yield* persist(operation, () =>
        readDevicePage(rows(cursor, batch), batch, decode, page),
      )
      if (!result.nextCursor || page.devices.length < end || end === limit) return result
      cursor = result.nextCursor
      // Close each SQLite cursor before letting other requests run between batches.
      yield* Effect.promise(() => scheduler.yield())
    }
  })

const taskAttachmentNames = (db: Database, taskId: string): ReadonlyArray<string> =>
  db
    .query<{ readonly name: string }, [string]>(
      "SELECT name FROM task_attachments WHERE task_id = ? AND direction = 'input' ORDER BY name",
    )
    .all(taskId)
    .map((item) => item.name)

type TaskSnapshotRow = Pick<
  TaskRow,
  | "id"
  | "thread_id"
  | "provider"
  | "bot_id"
  | "status"
  | "target_device_id"
  | "expires_at"
  | "result"
  | "error"
  | "progress_note"
  | "progress_at"
  | "clarifications_json"
>

const taskCoreFields = (row: Omit<TaskSnapshotRow, "result">) => ({
  id: row.id,
  threadId: row.thread_id,
  provider: row.provider,
  ...(row.bot_id === null ? {} : { botId: row.bot_id }),
  status: row.status,
  targetDeviceId: row.target_device_id,
  ...(row.expires_at === null ? {} : { expiresAt: row.expires_at }),
  ...(row.error === null ? {} : { error: row.error }),
  ...(row.progress_note === null
    ? {}
    : { progress: { note: row.progress_note, at: row.progress_at } }),
  ...(row.clarifications_json === null
    ? {}
    : { clarifications: JSON.parse(row.clarifications_json) as unknown }),
})

type ThreadTaskRow = Omit<
  TaskRow,
  "prompt" | "context" | "result" | "requester_id" | "dispatched_at" | "completion_seen_at"
>

const threadTaskColumns = `id, run_id, clarifications_json, thread_id, provider, bot_id, status,
    source_device_id, target_device_id, parent_task_id, workspace, provider_session_id,
    error, created_at, updated_at, started_at, completed_at, expires_at, progress_note, progress_at`

const threadTaskFields = (row: ThreadTaskRow, attachments: ReadonlyArray<string>) => ({
  ...taskCoreFields(row),
  ...(row.run_id === null ? {} : { runId: row.run_id }),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  ...(row.source_device_id === null ? {} : { sourceDeviceId: row.source_device_id }),
  ...(row.parent_task_id === null ? {} : { parentTaskId: row.parent_task_id }),
  ...(row.workspace === null ? {} : { workspace: row.workspace }),
  ...(row.provider_session_id === null ? {} : { providerSessionId: row.provider_session_id }),
  ...(attachments.length === 0 ? {} : { inputAttachmentNames: attachments }),
  ...(row.started_at === null ? {} : { startedAt: row.started_at }),
  ...(row.completed_at === null ? {} : { completedAt: row.completed_at }),
})

const taskPayloadFromRow = (row: TaskRow, attachments: ReadonlyArray<string>) => ({
  ...threadTaskFields(row, attachments),
  prompt: row.prompt,
  ...(row.context === null ? {} : { context: row.context }),
  ...(row.result === null ? {} : { result: row.result }),
})

const taskFromRow = (db: Database, row: TaskRow): Effect.Effect<Task, PersistenceError> =>
  persist("RelayStore.taskAttachments", () => taskAttachmentNames(db, row.id)).pipe(
    Effect.flatMap((attachments) =>
      decode("RelayStore.decodeTask", Task, taskPayloadFromRow(row, attachments)),
    ),
  )

// SQLite's text substr stops at NUL. Bound the read in UTF-8 bytes, then count code points.
const textPrefix = (limit: number) => {
  const prefix = new RegExp(`^.{0,${limit}}`, "su")
  return {
    // SQLite can return NULL for an empty blob. Preserve the distinction between "" and NULL.
    sql: (column: "prompt" | "result" | "error") =>
      `COALESCE(CAST(substr(CAST(${column} AS BLOB), 1, ${4 * limit}) AS TEXT), ${column})`,
    read: (text: string) => (text.length <= limit ? text : (prefix.exec(text)?.[0] ?? "")),
  }
}

const threadTitleLimit = 72
const threadTitle = textPrefix(threadTitleLimit)
// Older relays recognize generated titles during cleanup by this UTF-16 prefix.
const storedTitle = (prompt: string) => prompt.slice(0, threadTitleLimit).toWellFormed()
const inboxPrompt = textPrefix(160)
const inboxResponse = textPrefix(512)

const requesterIdFor = (principal: AuthSession | "owner") =>
  principal === "owner" ? "owner" : principal.id

type InboxState = Pick<TaskRow, "requester_id" | "completion_seen_at">

export interface TaskChange {
  readonly id: TaskId
  revision?: string | null
  task?: Task
  statusFor?: (principal: AuthSession | "owner") => TaskSnapshot
}

const inboxPending = (row: InboxState, principal: AuthSession | "owner") =>
  row.requester_id === requesterIdFor(principal) && row.completion_seen_at === null

const inboxItemFromRow = (row: InboxRow): Effect.Effect<TaskInboxItem, PersistenceError> =>
  decode("RelayStore.decodeInboxItem", TaskInboxItem, {
    id: row.id,
    threadId: row.thread_id,
    targetDeviceId: row.target_device_id,
    provider: row.provider,
    ...(row.bot_id === null ? {} : { botId: row.bot_id }),
    status: row.status,
    promptPreview: inboxPrompt.read(row.prompt_preview),
    ...(row.completed_at === null ? {} : { completedAt: row.completed_at }),
    ...(row.input_request_json === null
      ? {}
      : { inputRequest: JSON.parse(row.input_request_json) as unknown }),
    ...(row.result_preview === null
      ? {}
      : { resultPreview: inboxResponse.read(row.result_preview) }),
    ...(row.error_preview === null ? {} : { errorPreview: inboxResponse.read(row.error_preview) }),
  })

const taskSummaryFromRow = (row: TaskSummaryRow): Effect.Effect<TaskSummary, PersistenceError> =>
  decode("RelayStore.decodeTaskSummary", TaskSummary, {
    ...taskCoreFields({ ...row, error: null, clarifications_json: null }),
    targetDeviceName: row.target_device_name,
    promptPreview: inboxPrompt.read(row.prompt_preview),
    createdAt: row.created_at,
    ...(row.completed_at === null ? {} : { completedAt: row.completed_at }),
  })

const operationFromRow = (
  row: DeviceOperationRow,
): Effect.Effect<DeviceOperation, PersistenceError> =>
  decode("RelayStore.decodeOperation", DeviceOperation, {
    id: row.id,
    kind: row.kind,
    status: row.status,
    targetDeviceId: row.target_device_id,
    requestedVersion: row.requested_version,
    restart: row.restart === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.result === null ? {} : { result: row.result }),
    ...(row.error === null ? {} : { error: row.error }),
    ...(row.completed_at === null ? {} : { completedAt: row.completed_at }),
  })

const taskTraceEventFromRow = (
  row: TaskTraceEventRow,
): Effect.Effect<TaskTraceEvent, PersistenceError> =>
  decode("RelayStore.decodeTaskTraceEvent", TaskTraceEvent, {
    kind: row.kind,
    at: row.created_at,
    ...(row.detail === null ? {} : { detail: row.detail }),
  })

const clientRoles: ReadonlyArray<ConnectionRole> = ["client"]
const deviceRoles: ReadonlyArray<ConnectionRole> = ["device"]
const decodeRoles = Schema.decodeUnknownSync(Schema.Array(ConnectionRole))
const rolesFromRow = (row: Pick<AuthSessionRow, "roles_json">) => {
  if (row.roles_json === '["client"]') return clientRoles
  if (row.roles_json === '["device"]') return deviceRoles
  return decodeRoles(JSON.parse(row.roles_json))
}

const decodeStoredSession = Schema.decodeUnknownSync(
  Schema.Struct({
    ...AuthSession.fields,
    scope: Schema.optionalKey(Schema.fromJsonString(ClientScope)),
  }),
  { onExcessProperty: "error" },
)

const authSessionFromRowSync = (row: AuthSessionRow): AuthSession => {
  if (row.token_hash.startsWith("restricted:") !== (row.scope_json !== null)) {
    throw new Error("Invalid client scope")
  }
  const roles = rolesFromRow(row)
  const role = roles[0]
  if (role === undefined) {
    throw new Error(`Session ${row.id} has no role`)
  }
  return decodeStoredSession({
    id: row.id,
    label: row.label,
    role,
    ...(row.scope_json === null ? {} : { scope: row.scope_json }),
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    lastSeenAt: row.last_seen_at,
    ...(row.bound_device_id === null ? {} : { deviceId: row.bound_device_id }),
    ...(row.revoked_at === null ? {} : { revokedAt: row.revoked_at }),
  })
}

const authSessionFromRow = (row: AuthSessionRow): Effect.Effect<AuthSession, PersistenceError> =>
  persist("RelayStore.decodeAuthSession", () => authSessionFromRowSync(row))

const secret = (prefix: "pair" | "session", scoped: boolean): string => {
  return `cohall_${scoped ? "restricted_" : ""}${prefix}_${randomBytes(32).toString("hex")}`
}
// Older relays only look up plain hex hashes. They must never honor a limited credential as full.
const tokenHash = (token: string): string => {
  const hash = createHash("sha256").update(token).digest("hex")
  return token.startsWith("cohall_restricted_") ? `restricted:${hash}` : hash
}

const providerName = (provider: Provider): string => {
  switch (provider) {
    case "codex":
      return "Codex"
    case "claude-code":
      return "Claude Code"
    case "opencode":
      return "OpenCode"
    case "grok-bot":
      return "Grok Bot"
  }
}

const recentWithin = <Row, A>(
  newestFirst: Iterable<Row>,
  kind: "tasks" | "messages",
  decodeRow: (row: Row) => A,
) => {
  const byteBudget = kind === "tasks" ? 768 * 1024 : 256 * 1024
  const items: Array<A> = []
  let bytes = 0
  for (const row of newestFirst) {
    if (items.length === maxThreadItems || bytes >= byteBudget) return { items, truncated: true }
    const item = decodeRow(row)
    bytes += Buffer.byteLength(JSON.stringify(item))
    // Even fully escaped, one message plus the task budget fits the client's 2 MiB limit.
    if (bytes > byteBudget && (kind === "tasks" || items.length > 0))
      return { items, truncated: true }
    items.unshift(item)
  }
  return { items, truncated: false }
}

const derivedTraceEvents = (task: typeof ThreadTask.Type): ReadonlyArray<TaskTraceEvent> => {
  const detail = "Derived from task timestamps; earlier trace events were not recorded"
  const events: Array<TaskTraceEvent> = [
    TaskTraceEvent.make({ kind: "queued", at: task.createdAt, detail }),
  ]
  if (task.startedAt !== undefined) {
    events.push(TaskTraceEvent.make({ kind: "running", at: task.startedAt, detail }))
  } else if (task.status === "assigned") {
    events.push(TaskTraceEvent.make({ kind: "assigned", at: task.updatedAt, detail }))
  }
  if (task.status === "cancelling") {
    events.push(TaskTraceEvent.make({ kind: "cancelling", at: task.updatedAt, detail }))
  }
  if (
    task.completedAt !== undefined &&
    (task.status === "completed" || task.status === "failed" || task.status === "cancelled")
  ) {
    events.push(TaskTraceEvent.make({ kind: task.status, at: task.completedAt, detail }))
  }
  return events
}

// Once a Bot request may have reached Grok Bot, only its worker can settle it.
const botRequestInFlight = (
  provider: string,
  status: string,
  started: boolean,
  dispatched: boolean,
): boolean =>
  provider === "grok-bot" &&
  status !== "needs_input" &&
  (status !== "queued" || started || dispatched)

// Clients retry a 503, so a run the worker still has can deliver its update after reconnecting.
const awaitingWorker = {
  status: 503,
  message: "The worker running this task has not reconnected yet; try again shortly",
} as const
const isInterruptedRun = (
  status: string,
  provider: string,
  startedAt: string | null | undefined,
  dispatchedAt: string | null | undefined,
): boolean =>
  (status === "queued" || status === "assigned") &&
  startedAt != null &&
  (provider === "grok-bot" || dispatchedAt != null)

// A coding provider may still be running after its connection drops.
const interruptedTaskStatus = `CASE
  WHEN provider = 'grok-bot' AND json_array_length(clarifications_json) > 0
    AND json_extract(clarifications_json, '$[#-1].answer') IS NULL THEN 'needs_input'
  ELSE 'queued' END`

const maxOutstandingTasksPerDevice = 100
const outstandingStatusesSql = "('queued', 'assigned', 'running', 'needs_input', 'cancelling')"
const pendingStatusesSql = "('queued', 'cancelling')"
const occupiedStatusesSql = "('assigned', 'running', 'cancelling')"
const deadlineStatusesSql = "('queued', 'assigned', 'running', 'needs_input')"
// The deadline index includes tasks without a deadline. Only cancellations are missing.
const outstandingRowsSql = `rowid IN (
  SELECT rowid FROM tasks INDEXED BY tasks_pending_deadline WHERE status IN ${deadlineStatusesSql}
  UNION ALL
  SELECT rowid FROM tasks INDEXED BY tasks_occupied_by_status
  WHERE status IN ${occupiedStatusesSql} AND status = 'cancelling'
)`
const terminalStatusesSql = "('completed', 'failed', 'cancelled')"
// SQLite needs the same predicate for the partial index and both inbox queries.
const unseenInboxSql = `completion_seen_at IS NULL
  AND status IN ('needs_input', 'completed', 'failed', 'cancelled')`
const activeOperationsSql = "('queued', 'assigned', 'running')"
const terminalOperationsSql = "('completed', 'failed')"
const codingProviders = Provider.literals.filter((provider) => provider !== "grok-bot")

// octet_length avoids reading entire bot rosters.
const botHostsSql = "octet_length(bots_json) > octet_length('[]') OR bots_unavailable = 1"
// SQLite otherwise scans unrelated workers in name or ID order.
const fromBotHosts = `FROM devices INDEXED BY devices_bot_hosts
  WHERE forgotten_at IS NULL AND (${botHostsSql})`
const multibyteAliases = `length(name) <> octet_length(name)
  OR length(hostname) <> octet_length(hostname)`

// SQLite NOCASE handles ASCII. Only keep aliases that JavaScript folds differently
// in the connection's temporary index, so an older relay can still edit the database.
const indexAliases = (db: Database, device: Pick<DeviceRow, "id" | "name" | "hostname">) => {
  for (const alias of [device.name, device.hostname]) {
    if (!/[\p{Changes_When_Lowercased}--\p{ASCII}]/v.test(alias)) continue
    db.query("INSERT OR IGNORE INTO unicode_aliases (alias, id) VALUES (?, ?)").run(
      alias.toLowerCase(),
      device.id,
    )
  }
}

// Keep the same slot keys as taskSlot. All coding providers share a single worker slot.
const slotColumn =
  "CASE WHEN provider = 'grok-bot' THEN 'grok-bot:' || COALESCE(bot_id, '') ELSE 'cli' END"

// A limited client can resume only its own turns, even on a thread shared with a full client.
const scopedSessionSql = (source: "task" | "input") => `
  SELECT prior.provider_session_id AS session_id FROM tasks prior
  WHERE (prior.thread_id, prior.target_device_id, prior.provider, prior.requester_id) =
    (${source === "task" ? "tasks.thread_id, tasks.target_device_id, tasks.provider, tasks.requester_id" : "?, ?, ?, ?"})
    AND prior.requester_id <> 'owner' AND prior.started_at IS NOT NULL AND prior.provider_session_id IS NOT NULL
  ORDER BY prior.updated_at DESC, prior.rowid DESC LIMIT 1`

const deviceFilter = (targets: ReadonlyArray<DeviceId> | undefined) =>
  targets === undefined
    ? { sql: "", parameters: [] }
    : {
        sql: "AND devices.id IN (SELECT value FROM json_each(?))",
        parameters: [JSON.stringify(targets)],
      }

const makeService = (
  db: Database,
  retainedTerminalTasks: RelayConfiguration["historyTaskLimit"],
) => {
  const traceChanges = new EventEmitter().setMaxListeners(0)
  const taskSettlements = new EventEmitter().setMaxListeners(0)
  const revocations = new EventEmitter().setMaxListeners(0)

  const requestHash = (input: CreateTaskInput): string => {
    const { requestId: _requestId, attachments, ...fields } = input
    const normalized = {
      ...fields,
      provider: input.provider ?? (input.botId === undefined ? "codex" : "grok-bot"),
      ...(attachments === undefined || attachments.length === 0
        ? {}
        : {
            attachments: attachments.map(({ name, data }) => [
              name,
              Buffer.from(data, "base64").toString("base64"),
            ]),
          }),
    }
    return createHash("sha256")
      .update(
        JSON.stringify(
          Object.entries(normalized).sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0,
          ),
        ),
      )
      .digest("hex")
  }

  const requestedTask = (
    input: CreateTaskInput,
    principal: AuthSession | "owner",
  ): TaskRow | null => {
    if (input.requestId === undefined) return null
    const saved = db
      .query<{ readonly input_hash: string; readonly task_id: string | null }, [string, string]>(
        "SELECT input_hash, task_id FROM task_requests WHERE requester_id = ? AND request_id = ?",
      )
      .get(requesterIdFor(principal), input.requestId.toLowerCase())
    if (saved === null) return null
    const task = saved.task_id === null ? null : queryTask(saved.task_id)
    // The original hash normalizes an omitted provider to Codex, even for a thread that inherited another provider.
    if (
      saved.input_hash !== requestHash(input) ||
      (task !== null && input.provider !== undefined && task.provider !== input.provider)
    )
      throw new TaskRequestError({
        status: 409,
        message: "Request ID was already used with different task input",
      })
    if (saved.task_id === null)
      throw new TaskRequestError({
        status: 410,
        message: "The original task is no longer retained; this request ID cannot be reused",
      })
    if (task === null) throw new Error(`Missing task ${saved.task_id} for retained request`)
    return task
  }

  const findDelegation = Effect.fn("RelayStore.findDelegation")(function* (
    input: CreateTaskInput,
    principal: AuthSession | "owner",
  ) {
    const row = yield* Effect.try({
      try: () => requestedTask(input, principal),
      catch: (cause) =>
        cause instanceof TaskRequestError
          ? cause
          : operationError("RelayStore.findDelegation")(cause),
    })
    if (row === null) return
    const task = yield* taskFromRow(db, row)
    return { task, inboxPending: isTerminalTask(task) ? inboxPending(row, principal) : undefined }
  })

  const notifyWaiters = (waiters: EventEmitter, taskId: TaskId) => {
    const shared = waiters.listenerCount(taskId) > 1 ? { id: taskId } : undefined
    waiters.emit(taskId, shared)
  }

  const recordTaskTraceEvent = (
    taskId: TaskId,
    kind: TaskTraceEventKind,
    detail: string,
    createdAt: Timestamp = now(),
  ): void => {
    db.query(
      `INSERT INTO task_trace_events (task_id, kind, created_at, detail)
       VALUES (?, ?, ?, ?)`,
    ).run(taskId, kind, createdAt, detail)
    db.query(
      `DELETE FROM task_trace_events WHERE task_id = ? AND id <= (
         SELECT id FROM task_trace_events WHERE task_id = ? ORDER BY id DESC LIMIT 1 OFFSET 1000
       )`,
    ).run(taskId, taskId)
    // Recheck the committed row after the synchronous transaction, including on rollback.
    if (traceChanges.listenerCount(taskId) > 0)
      setImmediate(() => notifyWaiters(traceChanges, taskId))
    if (
      taskSettlements.listenerCount(taskId) > 0 &&
      Schema.is(TaskStatus)(kind) &&
      isSettledTask({ status: kind })
    )
      setImmediate(() => notifyWaiters(taskSettlements, taskId))
  }

  const activeAncestors = `ancestors(id) AS (
    SELECT parent_task_id FROM tasks
    WHERE parent_task_id IS NOT NULL AND status NOT IN ${terminalStatusesSql}
    UNION
    SELECT tasks.parent_task_id FROM tasks JOIN ancestors ON tasks.id = ancestors.id
    WHERE tasks.parent_task_id IS NOT NULL
  )`

  const safeToPrune = `stale.id NOT IN (SELECT id FROM ancestors)
    AND NOT EXISTS (
      SELECT 1 FROM tasks parent WHERE parent.id = stale.parent_task_id
      AND parent.status NOT IN ${terminalStatusesSql}
    )`

  const promptPrefix = threadTitle.sql("prompt")
  const firstPromptPrefix = (threadId: string) =>
    db
      .query<{ readonly prefix: string }>(
        `SELECT ${promptPrefix} AS prefix FROM tasks WHERE thread_id = ?
         ORDER BY created_at, rowid LIMIT 1`,
      )
      .get(threadId)?.prefix

  const removeHistory = (selection: string, ...parameters: Array<string | number>) => {
    const pruned = db
      .query<{ readonly id: string; readonly thread_id: string; readonly prefix: string }>(
        `DELETE FROM tasks WHERE id IN (${selection})
         RETURNING id, thread_id, ${promptPrefix} AS prefix`,
      )
      .all(...parameters)
    // A lower history limit can remove thousands of turns from the same thread at once.
    const threads = Map.groupBy(pruned, (task) => task.thread_id)
    for (const [threadId, tasks] of threads) {
      for (const task of tasks) db.query("DELETE FROM messages WHERE task_id = ?").run(task.id)
      const removed = db
        .query(
          `DELETE FROM threads WHERE id = ?
           AND NOT EXISTS (SELECT 1 FROM tasks WHERE thread_id = threads.id)
           AND NOT EXISTS (SELECT 1 FROM messages WHERE thread_id = threads.id)`,
        )
        .run(threadId)
      if (removed.changes > 0) continue
      const title = db
        .query<Pick<ThreadRow, "title">>("SELECT title FROM threads WHERE id = ?")
        .get(threadId)?.title
      if (!tasks.some((task) => storedTitle(task.prefix) === title)) continue
      const next = firstPromptPrefix(threadId)
      db.query("UPDATE threads SET title = ? WHERE id = ?").run(
        next === undefined ? "Earlier task removed" : storedTitle(next),
        threadId,
      )
    }
    return { count: pruned.length, threadIds: threads.keys() }
  }

  interface StaleTaskCandidate {
    readonly id: string
    readonly thread_id: string
    readonly parent_task_id: string | null
    readonly provider: string
    readonly completed_at: string | null
    readonly updated_at: string
    readonly sequence: number
  }

  const resetPruneState = (): void => {
    db.query("DELETE FROM temp.deferred_prunes").run()
    db.query("DELETE FROM temp.dirty_prune_threads").run()
    db.query(
      "UPDATE temp.prune_state SET completed_at = NULL, updated_at = NULL, task_id = NULL, full_scan = 1",
    ).run()
  }

  const canPruneCandidate = (
    candidate: StaleTaskCandidate,
    watermark: {
      readonly completed_at: string
      readonly updated_at: string
      readonly task_id: string
    },
    preserveTaskId?: TaskId,
  ): boolean => {
    const activeDescendant = db
      .query(
        `WITH RECURSIVE descendants(id) AS (
           SELECT id FROM tasks WHERE parent_task_id = ?
           UNION
           SELECT child.id FROM tasks child JOIN descendants ON child.parent_task_id = descendants.id
           WHERE child.parent_task_id IS NOT NULL
         )
         SELECT 1 FROM tasks WHERE id IN (SELECT id FROM descendants)
           AND status NOT IN ${terminalStatusesSql} LIMIT 1`,
      )
      .get(candidate.id)
    if (activeDescendant !== null) return false
    if (candidate.parent_task_id !== null) {
      const activeParent = db
        .query(`SELECT 1 FROM tasks WHERE id = ? AND status NOT IN ${terminalStatusesSql}`)
        .get(candidate.parent_task_id)
      return activeParent === null
    }
    const latestRoot = db
      .query<{ readonly sequence: number }>(
        `SELECT rowid AS sequence FROM tasks
         WHERE thread_id = ? AND provider = ? AND parent_task_id IS NULL
         ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .get(candidate.thread_id, candidate.provider)
    if (latestRoot?.sequence !== candidate.sequence) return true
    const retainedInThread = db
      .query(
        `SELECT 1 FROM tasks AS retained
         WHERE retained.thread_id = ?
           AND (
             retained.status NOT IN ${terminalStatusesSql}
             OR (? IS NOT NULL AND retained.id = ?)
             OR retained.completed_at IS NULL
             OR (retained.completed_at, retained.updated_at, retained.id) > (?, ?, ?)
           )
         LIMIT 1`,
      )
      .get(
        candidate.thread_id,
        preserveTaskId ?? null,
        preserveTaskId ?? null,
        watermark.completed_at,
        watermark.updated_at,
        watermark.task_id,
      )
    return retainedInThread === null
  }

  const pruneTerminalHistory = (preserveTaskId?: TaskId): void => {
    if (retainedTerminalTasks === "unlimited") return
    const total =
      db.query<{ readonly total: number }>("SELECT total FROM terminal_tasks_count").get()?.total ??
      0
    const excess = Math.max(0, total - retainedTerminalTasks)
    const state =
      excess === 0
        ? undefined
        : db
            .query<{
              readonly completed_at: string | null
              readonly updated_at: string | null
              readonly task_id: string | null
              readonly full_scan: number
            }>("SELECT completed_at, updated_at, task_id, full_scan FROM temp.prune_state")
            .get()

    if (
      excess > 0 &&
      state !== undefined &&
      state !== null &&
      state.full_scan === 0 &&
      state.completed_at !== null &&
      state.updated_at !== null &&
      state.task_id !== null
    ) {
      const deferredCount =
        db
          .query<{ readonly count: number }>("SELECT COUNT(*) AS count FROM temp.deferred_prunes")
          .get()?.count ?? 0
      if (deferredCount > 0 && excess >= deferredCount) {
        const newCount = excess - deferredCount
        const newRows =
          newCount === 0
            ? []
            : db
                .query<StaleTaskCandidate>(
                  `SELECT id, thread_id, parent_task_id, provider, completed_at, updated_at, rowid AS sequence
                   FROM tasks INDEXED BY tasks_terminal_history
                   WHERE status IN ${terminalStatusesSql}
                     AND (completed_at, updated_at, id) > (?, ?, ?)
                   ORDER BY completed_at, updated_at, id
                   LIMIT ?`,
                )
                .all(state.completed_at, state.updated_at, state.task_id, newCount)
        const incrementalValid =
          newRows.length === newCount &&
          newRows.every(
            (row) =>
              row.completed_at !== null &&
              (preserveTaskId === undefined || row.id !== preserveTaskId),
          )
        if (incrementalValid) {
          const lastNew = newRows.at(-1)
          const watermark =
            lastNew !== undefined && lastNew.completed_at !== null
              ? {
                  completed_at: lastNew.completed_at,
                  updated_at: lastNew.updated_at,
                  task_id: lastNew.id,
                }
              : {
                  completed_at: state.completed_at,
                  updated_at: state.updated_at,
                  task_id: state.task_id,
                }
          for (const row of newRows) {
            db.query(
              `INSERT OR IGNORE INTO temp.dirty_prune_threads (thread_id)
               SELECT ? WHERE EXISTS (SELECT 1 FROM temp.deferred_prunes WHERE thread_id = ?)`,
            ).run(row.thread_id, row.thread_id)
          }
          const hasDirtyThreads =
            db.query("SELECT 1 FROM temp.dirty_prune_threads LIMIT 1").get() !== null
          const recheckRows = !hasDirtyThreads
            ? []
            : db
                .query<StaleTaskCandidate>(
                  `SELECT tasks.id, tasks.thread_id, tasks.parent_task_id, tasks.provider,
                          tasks.completed_at, tasks.updated_at, tasks.rowid AS sequence
                   FROM temp.dirty_prune_threads
                   CROSS JOIN temp.deferred_prunes
                     ON temp.deferred_prunes.thread_id = temp.dirty_prune_threads.thread_id
                   JOIN tasks ON tasks.id = temp.deferred_prunes.id`,
                )
                .all()
          const toDelete: Array<string> = []
          const toDefer: Array<{ readonly id: string; readonly thread_id: string }> = []
          for (const candidate of recheckRows) {
            if (canPruneCandidate(candidate, watermark, preserveTaskId)) toDelete.push(candidate.id)
          }
          for (const candidate of newRows) {
            if (canPruneCandidate(candidate, watermark, preserveTaskId)) toDelete.push(candidate.id)
            else toDefer.push({ id: candidate.id, thread_id: candidate.thread_id })
          }
          if (toDelete.length > 0) {
            removeHistory("SELECT value FROM json_each(?)", JSON.stringify(toDelete))
          }
          for (const row of toDefer) {
            db.query(
              "INSERT OR REPLACE INTO temp.deferred_prunes (id, thread_id) VALUES (?, ?)",
            ).run(row.id, row.thread_id)
          }
          db.query("DELETE FROM temp.dirty_prune_threads").run()
          const remainingDeferred = db.query("SELECT 1 FROM temp.deferred_prunes LIMIT 1").get()
          if (remainingDeferred === null) {
            resetPruneState()
          } else {
            db.query(
              "UPDATE temp.prune_state SET completed_at = ?, updated_at = ?, task_id = ?, full_scan = 0",
            ).run(watermark.completed_at, watermark.updated_at, watermark.task_id)
          }
          return
        }
      }
    }

    const exclusion = preserveTaskId === undefined ? "" : "AND id <> ?"
    const parameters =
      preserveTaskId === undefined
        ? [retainedTerminalTasks]
        : [preserveTaskId, retainedTerminalTasks]
    removeHistory(
      `WITH RECURSIVE ${activeAncestors}, stale AS MATERIALIZED (
         SELECT id, thread_id, parent_task_id, provider, rowid AS sequence FROM tasks
         WHERE status IN ${terminalStatusesSql} ${exclusion}
         ORDER BY completed_at, updated_at, id
         LIMIT (SELECT MAX(0, total - ?) FROM terminal_tasks_count)
       )
       SELECT id FROM stale
       WHERE ${safeToPrune}
         AND (
           parent_task_id IS NOT NULL
           OR sequence <> (
             SELECT rowid FROM tasks
             WHERE tasks.thread_id = stale.thread_id AND tasks.provider = stale.provider
               AND tasks.parent_task_id IS NULL
             ORDER BY created_at DESC, rowid DESC LIMIT 1
           )
           -- Keep the latest turn per provider only while the thread has other retained work.
           OR NOT EXISTS (
             SELECT 1 FROM tasks AS retained
             WHERE retained.thread_id = stale.thread_id
               AND (retained.id NOT IN (SELECT id FROM stale)
                 OR retained.id IN (SELECT id FROM ancestors))
           )
         )`,
      ...parameters,
    )

    const remainingTotal =
      db.query<{ readonly total: number }>("SELECT total FROM terminal_tasks_count").get()?.total ??
      0
    const remainingExcess = Math.max(0, remainingTotal - retainedTerminalTasks)
    if (remainingExcess === 0) {
      if (state?.full_scan === 0) resetPruneState()
      return
    }
    const crossThread = db
      .query(
        `SELECT 1 FROM tasks child JOIN tasks parent ON parent.id = child.parent_task_id
         WHERE child.parent_task_id IS NOT NULL
           AND child.status NOT IN ${terminalStatusesSql}
           AND child.thread_id <> parent.thread_id
         LIMIT 1`,
      )
      .get()
    if (crossThread !== null) {
      resetPruneState()
      return
    }
    const surviving = db
      .query<{
        readonly id: string
        readonly thread_id: string
        readonly completed_at: string | null
        readonly updated_at: string
      }>(
        `SELECT id, thread_id, completed_at, updated_at FROM tasks INDEXED BY tasks_terminal_history
         WHERE status IN ${terminalStatusesSql} ${exclusion}
         ORDER BY completed_at, updated_at, id
         LIMIT ?`,
      )
      .all(
        ...(preserveTaskId === undefined ? [remainingExcess] : [preserveTaskId, remainingExcess]),
      )
    const last = surviving.at(-1)
    if (
      surviving.length !== remainingExcess ||
      last === undefined ||
      surviving.some((row) => row.completed_at === null) ||
      last.completed_at === null
    ) {
      resetPruneState()
      return
    }
    if (preserveTaskId !== undefined) {
      const preservedBehind = db
        .query(
          `SELECT 1 FROM tasks WHERE id = ?
           AND (completed_at IS NULL OR (completed_at, updated_at, id) <= (?, ?, ?))`,
        )
        .get(preserveTaskId, last.completed_at, last.updated_at, last.id)
      if (preservedBehind !== null) {
        resetPruneState()
        return
      }
    }
    db.query("DELETE FROM temp.deferred_prunes").run()
    db.query("DELETE FROM temp.dirty_prune_threads").run()
    const insertDeferred = db.query(
      "INSERT INTO temp.deferred_prunes (id, thread_id) VALUES (?, ?)",
    )
    for (const row of surviving) insertDeferred.run(row.id, row.thread_id)
    db.query(
      "UPDATE temp.prune_state SET completed_at = ?, updated_at = ?, task_id = ?, full_scan = 0",
    ).run(last.completed_at, last.updated_at, last.id)
  }

  const pruneExpiredHistory = Effect.fn("RelayStore.pruneExpiredHistory")(function* (days: number) {
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString()
    // Deleting a task also removes its files. Limit how long each write blocks requests.
    const batchSize = 16
    const batch = db.transaction(() => {
      const removed = removeHistory(
        `WITH RECURSIVE ${activeAncestors}
           SELECT id FROM tasks AS stale WHERE status IN ${terminalStatusesSql}
           AND completed_at <= ? AND ${safeToPrune}
           ORDER BY completed_at, updated_at, id LIMIT ?`,
        cutoff,
        batchSize,
      )
      for (const threadId of removed.threadIds) {
        db.query(
          `DELETE FROM provider_sessions WHERE thread_id = ? AND NOT EXISTS (
               SELECT 1 FROM tasks WHERE thread_id = provider_sessions.thread_id
               AND target_device_id = provider_sessions.device_id AND provider = provider_sessions.provider
               AND parent_task_id IS NULL
             )`,
        ).run(threadId)
      }
      if (removed.count > 0) resetPruneState()
      return removed.count === batchSize
    })
    while (yield* persist("RelayStore.pruneExpiredHistory", batch)) {
      yield* Effect.promise(() => scheduler.yield())
    }
  })

  const pruneTerminalOperations = (preserveOperationId?: OperationId): void => {
    const limit = retainedTerminalTasks === "unlimited" ? 1_000 : retainedTerminalTasks
    const exclusion = preserveOperationId === undefined ? "" : "AND id <> ?"
    const parameters = preserveOperationId === undefined ? [limit] : [preserveOperationId, limit]
    db.query(
      `DELETE FROM device_operations
       WHERE id IN (
         SELECT id FROM device_operations
         WHERE status IN ${terminalOperationsSql} ${exclusion}
         ORDER BY completed_at, updated_at, id
         LIMIT (SELECT MAX(0, total - ?) FROM terminal_device_operations_count)
       )`,
    ).run(...parameters)
  }

  const queryTask = (taskId: string): TaskRow | null =>
    db.query<TaskRow, [string]>("SELECT * FROM tasks WHERE id = ?").get(taskId)

  const inboxColumns = `id, thread_id, target_device_id, provider, bot_id, status,
    ${inboxPrompt.sql("prompt")} AS prompt_preview,
    ${inboxResponse.sql("result")} AS result_preview,
    ${inboxResponse.sql("error")} AS error_preview,
    CASE WHEN status = 'needs_input' THEN NULL ELSE COALESCE(completed_at, updated_at) END AS completed_at,
    CASE WHEN status = 'needs_input' THEN json_extract(clarifications_json, '$[#-1]') END AS input_request_json`

  const queryOperation = (operationId: OperationId): DeviceOperationRow | null =>
    db
      .query<DeviceOperationRow, [string]>("SELECT * FROM device_operations WHERE id = ?")
      .get(operationId)

  const unknownTask = (taskId: TaskId) =>
    new PersistenceError({
      operation: "RelayStore.getTask",
      message: `Unknown task ${taskId}`,
      missingRecord: "task",
    })

  const requireOwnTask = Effect.fn("RelayStore.requireOwnTask")(function* (
    taskId: TaskId,
    requester: AuthSessionId,
  ) {
    const owned = yield* persist("RelayStore.requireOwnTask", () =>
      db.query("SELECT 1 FROM tasks WHERE id = ? AND requester_id = ?").get(taskId, requester),
    )
    if (owned === null) return yield* unknownTask(taskId)
  })

  const checkDelegation = Effect.fn("RelayStore.checkDelegation")(function* (
    input: CreateTaskInput,
    client: AuthSession,
  ) {
    const { parentTaskId, threadId } = input
    if (parentTaskId !== undefined) {
      const parent = yield* persist("RelayStore.checkDelegation.parent", () =>
        db
          .query(
            // A started turn is queued again while its worker reconnects, but its agent keeps working.
            `SELECT 1 FROM tasks WHERE id = ? AND (requester_id = ? OR (target_device_id = ? AND (
               status = 'running' OR (status IN ('queued', 'assigned')
                 AND started_at IS NOT NULL AND dispatched_at IS NOT NULL))))`,
          )
          .get(parentTaskId, client.id, client.deviceId ?? null),
      )
      if (parent === null) return yield* unknownTask(parentTaskId)
    } else if (threadId !== undefined) {
      // A membership lookup can scan every child before it finds a top-level turn.
      const root = yield* persist("RelayStore.checkDelegation.root", () =>
        db
          .query(
            `SELECT 1 FROM tasks INDEXED BY tasks_requester_root_provider
             WHERE thread_id = ? AND requester_id = ? AND parent_task_id IS NULL LIMIT 1`,
          )
          .get(threadId, client.id),
      )
      if (root === null)
        return yield* new PersistenceError({
          operation: "RelayStore.checkDelegation.root",
          message: `Unknown thread ${threadId}`,
        })
    }
  })

  const getTask = Effect.fn("RelayStore.getTask")(function* (key: TaskId | TaskChange) {
    if (typeof key !== "string" && key.task) return key.task
    const taskId = typeof key === "string" ? key : key.id
    const row = yield* persist("RelayStore.getTask", () => queryTask(taskId))
    if (row === null) return yield* unknownTask(taskId)
    const task = yield* taskFromRow(db, row)
    if (typeof key !== "string" && isTerminalTask(task)) key.task = task
    return task
  })

  const getTaskTurn = Effect.fn("RelayStore.getTaskTurn")(function* (taskId: TaskId) {
    const row = yield* persist("RelayStore.getTaskTurn", () =>
      db
        .query<Pick<TaskRow, "run_id">, [string]>("SELECT run_id FROM tasks WHERE id = ?")
        .get(taskId),
    )
    if (row === null) return yield* unknownTask(taskId)
    return yield* decode("RelayStore.decodeTaskTurn", TaskTurn, {
      id: taskId,
      ...(row.run_id === null ? {} : { runId: row.run_id }),
    })
  })

  const getTaskStatus = Effect.fn("RelayStore.getTaskStatus")(function* (
    key: TaskId | TaskChange,
    principal: AuthSession | "owner",
  ) {
    if (typeof key !== "string" && key.statusFor) return key.statusFor(principal)
    const taskId = typeof key === "string" ? key : key.id
    const row = yield* persist("RelayStore.getTaskStatus", () =>
      db
        .query<TaskSnapshotRow & InboxState, [string]>(
          `SELECT id, thread_id, provider, bot_id, status, target_device_id, expires_at,
                result, error, progress_note, progress_at,
                requester_id, completion_seen_at,
                CASE WHEN status = 'needs_input' THEN json_array(json_extract(clarifications_json, '$[#-1]')) END AS clarifications_json
           FROM tasks WHERE id = ?`,
        )
        .get(taskId),
    )
    if (row === null) return yield* unknownTask(taskId)
    const task = yield* decode("RelayStore.decodeTaskStatus", TaskSnapshot, {
      ...taskCoreFields(row),
      ...(row.result === null ? {} : { result: row.result }),
    })
    if (!isTerminalTask(task)) return task
    if (typeof key === "string") return { ...task, inboxPending: inboxPending(row, principal) }
    // Hold these two views only for requests woken by this event. Later waits must see receipts.
    const unread = { ...task, inboxPending: true }
    const read = { ...task, inboxPending: false }
    key.statusFor = (caller) => (inboxPending(row, caller) ? unread : read)
    return key.statusFor(principal)
  })

  // Older relays could prune a link in the chain. UNION also bounds cycles.
  const taskAncestors = (parentId: TaskId) =>
    persist("RelayStore.taskAncestors", () =>
      db
        .query<Record<string, unknown>, [string]>(
          `WITH RECURSIVE ancestors(id) AS (
           VALUES (?)
           UNION
           SELECT tasks.parent_task_id FROM tasks JOIN ancestors ON tasks.id = ancestors.id
           WHERE tasks.parent_task_id IS NOT NULL
         )
         SELECT tasks.id, thread_id AS threadId, target_device_id AS targetDeviceId,
                provider, bot_id AS botId, status, expires_at AS expiresAt
         FROM ancestors JOIN tasks ON tasks.id = ancestors.id`,
        )
        .all(parentId)
        .map(({ botId, expiresAt, ...row }) =>
          decodeAncestor({
            ...row,
            ...(botId === null ? {} : { botId }),
            ...(expiresAt === null ? {} : { expiresAt }),
          }),
        ),
    )

  const getTaskTarget = Effect.fn("RelayStore.getTaskTarget")(function* (taskId: TaskId) {
    const row = yield* persist("RelayStore.getTaskTarget", () =>
      db
        .query<
          Pick<
            TaskRow,
            "target_device_id" | "status" | "provider" | "started_at" | "dispatched_at" | "run_id"
          >,
          [string]
        >(
          "SELECT target_device_id, status, provider, started_at, dispatched_at, run_id FROM tasks WHERE id = ?",
        )
        .get(taskId),
    )
    if (row === null) return yield* unknownTask(taskId)
    return {
      targetDeviceId: yield* decode("RelayStore.decodeTaskTarget", DeviceId, row.target_device_id),
      runId: row.run_id ?? undefined,
      interrupted: isInterruptedRun(row.status, row.provider, row.started_at, row.dispatched_at),
    }
  })

  // Progress can change twice in one millisecond, without appending a lifecycle event.
  const traceRevision = (eventId?: number | null, at?: string | null, note?: string | null) =>
    createHash("sha256")
      .update(JSON.stringify([eventId, at, note]))
      .digest("hex")

  const readTraceRevision = (taskId: TaskId) => {
    const row = db
      .query<
        Pick<TaskRow, "progress_at" | "progress_note"> & {
          status: TaskStatus
          event_id: number | null
        }
      >(
        `SELECT status, progress_at, progress_note,
           (SELECT MAX(id) FROM task_trace_events WHERE task_id = tasks.id) AS event_id
         FROM tasks WHERE id = ?`,
      )
      .get(taskId)
    return row === null || terminalTaskStatuses.has(row.status)
      ? null
      : traceRevision(row.event_id, row.progress_at, row.progress_note)
  }

  const awaitTaskChange = (
    taskId: TaskId,
    seconds: number,
    signal: AbortSignal,
    after?: string,
    session?: AuthSession,
  ) =>
    Effect.callback<TaskChange | undefined>((resume) => {
      const changes = after === undefined ? taskSettlements : traceChanges
      const abort = () => finish()
      const deviceKey = session?.deviceId === undefined ? undefined : `device:${session.deviceId}`
      // Effect runs the returned cleanup only when the wait is interrupted, not when it finishes.
      const stopListening = () => {
        changes.off(taskId, check)
        signal.removeEventListener("abort", abort)
        if (session) revocations.off(session.id, abort)
        if (deviceKey) revocations.off(deviceKey, abort)
      }
      const finish = (change?: TaskChange) => {
        stopListening()
        resume(Effect.succeed(change))
      }
      const check = (change?: TaskChange) => {
        try {
          if (after !== undefined) {
            let revision = change?.revision
            if (revision === undefined) {
              revision = readTraceRevision(taskId)
              if (change) change.revision = revision
            }
            if (revision !== after) finish(change)
            return
          }
          const task = db
            .query<Pick<Task, "status">, [string]>("SELECT status FROM tasks WHERE id = ?")
            .get(taskId)
          if (task === null || isSettledTask(task)) finish(change)
        } catch {
          // The caller reads the task next and reports the storage failure.
          finish()
        }
      }
      changes.on(taskId, check)
      signal.addEventListener("abort", abort, { once: true })
      if (session) revocations.on(session.id, abort)
      if (deviceKey) revocations.on(deviceKey, abort)
      if (signal.aborted) finish()
      else check()
      return Effect.sync(stopListening)
    }).pipe(Effect.timeoutOption(seconds * 1_000))

  const listAttachments = Effect.fn("RelayStore.listAttachments")(function* (
    taskId: TaskId,
  ): Effect.fn.Return<ReadonlyArray<TaskAttachment>, PersistenceError> {
    const rows = yield* persist("RelayStore.listAttachments", () =>
      db
        .query<
          { readonly name: string; readonly direction: string; readonly bytes: number },
          [string]
        >(
          "SELECT name, direction, length(data) AS bytes FROM task_attachments WHERE task_id = ? ORDER BY direction, name",
        )
        .all(taskId),
    )
    if (rows.length === 0) yield* getTaskTarget(taskId)
    return yield* Effect.forEach(rows, (row) =>
      decode("RelayStore.decodeAttachment", TaskAttachment, row),
    )
  })

  const readAttachment = Effect.fn("RelayStore.readAttachment")(function* (
    taskId: TaskId,
    name: AttachmentNameType,
    direction?: AttachmentDirection,
  ) {
    const row = yield* persist("RelayStore.readAttachment", () =>
      direction === undefined
        ? db
            .query<{ readonly data: Uint8Array }, [string, string]>(
              "SELECT data FROM task_attachments WHERE task_id = ? AND name = ? ORDER BY direction DESC LIMIT 1",
            )
            .get(taskId, name)
        : db
            .query<{ readonly data: Uint8Array }, [string, string, string]>(
              "SELECT data FROM task_attachments WHERE task_id = ? AND name = ? AND direction = ?",
            )
            .get(taskId, name, direction),
    )
    if (row === null) {
      yield* getTaskTarget(taskId)
      return yield* new PersistenceError({
        operation: "RelayStore.readAttachment",
        message: `Unknown attachment ${name}`,
      })
    }
    return new Uint8Array(row.data.buffer, row.data.byteOffset, row.data.byteLength)
  })

  const inboxFor = Effect.fn("RelayStore.inboxFor")(function* (
    principal: AuthSession | "owner",
    after?: TaskCursor,
  ): Effect.fn.Return<TaskInbox, PersistenceError> {
    const rows = yield* persist("RelayStore.inboxFor", () => {
      const time = "COALESCE(completed_at, updated_at)"
      const parameters: Array<string> = [requesterIdFor(principal)]
      let range = ""
      if (after !== undefined) {
        // SQLite needs the explicit time bound to seek into the expression index.
        const separator = after.indexOf("_")
        const at = after.slice(0, separator)
        range = `AND ${time} <= ? AND (${time}, id) < (?, ?)`
        parameters.push(at, at, after.slice(separator + 1))
      }
      return db
        .query<InboxRow & { readonly inbox_at: string }>(
          `SELECT ${inboxColumns}, ${time} AS inbox_at FROM tasks
             WHERE requester_id = ? AND ${unseenInboxSql} ${range}
             ORDER BY ${time} DESC, id DESC LIMIT ${inboxPageSize + 1}`,
        )
        .all(...parameters)
    })
    const last = rows.length > inboxPageSize ? rows[inboxPageSize - 1] : undefined
    return TaskInbox.make({
      items: yield* Effect.forEach(rows.slice(0, inboxPageSize), inboxItemFromRow),
      hasMore: last !== undefined,
      ...(last === undefined ? {} : { nextCursor: TaskCursor.make(`${last.inbox_at}_${last.id}`) }),
    })
  })

  const listTasks = Effect.fn("RelayStore.listTasks")(function* (
    principal: AuthSession | "owner",
    options: { readonly active: boolean; readonly after?: TaskCursor | undefined },
  ): Effect.fn.Return<TaskList, PersistenceError> {
    const { active, after } = options
    const rows = yield* persist("RelayStore.listTasks", () => {
      const parameters: Array<string> = [requesterIdFor(principal)]
      let range = ""
      if (after !== undefined) {
        const separator = after.indexOf("_")
        range = "AND (created_at, id) < (?, ?)"
        parameters.push(after.slice(0, separator), after.slice(separator + 1))
      }
      // Without the hint SQLite prefers the covering index and checks every finished task.
      return db
        .query<TaskSummaryRow, Array<string>>(
          `SELECT tasks.id, thread_id, provider, bot_id, tasks.status, target_device_id,
                  devices.name AS target_device_name, ${inboxPrompt.sql("prompt")} AS prompt_preview,
                  created_at, completed_at, expires_at, progress_note, progress_at
           FROM tasks JOIN devices ON devices.id = target_device_id
           WHERE tasks.id IN (
             SELECT id FROM tasks ${active ? "INDEXED BY tasks_requester_active" : ""}
             WHERE requester_id = ? ${range}
               ${active ? `AND status NOT IN ${terminalStatusesSql}` : ""}
             ORDER BY created_at DESC, id DESC LIMIT ${taskPageSize + 1}
           )
           ORDER BY created_at DESC, tasks.id DESC`,
        )
        .all(...parameters)
    })
    const last = rows.length > taskPageSize ? rows[taskPageSize - 1] : undefined
    return TaskList.make({
      items: yield* Effect.forEach(rows.slice(0, taskPageSize), taskSummaryFromRow),
      hasMore: last !== undefined,
      ...(last === undefined
        ? {}
        : { nextCursor: TaskCursor.make(`${last.created_at}_${last.id}`) }),
    })
  })

  // Subtract only successful writes outside the device overview from total_changes().
  // Count them in the same synchronous step so a watch never misses the next status change.
  let nonOverviewUpdates = 0
  const writeTaskMetadata = (operation: string, write: () => { readonly changes: number }) =>
    persist(operation, () => {
      const { changes } = write()
      nonOverviewUpdates += changes
      return changes
    })

  const acknowledgeCompletion = Effect.fn("RelayStore.acknowledgeCompletion")(function* (
    taskId: TaskId,
    principal: AuthSession | "owner",
    view: "item" | "receipt" = "item",
  ) {
    const columns = view === "receipt" ? "status" : inboxColumns
    const row = yield* persist("RelayStore.acknowledgeCompletion.read", () =>
      db
        .query<InboxRow | Pick<InboxRow, "status">, [string, string]>(
          `SELECT ${columns} FROM tasks WHERE id = ? AND requester_id = ?`,
        )
        .get(taskId, requesterIdFor(principal)),
    )
    if (row === null) {
      return yield* new PersistenceError({
        operation: "RelayStore.acknowledgeCompletion",
        message: `Unknown inbox task ${taskId}`,
      })
    }
    if (row.status !== "completed" && row.status !== "failed" && row.status !== "cancelled") {
      return yield* new TaskInputError({
        status: 409,
        message:
          row.status === "needs_input"
            ? `Task ${taskId} is waiting for an answer; answer or cancel it instead of acknowledging it`
            : `Task ${taskId} has not finished; acknowledge it after it completes`,
      })
    }
    yield* writeTaskMetadata("RelayStore.acknowledgeCompletion.write", () =>
      db
        .query(
          "UPDATE tasks SET completion_seen_at = ? WHERE id = ? AND completion_seen_at IS NULL",
        )
        .run(now(), taskId),
    )
    if ("prompt_preview" in row) return yield* inboxItemFromRow(row)
    return { id: taskId, status: row.status }
  })

  const clearInbox = Effect.fn("RelayStore.clearInbox")(function* (
    principal: AuthSession | "owner",
  ) {
    const cleared = yield* writeTaskMetadata("RelayStore.clearInbox", () =>
      db
        .query(
          `UPDATE tasks SET completion_seen_at = ?
           WHERE requester_id = ? AND ${unseenInboxSql} AND status <> 'needs_input'`,
        )
        .run(now(), requesterIdFor(principal)),
    )
    return ClearedInbox.make({ cleared })
  })

  const deviceColumnsWithoutBots = `id, name, description, hostname, platform, architecture, status,
    version, last_seen_at, providers_json, workspaces_json, bots_unavailable, NULL AS bots_json`

  const deviceColumns = (omitBots = false) =>
    omitBots ? `${deviceColumnsWithoutBots}, connected_at, capabilities_json` : "devices.*"

  const traceTask = Effect.fn("RelayStore.traceTask")(function* (
    taskId: TaskId,
    options?: { readonly includeRevision: boolean; readonly omitBots: boolean },
  ): Effect.fn.Return<TaskTrace, PersistenceError> {
    // Read without yielding so a transition cannot pair an old status with a new revision.
    const snapshot = yield* persist("RelayStore.traceTask", () => {
      const row = db
        .query<ThreadTaskRow, [string]>(`SELECT ${threadTaskColumns} FROM tasks WHERE id = ?`)
        .get(taskId)
      if (row === null) return null
      const columns = deviceColumns(options?.omitBots)
      const deviceRow = db
        .query<DeviceRow, [string]>(`SELECT ${columns} FROM devices WHERE id = ?`)
        .get(row.target_device_id)
      const eventRows = db
        .query<TaskTraceEventRow, [string]>(
          `SELECT * FROM (
             SELECT id, kind, created_at, detail FROM task_trace_events
             WHERE task_id = ? ORDER BY id DESC LIMIT 101
           ) ORDER BY id`,
        )
        .all(taskId)
      return { row, deviceRow, eventRows }
    })
    if (snapshot === null) return yield* unknownTask(taskId)
    const { row, deviceRow, eventRows } = snapshot
    const task = yield* decode("RelayStore.decodeThreadTask", ThreadTask, threadTaskFields(row, []))
    if (deviceRow === null) {
      return yield* Effect.fail(
        new PersistenceError({
          operation: "RelayStore.traceTask.device",
          message: `Unknown target device ${task.targetDeviceId}`,
        }),
      )
    }
    const targetDevice = yield* deviceFromRow(deviceRow)
    const selectedRows = eventRows.slice(-100)
    const recordedEvents = yield* Effect.forEach(selectedRows, taskTraceEventFromRow)
    const events = recordedEvents.length === 0 ? derivedTraceEvents(task) : recordedEvents
    return TaskTrace.make({
      taskId: task.id,
      ...(options?.includeRevision
        ? { revision: traceRevision(eventRows.at(-1)?.id, task.progress?.at, task.progress?.note) }
        : {}),
      threadId: task.threadId,
      status: task.status,
      provider: task.provider,
      ...(task.botId === undefined ? {} : { botId: task.botId }),
      targetDevice,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
      events,
      truncated:
        eventRows.length > 100 ||
        recordedEvents.length === 0 ||
        recordedEvents[0]?.kind !== "queued",
      ...(task.sourceDeviceId === undefined ? {} : { sourceDeviceId: task.sourceDeviceId }),
      ...(task.parentTaskId === undefined ? {} : { parentTaskId: task.parentTaskId }),
      ...(task.workspace === undefined ? {} : { workspace: task.workspace }),
      ...(task.startedAt === undefined ? {} : { startedAt: task.startedAt }),
      ...(task.completedAt === undefined ? {} : { completedAt: task.completedAt }),
      ...(task.expiresAt === undefined ? {} : { expiresAt: task.expiresAt }),
      ...(task.error === undefined ? {} : { error: task.error }),
      ...(task.progress === undefined ? {} : { progress: task.progress }),
      ...(task.clarifications === undefined ? {} : { clarifications: task.clarifications }),
    })
  })

  const routingColumns = `id, name, platform, providers_json, capabilities_json,
    CASE WHEN ? THEN workspaces_json ELSE '[]' END AS workspaces_json`
  const noRoster = "NULL AS bots_json, NULL AS bots_unavailable"

  const routingDevice = (row: RoutingRow, botId?: BotId) => {
    const device = decodeRoutingProfile(routingFields(row))
    if (botId === undefined) return device
    const { bots } = targetRoster(device.id, row)
    return bots === undefined ? device : { ...device, bots }
  }

  // An explicit destination needs no workspace scoring. Only bot selection needs its roster.
  const findRoutingDevice = (id: DeviceId, botId?: BotId) =>
    persist("RelayStore.findRoutingDevice", () => {
      if (botId !== undefined) refreshTargets()
      const roster =
        botId !== undefined && !targetRosters.has(id) ? "bots_json, bots_unavailable" : noRoster
      const row = db
        .query<RoutingRow, [number, string]>(
          `SELECT ${routingColumns}, status, ${roster}
           FROM devices WHERE id = ? AND forgotten_at IS NULL`,
        )
        .get(0, id)
      return row === null ? undefined : routingDevice(row, botId)
    })

  // A registration or connection change can introduce a tool into either group.
  const routingTools = new Map<
    `${RoutingAvailability}:${Provider}:${RoutingTool}`,
    ReadonlyArray<DeviceId> | null
  >()

  const toolTargets = (
    provider: Provider,
    state: "connected" | "offline",
    tools: ReadonlyArray<RoutingTool>,
  ) =>
    persist("RelayStore.toolTargets", () => {
      const available: RoutingTool[] = []
      const candidates: DeviceId[] = []
      const common: RoutingTool[] = []
      for (const tool of tools) {
        const key = `${state}:${provider}:${tool}` as const
        let ids = routingTools.get(key)
        if (ids === undefined) {
          // A common tool can match the entire fleet. Keep the ordered scan for
          // those searches so the first idle worker can win without a sort.
          const index =
            state === "connected"
              ? "INDEXED BY devices_connected_routing"
              : "INDEXED BY devices_offline_routing"
          const rows = db
            .query<{ id: string }>(
              `SELECT id FROM devices ${index}
               WHERE forgotten_at IS NULL ${routingOrder[state].filter}
               AND EXISTS (SELECT 1 FROM json_each(providers_json) WHERE value = ?)
               AND EXISTS (SELECT 1 FROM json_each(capabilities_json)
                           WHERE json_extract(value, '$.id') = ?)
               LIMIT ${maxDevicePageDevices + 1}`,
            )
            .all(provider, tool)
          ids = rows.length > maxDevicePageDevices ? null : rows.map(({ id }) => DeviceId.make(id))
          routingTools.set(key, ids)
        }
        if (ids?.length === 0) continue
        available.push(tool)
        if (ids === null) common.push(tool)
        else candidates.push(...ids)
      }
      return { available, common, candidates }
    })

  const workspaceTargets = (workspace: string) =>
    persist("RelayStore.workspaceTargets", () => {
      const roots = [""]
      if (posix.isAbsolute(workspace)) {
        for (let root = posix.resolve(workspace); root !== "/"; root = posix.dirname(root)) {
          roots.push(root)
        }
      }
      // Shared roots can match the entire fleet. Keep the normal ordered scan
      // in that case so the first idle worker can win without a sort.
      const limit = defaultDevicePageSize("targets")
      const rows = db
        .query<{ id: string }>(
          `SELECT id FROM devices WHERE forgotten_at IS NULL
             AND ${workspaceRootSql} IN (SELECT value FROM json_each(?)) LIMIT ${limit + 1}`,
        )
        .all(JSON.stringify(roots))
      if (rows.length > limit) return undefined
      // Leave an empty fleet to the usual "no visible devices" error.
      if (
        rows.length === 0 &&
        !db.query("SELECT 1 FROM devices WHERE forgotten_at IS NULL LIMIT 1").get()
      )
        return undefined
      return rows.map(({ id }) => DeviceId.make(id))
    })

  // A failed search only needs the distinct providers and any relevant workspace roots.
  const routingOptions = (targets: ReadonlyArray<DeviceId> | undefined, workspace?: string) =>
    persist("RelayStore.routingOptions", () => {
      const filter = deviceFilter(targets)
      return db
        .query<Pick<RoutingRow, "providers_json" | "platform" | "workspaces_json">>(
          `SELECT DISTINCT providers_json, platform,
                  CASE WHEN ? THEN workspaces_json ELSE '[]' END AS workspaces_json
           FROM devices ${targets === undefined ? "NOT INDEXED" : ""}
           WHERE forgotten_at IS NULL ${filter.sql}`,
        )
        .all(Number(workspace !== undefined), ...filter.parameters)
        .map((row) =>
          decodeRoutingOptions({
            providers: JSON.parse(row.providers_json) as unknown,
            platform: row.platform,
            workspaces: JSON.parse(row.workspaces_json) as unknown,
          }),
        )
    })

  // Bots run separately but count toward the same device limit.
  // After a restart all workers are offline, so keep the most recently seen first.
  const routingDevices = (
    input: CreateTaskInput,
    targets?: ReadonlyArray<DeviceId>,
    availability: RoutingAvailability = "all",
    bestMatch?: RoutingMatch,
  ) =>
    persist("RelayStore.routingDevices", (): ReadonlyArray<RoutingDevice> => {
      const filter = deviceFilter(targets)
      // A bot must match exactly one host. It has its own slot and no workspace.
      // A parent can supply a deadline even when the child didn't specify one.
      if (input.botId !== undefined) {
        refreshTargets()
        const hosts = db
          .query<RoutingRow, [number, string, ...string[]]>(
            `SELECT id, name, platform, status, providers_json,
               CASE WHEN ? THEN capabilities_json ELSE '[]' END AS capabilities_json,
               '[]' AS workspaces_json, ${uncachedRosters}
             FROM devices WHERE forgotten_at IS NULL ${filter.sql}
               AND id IN (SELECT device_id FROM device_bots WHERE bot_alias = cohall_lower(json_extract(?, '$')))
             ORDER BY name COLLATE NOCASE, id`,
          )
          .iterate(
            Number(input.expiresAt !== undefined || input.parentTaskId !== undefined),
            cachedRosterIds(),
            ...filter.parameters,
            JSON.stringify(input.botId),
          )
        const devices = Array.from(hosts, (row) => routingDevice(row, input.botId))
        if (devices.length > 0) return devices
        // Distinguish an unknown bot from a client with no visible devices.
        const first = db
          .query<RoutingRow>(
            `SELECT ${routingColumns}, status, ${noRoster}
             FROM devices WHERE forgotten_at IS NULL ${filter.sql} LIMIT 1`,
          )
          .get(0, ...filter.parameters)
        return first === null ? [] : [routingDevice(first)]
      }
      // A single preferred worker can still be full. Only a pinned thread skips the queue check.
      const balanceQueues = availability !== "all" || targets?.length !== 1
      const { filter: available, order } = routingOrder[availability]
      // SQLite otherwise scans the whole name index, even when no worker is connected.
      const index =
        availability === "connected" && targets === undefined
          ? "INDEXED BY devices_connected_routing"
          : ""
      const provider = input.provider ?? "codex"
      const advertised =
        availability === "all"
          ? ""
          : "AND EXISTS (SELECT 1 FROM json_each(devices.providers_json) WHERE value = ?)"
      const rows = db
        .query<RoutingRow & { readonly queue_depth: number | null }, [number, number, ...string[]]>(
          `SELECT ${routingColumns}, ${noRoster},
                CASE WHEN status = 'online' AND EXISTS (
                  SELECT 1 FROM tasks WHERE target_device_id = devices.id
                    AND status IN ${occupiedStatusesSql}
                ) THEN 'busy' ELSE status END AS status,
                CASE WHEN ? THEN (
                  SELECT CASE WHEN COUNT(*) >= ${maxOutstandingTasksPerDevice}
                    THEN ${maxOutstandingTasksPerDevice}
                    WHEN devices.status = 'offline' THEN NULL
                    ELSE COUNT(CASE WHEN status = 'queued' AND provider <> 'grok-bot' THEN 1 END)
                  END FROM tasks WHERE target_device_id = devices.id
                    AND status IN ${outstandingStatusesSql}
                ) END AS queue_depth
           FROM devices ${index} WHERE forgotten_at IS NULL ${filter.sql} ${available} ${advertised}
           ORDER BY ${order} name COLLATE NOCASE, id`,
        )
        .iterate(
          Number(input.workspace !== undefined),
          Number(balanceQueues),
          ...filter.parameters,
          ...(advertised ? [provider] : []),
        )
      // A perfect match with an empty queue wins in index order. Group the rest
      // by queue depth so SQLite needn't sort every worker before returning one.
      const queues: RoutingDevice[][] = []
      for (const row of rows) {
        const device = decodeRoutingDevice(routingFields(row))
        if (!row.queue_depth && bestMatch?.(device)) return [device]
        const depth = availability === "connected" ? (row.queue_depth ?? 0) : 0
        const queue = (queues[depth] ??= [])
        queue.push(
          row.queue_depth === maxOutstandingTasksPerDevice
            ? { ...device, atCapacity: true }
            : device,
        )
      }
      return queues.flat()
    })

  const deviceConnection = (id: DeviceId) =>
    persist("RelayStore.deviceConnection", () => {
      const row = db
        .query(
          "SELECT id, name, status, version, last_seen_at AS lastSeenAt FROM devices WHERE id = ? AND forgotten_at IS NULL",
        )
        .get(id)
      return row === null ? undefined : decodeDeviceConnection(row)
    })

  const listDevices = Effect.fn("RelayStore.listDevices")(function* (
    targets?: ClientScope["targets"],
  ): Effect.fn.Return<ReadonlyArray<Device>, PersistenceError> {
    const filter = deviceFilter(targets)
    const rows = yield* persist("RelayStore.listDevices", () =>
      db
        .query<DeviceRow>(
          `SELECT devices.*, COUNT(tasks.status) AS queued_tasks,
                    MIN(tasks.created_at) AS oldest_queued_at
             FROM devices LEFT JOIN tasks
               ON tasks.target_device_id = devices.id AND tasks.status = 'queued'
             WHERE devices.forgotten_at IS NULL ${filter.sql}
             GROUP BY devices.id ORDER BY devices.name COLLATE NOCASE, devices.id`,
        )
        .all(...filter.parameters),
    )
    return yield* Effect.forEach(rows, deviceFromRow)
  })

  const overviewRows = (targets?: ClientScope["targets"], after?: DeviceId, limit?: number) => {
    const filter = deviceFilter(targets)
    return db
      .query(
        `SELECT devices.id, devices.name, devices.description, devices.status, devices.version,
                  devices.last_seen_at AS lastSeenAt,
                  COUNT(*) FILTER (WHERE tasks.status = 'queued') AS queued,
                  COUNT(*) FILTER (WHERE tasks.status IN ('assigned', 'running')) AS active,
                  COUNT(*) FILTER (WHERE tasks.status = 'needs_input') AS needsInput,
                  COUNT(*) FILTER (WHERE tasks.status = 'cancelling') AS cancelling,
                  MIN(tasks.created_at) FILTER (WHERE tasks.status = 'queued') AS oldestQueuedAt
           FROM devices LEFT JOIN tasks ON tasks.target_device_id = devices.id
             AND tasks.status IN ${outstandingStatusesSql}
           WHERE devices.forgotten_at IS NULL AND devices.id > ? ${filter.sql}
           GROUP BY devices.id
           ORDER BY ${limit !== undefined ? "devices.id" : "devices.name COLLATE NOCASE, devices.id"} LIMIT ?`,
      )
      .iterate(after ?? "", ...filter.parameters, limit === undefined ? -1 : limit + 1)
  }

  const overviewFromRow = ({ description, oldestQueuedAt, ...row }: Record<string, unknown>) =>
    decodeDeviceOverview({
      ...row,
      ...(description === null ? {} : { description }),
      ...(oldestQueuedAt === null ? {} : { oldestQueuedAt }),
    })

  const deviceOverview = (targets?: ClientScope["targets"]) =>
    persist("RelayStore.deviceOverview", () => Array.from(overviewRows(targets), overviewFromRow))

  const deviceOverviewPage = (targets?: ClientScope["targets"], after?: DeviceId) =>
    readBatchedPage(
      "RelayStore.deviceOverviewPage",
      after,
      maxOverviewPageDevices,
      (cursor, limit) => overviewRows(targets, cursor, limit),
      overviewFromRow,
    )

  // Normally only this connection writes. Discard derived data if another writer commits.
  const dataVersion = db.query<{ data_version: number }>("PRAGMA data_version")
  let indexedVersion = dataVersion.get()?.data_version
  const refreshTargets = () => {
    const version = dataVersion.get()?.data_version
    if (version === indexedVersion) return
    targetRosters.clear()
    indexTargetAliases(db)
    indexedVersion = version
  }

  // Keep at most a page of IDs and names across lookups.
  const targetRosters = new Map<DeviceId, ReturnType<typeof decodeTargetRoster>>()
  const uncachedRosters = `bots_unavailable,
    CASE WHEN id NOT IN (SELECT value FROM json_each(?)) THEN bots_json END AS bots_json`
  const cachedRosterIds = () => JSON.stringify([...targetRosters.keys()])
  const targetRoster = (id: DeviceId, row: RosterRow) => {
    const cached = targetRosters.get(id)
    if (cached) return cached
    const roster = decodeTargetRoster(rosterFields(row))
    if (roster.bots?.length && targetRosters.size < defaultDevicePageSize("targets"))
      targetRosters.set(id, roster)
    return roster
  }

  const listDevicePage = Effect.fn("RelayStore.listDevicePage")(function* (
    after?: DeviceId,
    view: DeviceView = "full",
    { limit = defaultDevicePageSize(view), target, bots, targets }: DevicePageOptions = {},
  ) {
    const filter = deviceFilter(targets)
    const visible = `FROM devices WHERE forgotten_at IS NULL AND id > ? ${filter.sql}`
    if (view === "bots") {
      const listings = bots === "only" ? `${fromBotHosts} AND id > ? ${filter.sql}` : visible
      return yield* readBatchedPage(
        "RelayStore.listDevicePage",
        after,
        limit,
        (cursor, batch) =>
          db
            .query<BotHostRow>(
              `SELECT id, name, hostname, status, bots_json, bots_unavailable
               ${listings} ORDER BY id LIMIT ?`,
            )
            .iterate(cursor ?? "", ...filter.parameters, batch + 1),
        (row) => decodeBotHost({ ...row, ...rosterFields(row) }),
      )
    }
    if (view === "health" || view === "full") {
      const columns =
        view === "health"
          ? `${deviceColumnsWithoutBots}, NULL AS connected_at, '[]' AS capabilities_json`
          : deviceColumns(bots === "omit")
      const rows = (cursor: DeviceId | undefined, batch: number) =>
        db
          .query<DeviceRow>(
            `SELECT ${columns},
                  (SELECT COUNT(*) FROM tasks
                   WHERE target_device_id = devices.id AND status = 'queued') AS queued_tasks,
                  (SELECT MIN(created_at) FROM tasks
                   WHERE target_device_id = devices.id AND status = 'queued') AS oldest_queued_at
           ${visible} ORDER BY id LIMIT ?`,
          )
          .iterate(cursor ?? "", ...filter.parameters, batch + 1)
      const decodeDevice = view === "health" ? decodeDeviceHealth : decodeFullDevice
      return yield* readBatchedPage("RelayStore.listDevicePage", after, limit, rows, (row) =>
        decodeDevice(deviceFields(row)),
      )
    }
    const range = `${visible} ORDER BY id LIMIT ?`
    if (view === "versions")
      return yield* persist("RelayStore.listDevicePage", () => {
        const rows = db
          .query(`SELECT id, name, status, version ${range}`)
          .iterate(after ?? "", ...filter.parameters, limit + 1)
        return readDevicePage(rows, limit, decodeDeviceVersion)
      })
    const name = target?.toLowerCase()
    // A slash can belong to either name. A suffix can only match on its own host.
    const suffixes = new Map<string, string>()
    if (target !== undefined) {
      for (let i = target.indexOf("/"); i >= 0; i = target.indexOf("/", i + 1)) {
        suffixes.set(target.slice(0, i).toLowerCase(), target.slice(i + 1).toLowerCase())
      }
    }
    // A single equality keeps the name indexes in cursor order without a per-page sort.
    const match = suffixes.size ? "IN hosts" : "= (SELECT value FROM hosts)"
    const hostNames = JSON.stringify([name, ...suffixes.keys()])
    const select = `SELECT id, name, hostname, status, ${uncachedRosters}`
    // Merge in cursor order. A worker can match on more than one alias.
    const rows = (cursor: DeviceId | undefined, batch: number) => {
      refreshTargets()
      const parameters = [cursor ?? "", ...filter.parameters]
      return name === undefined
        ? db
            .query<BotHostRow>(`${select} ${range}`)
            .iterate(cachedRosterIds(), ...parameters, batch + 1)
        : db
            .query<BotHostRow>(
              `${select} FROM devices WHERE id IN (
                 WITH visible AS NOT MATERIALIZED (SELECT * ${visible}),
                   hosts AS (SELECT value FROM json_each(?))
                 SELECT id FROM visible WHERE name COLLATE NOCASE ${match}
                 UNION SELECT id FROM visible WHERE hostname COLLATE NOCASE ${match}
                 UNION SELECT unicode_aliases.id FROM visible JOIN unicode_aliases USING(id) WHERE alias ${match}
                 UNION SELECT id FROM visible WHERE bots_unavailable = 1
                 UNION SELECT device_id FROM visible JOIN device_bots ON device_id = visible.id WHERE bot_alias = ?
                 ORDER BY id LIMIT ?
               ) ORDER BY id`,
            )
            .iterate(cachedRosterIds(), ...parameters, hostNames, name, batch + 1)
    }
    const page = yield* readBatchedPage("RelayStore.listDevicePage", after, limit, rows, (row) => {
      const host = decodeBotHost(row)
      const roster = targetRoster(host.id, row)
      if (!roster.bots || name === undefined) return { ...host, ...roster }
      const hints = [
        name,
        suffixes.get(host.name.toLowerCase()),
        suffixes.get(host.hostname.toLowerCase()),
      ]
      const bots = roster.bots.filter(
        (bot) => hints.includes(bot.id.toLowerCase()) || hints.includes(bot.name.toLowerCase()),
      )
      return { ...host, ...roster, bots }
    })
    if (name === undefined) return page
    // Bound the work per request. The cursor must identify the last returned device.
    const devices = page.devices.filter(
      (device) =>
        device.id === page.nextCursor ||
        device.botsUnavailable ||
        device.bots?.length ||
        device.name.toLowerCase() === name ||
        device.hostname.toLowerCase() === name,
    )
    if (devices.length > 0 || after !== undefined) return { ...page, devices }
    // Existing clients use an empty list to mean no devices are registered.
    if (page.devices.length > 0) return { ...page, devices: page.devices.slice(0, 1) }
    return yield* persist("RelayStore.listDevicePage", () => {
      const first = db
        .query(`SELECT id, name, hostname, status, bots_json IS NOT NULL AS has_bots
                ${visible} ORDER BY id LIMIT 1`)
        .get("", ...filter.parameters)
      if (first === null) return page
      return { ...page, devices: [decodeBotHost(first.has_bots ? { ...first, bots: [] } : first)] }
    })
  })

  // Group in index order so a page can stop before joining or sorting later devices.
  function* usageDevices(requester?: AuthSessionId, page?: { after?: DeviceId | undefined }) {
    const filter = requester === undefined ? "" : "AND requester_id = ? AND requester_id <> 'owner'"
    const rows = db
      .query<UsageRow>(
        `SELECT target_device_id AS device_id,
                (SELECT name FROM devices WHERE id = target_device_id) AS device_name,
                status, provider, COUNT(*) AS tasks
         FROM tasks WHERE target_device_id > ? ${filter}
         GROUP BY target_device_id, status, provider
         ORDER BY ${page ? "" : "device_name COLLATE NOCASE,"} target_device_id, status, provider`,
      )
      .iterate(page?.after ?? "", ...(requester === undefined ? [] : [requester]))
    let device: { id: string; name: string; counts: UsageRow[] } | undefined
    for (const row of rows) {
      if (device?.id !== row.device_id) {
        if (device) yield device
        device = { id: row.device_id, name: row.device_name, counts: [] }
      }
      device.counts.push(row)
    }
    if (device) yield device
  }

  const usage = (requester?: AuthSessionId) =>
    persist("RelayStore.usage", () =>
      summarizeUsage(Array.from(usageDevices(requester), (row) => decodeUsageDevice(row))),
    )

  const usagePage = (requester?: AuthSessionId, after?: DeviceId) =>
    readBatchedPage(
      "RelayStore.usagePage",
      after,
      maxUsagePageDevices,
      (cursor) => usageDevices(requester, { after: cursor }),
      decodeUsageDevice,
    )

  const getOperation = Effect.fn("RelayStore.getOperation")(function* (operationId: OperationId) {
    const row = yield* persist("RelayStore.getOperation", () => queryOperation(operationId))
    if (row === null) {
      return yield* Effect.fail(
        new PersistenceError({
          operation: "RelayStore.getOperation",
          message: `Unknown device operation ${operationId}`,
          missingRecord: "operation",
        }),
      )
    }
    return yield* operationFromRow(row)
  })

  const listOperations = Effect.fn("RelayStore.listOperations")(function* (): Effect.fn.Return<
    ReadonlyArray<DeviceOperation>,
    PersistenceError
  > {
    const rows = yield* persist("RelayStore.listOperations", () =>
      db
        .query<DeviceOperationRow, []>(
          `WITH recent AS (
             SELECT * FROM device_operations WHERE status IN ${terminalOperationsSql}
             ORDER BY created_at DESC, id DESC LIMIT 50
           )
           SELECT * FROM device_operations WHERE status IN ${activeOperationsSql}
           UNION ALL SELECT * FROM recent
           ORDER BY created_at DESC, id DESC`,
        )
        .all(),
    )
    return yield* Effect.forEach(rows, operationFromRow)
  })

  const upgradeTargets = (deviceId?: DeviceId) => {
    const selection =
      deviceId === undefined ? `ORDER BY id LIMIT ${maxUpgradeDevices + 1}` : "AND id = ?"
    const rows = db
      .query<Pick<DeviceRow, "id" | "name" | "version" | "status"> & { upgrading: number }>(
        `SELECT selected.*, EXISTS (
           SELECT 1 FROM device_operations
           WHERE target_device_id = selected.id AND status IN ('assigned', 'running')
         ) AS upgrading
         FROM (
           SELECT id, name, version, status FROM devices
           WHERE forgotten_at IS NULL ${selection}
         ) AS selected
         ORDER BY name COLLATE NOCASE, id`,
      )
      .all(...(deviceId === undefined ? [] : [deviceId]))
    if (deviceId !== undefined && rows.length === 0) throw new Error(`Unknown device ${deviceId}`)
    const devices = rows.map((row) => decodeDeviceVersion(row))
    assertDeviceOperationSupport(devices)
    const active = rows.find((row) => row.upgrading)
    if (active) throw new Error(`${active.name} already has an upgrade operation in progress`)
    return devices
  }

  const createUpgradeOperations = Effect.fn("RelayStore.createUpgradeOperations")(function* (
    input: CreateUpgradeOperationsInput,
    deviceId?: DeviceId,
  ): Effect.fn.Return<ReadonlyArray<DeviceOperation>, PersistenceError> {
    const timestamp = now()
    const operations = yield* persist("RelayStore.createUpgradeOperations", () =>
      db.transaction(() => {
        const devices = upgradeTargets(deviceId)
        for (const device of devices) {
          db.query(
            `UPDATE device_operations SET status = 'failed', error = ?, updated_at = ?, completed_at = ?
               WHERE target_device_id = ? AND status = 'queued'`,
          ).run("Replaced by a newer upgrade request", timestamp, timestamp, device.id)
        }
        pruneTerminalOperations()
        return devices.map((device) => {
          const operation = DeviceOperation.make({
            id: makeOperationId(),
            kind: "upgrade",
            status: "queued",
            targetDeviceId: device.id,
            requestedVersion: input.target,
            restart: input.restart,
            createdAt: timestamp,
            updatedAt: timestamp,
          })
          db.query(
            `INSERT INTO device_operations (
                 id, kind, status, target_device_id, requested_version, restart,
                 created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            operation.id,
            operation.kind,
            operation.status,
            operation.targetDeviceId,
            operation.requestedVersion,
            operation.restart ? 1 : 0,
            operation.createdAt,
            operation.updatedAt,
          )
          return operation
        })
      })(),
    )
    return operations
  })

  const pendingOperationsFor = Effect.fn("RelayStore.pendingOperationsFor")(function* (
    deviceId: DeviceId,
  ): Effect.fn.Return<ReadonlyArray<DeviceOperation>, PersistenceError> {
    const rows = yield* persist("RelayStore.pendingOperationsFor", () =>
      db
        .query<DeviceOperationRow, [string]>(
          `SELECT * FROM device_operations WHERE target_device_id = ? AND status = 'queued'
             ORDER BY created_at, id LIMIT 10`,
        )
        .all(deviceId),
    )
    return yield* Effect.forEach(rows, operationFromRow)
  })

  const transitionOperation = Effect.fn("RelayStore.transitionOperation")(function* (
    operationId: OperationId,
    expected: ReadonlyArray<OperationStatus>,
    status: OperationStatus,
    result?: string,
    error?: string,
  ) {
    const timestamp = now()
    const completed = status === "completed" || status === "failed" ? timestamp : undefined
    const placeholders = expected.map(() => "?").join(", ")
    yield* persist("RelayStore.transitionOperation", () =>
      db.transaction(() => {
        const updated = db
          .query(
            `UPDATE device_operations
               SET status = ?, result = COALESCE(?, result), error = COALESCE(?, error), updated_at = ?, completed_at = COALESCE(?, completed_at)
               WHERE id = ? AND status IN (${placeholders})`,
          )
          .run(
            status,
            result ?? null,
            error ?? null,
            timestamp,
            completed ?? null,
            operationId,
            ...expected,
          )
        if (updated.changes === 1 && completed !== undefined) {
          pruneTerminalOperations(operationId)
        }
      })(),
    )
    return yield* getOperation(operationId)
  })

  const requireOperationTarget = Effect.fn("RelayStore.requireOperationTarget")(function* (
    operationId: OperationId,
    deviceId: DeviceId,
  ) {
    const operation = yield* getOperation(operationId)
    if (operation.targetDeviceId !== deviceId) {
      return yield* Effect.fail(
        new PersistenceError({
          operation: "RelayStore.requireOperationTarget",
          message: `Device ${deviceId} cannot update operation ${operationId}`,
        }),
      )
    }
    return operation
  })

  const claimOperation = (
    operation: DeviceOperation,
    timestamp: Timestamp,
  ): Assignment<DeviceOperation> => {
    if (operation.status !== "queued") {
      return { work: operation, claimed: false }
    }
    const updated = db
      .query(
        `UPDATE device_operations SET status = 'assigned', updated_at = ?
           WHERE id = ? AND status = 'queued'
             AND NOT EXISTS (
               SELECT 1 FROM tasks WHERE target_device_id = ?
                 AND status IN ('queued', 'assigned', 'running', 'cancelling')
                 AND (status <> 'queued' OR dispatched_at IS NOT NULL)
             )
             AND NOT EXISTS (
               SELECT 1 FROM device_operations active
               WHERE active.target_device_id = ? AND active.id <> ?
                 AND active.status IN ('assigned', 'running')
             )`,
      )
      .run(
        timestamp,
        operation.id,
        operation.targetDeviceId,
        operation.targetDeviceId,
        operation.id,
      )
    if (updated.changes === 0) return { work: operation, claimed: false }
    // A second read could fail after committing the claim and leave the worker without an assignment.
    return { work: { ...operation, status: "assigned", updatedAt: timestamp }, claimed: true }
  }

  const assignOperation = Effect.fn("RelayStore.assignOperation")(function* (
    operationId: OperationId,
  ): Effect.fn.Return<Assignment<DeviceOperation>, PersistenceError> {
    const current = yield* getOperation(operationId)
    if (current.status !== "queued") {
      return { work: current, claimed: false }
    }
    const timestamp = now()
    const assignment = yield* persist("RelayStore.assignOperation", () =>
      claimOperation(current, timestamp),
    )
    return assignment.claimed
      ? assignment
      : { work: yield* getOperation(operationId), claimed: false }
  })

  const assignOperations = Effect.fn("RelayStore.assignOperations")(function* (
    operations: ReadonlyArray<DeviceOperation>,
  ): Effect.fn.Return<ReadonlyArray<Assignment<DeviceOperation>>, PersistenceError> {
    if (operations.length === 0) return []
    const timestamp = now()
    const results = yield* persist("RelayStore.assignOperations", () =>
      db.transaction(() =>
        operations.map((operation) => {
          const assignment = claimOperation(operation, timestamp)
          if (assignment.claimed) return { assignment, row: undefined }
          const row = queryOperation(operation.id)
          if (
            row === null ||
            (row.status === operation.status && row.updated_at === operation.updatedAt)
          ) {
            return { assignment, row: undefined }
          }
          return { assignment, row }
        }),
      )(),
    )
    return yield* Effect.forEach(results, ({ assignment, row }) =>
      row === undefined
        ? Effect.succeed(assignment)
        : operationFromRow(row).pipe(Effect.map((work) => ({ work, claimed: false }))),
    )
  })

  const acceptOperation = (operationId: OperationId, deviceId: DeviceId) =>
    requireOperationTarget(operationId, deviceId).pipe(
      Effect.flatMap(() => transitionOperation(operationId, ["assigned"], "running")),
    )

  const finishOperation = (operationId: OperationId, deviceId: DeviceId, result: string) =>
    requireOperationTarget(operationId, deviceId).pipe(
      Effect.flatMap(() =>
        transitionOperation(operationId, ["queued", "assigned", "running"], "completed", result),
      ),
    )

  const failOperation = (operationId: OperationId, deviceId: DeviceId, error: string) =>
    requireOperationTarget(operationId, deviceId).pipe(
      Effect.flatMap(() =>
        transitionOperation(
          operationId,
          ["queued", "assigned", "running"],
          "failed",
          undefined,
          error,
        ),
      ),
    )

  const abandonOperation = (operationId: OperationId) =>
    transitionOperation(
      operationId,
      ["queued", "assigned", "running"],
      "failed",
      undefined,
      "Abandoned by the relay owner",
    )

  const requeueOperationsFor = Effect.fn("RelayStore.requeueOperationsFor")(function* (
    deviceId: DeviceId,
  ) {
    yield* persist("RelayStore.requeueOperationsFor", () =>
      db
        .query(
          `UPDATE device_operations SET status = 'queued', updated_at = ?
             WHERE target_device_id = ? AND status IN ('assigned', 'running')`,
        )
        .run(now(), deviceId),
    )
  })

  const forgetDevice = Effect.fn("RelayStore.forgetDevice")(function* (deviceId: DeviceId) {
    const row = yield* persist("RelayStore.forgetDevice", () =>
      db.transaction(() => {
        const device = db
          .query<DeviceRow, [string]>("SELECT * FROM devices WHERE id = ? AND forgotten_at IS NULL")
          .get(deviceId)
        if (device === null) {
          throw new Error(`Unknown device ${deviceId}`)
        }
        if (device.status !== "offline") {
          throw new Error(`Device ${deviceId} must be offline before it can be forgotten`)
        }
        const outstanding = db
          .query<
            {
              readonly id: TaskId
              readonly status: string
              readonly error: string | null
              readonly provider: string
              readonly started: number
              readonly dispatched: number
            },
            [string]
          >(
            `SELECT id, status, error, provider, started_at IS NOT NULL AS started,
                 dispatched_at IS NOT NULL AS dispatched FROM tasks
               WHERE target_device_id = ? AND status IN ${outstandingStatusesSql}`,
          )
          .all(deviceId)
        // Only the forgotten worker could have confirmed these cancellations or answered these Bot requests.
        const blockers = outstanding.filter(
          (task) =>
            task.status !== "cancelling" &&
            !botRequestInFlight(
              task.provider,
              task.status,
              task.started === 1,
              task.dispatched === 1,
            ),
        )
        if (blockers.length > 0) {
          const ids = blockers.map((task) => task.id).join(", ")
          const message = `Device ${deviceId} still has outstanding tasks (${blockers.length}). Cancel these with cohall cancel <task-id> and retry: ${ids}`
          // End on a complete task ID even when the queue fills the error response.
          throw new Error(
            message.length <= maxErrorMessageLength
              ? message
              : message.slice(0, message.lastIndexOf(", ", maxErrorMessageLength)),
          )
        }
        const timestamp = now()
        const forgotten = "Target device was forgotten by the relay owner"
        for (const task of outstanding) {
          const status =
            task.status !== "cancelling" || task.error === taskDeadlineError
              ? "failed"
              : "cancelled"
          db.query(
            `UPDATE tasks SET status = ?, error = ?, completed_at = ?, updated_at = ?,
               progress_note = NULL, progress_at = NULL WHERE id = ?`,
          ).run(
            status,
            task.status === "cancelling" ? task.error : forgotten,
            timestamp,
            timestamp,
            task.id,
          )
          recordTaskTraceEvent(task.id, status, forgotten, timestamp)
        }
        if (outstanding.length > 0) pruneTerminalHistory()
        db.query(
          `UPDATE device_operations
             SET status = 'failed', error = ?, updated_at = ?, completed_at = ?
             WHERE target_device_id = ? AND status IN ('queued', 'assigned', 'running')`,
        ).run("Target device was forgotten by the relay owner", timestamp, timestamp, deviceId)
        pruneTerminalOperations()
        db.query("UPDATE devices SET forgotten_at = ? WHERE id = ?").run(timestamp, deviceId)
        db.query("DELETE FROM unicode_aliases WHERE id = ?").run(deviceId)
        routingTools.clear()
        targetRosters.delete(deviceId)
        db.query(
          "UPDATE auth_sessions SET revoked_at = ? WHERE bound_device_id = ? AND revoked_at IS NULL",
        ).run(timestamp, deviceId)
        return device
      })(),
    )
    revocations.emit(`device:${deviceId}`)
    return yield* deviceFromRow(row)
  })

  // Called inside the transaction that owns disconnect or restart recovery.
  const requeueInterruptedTasks = (timestamp: Timestamp, detail: string, deviceId?: DeviceId) => {
    const rows = db
      .query<{ id: string; status: "queued" | "needs_input" }>(
        `UPDATE tasks SET status = ${interruptedTaskStatus}, updated_at = ?, progress_note = NULL, progress_at = NULL,
       dispatched_at = CASE WHEN provider = 'grok-bot' THEN dispatched_at
         ELSE COALESCE(dispatched_at, started_at, updated_at) END
       WHERE ${deviceId === undefined ? `status IN ${occupiedStatusesSql}` : "target_device_id = ?"}
         AND status IN ('assigned', 'running')
       RETURNING id, status`,
      )
      .all(timestamp, ...(deviceId === undefined ? [] : [deviceId]))
    for (const task of rows) {
      recordTaskTraceEvent(
        TaskId.make(task.id),
        task.status === "needs_input" ? "needs_input" : "requeued",
        detail,
        timestamp,
      )
    }
  }

  const recover = Effect.fn("RelayStore.recover")(function* () {
    yield* persist("RelayStore.recover", () =>
      db.transaction(() => {
        const timestamp = now()
        db.query("UPDATE devices SET status = 'offline' WHERE status <> 'offline'").run()
        routingTools.clear()
        requeueInterruptedTasks(timestamp, "Relay restarted before the task completed")
        db.query(
          "UPDATE device_operations SET status = 'queued', updated_at = ? WHERE status IN ('assigned', 'running')",
        ).run(timestamp)
        db.query("DELETE FROM auth_pairings WHERE expires_at <= ? OR used_at IS NOT NULL").run(
          timestamp,
        )
        db.query(
          "UPDATE auth_sessions SET revoked_at = ? WHERE revoked_at IS NULL AND roles_json LIKE '%,%'",
        ).run(timestamp)
        pruneTerminalHistory()
        pruneTerminalOperations()
      })(),
    )
  })

  // A device upgraded some other way while a request waited must not be taken back to the older version.
  const skipOlderUpgrades = (device: Device): void => {
    const installed = device.version.replace(/^v/, "")
    if (parseVersion(installed) === undefined) return
    const timestamp = now()
    for (const { id, requested_version } of db
      .query<Pick<DeviceOperationRow, "id" | "requested_version">, [string]>(
        `SELECT id, requested_version FROM device_operations
           WHERE target_device_id = ? AND status = 'queued'`,
      )
      .all(device.id)) {
      const requested = requested_version.replace(/^v/, "")
      if (parseVersion(requested) === undefined || compareVersions(requested, installed) >= 0)
        continue
      db.query(
        `UPDATE device_operations SET status = 'failed', error = ?, updated_at = ?, completed_at = ?
           WHERE id = ?`,
      ).run(
        `Skipped because the device moved to ${device.version} while the request waited`,
        timestamp,
        timestamp,
        id,
      )
      pruneTerminalOperations(OperationId.make(id))
    }
  }

  // A gateway that cannot be read says nothing about which bots exist, so the last known ones stay.
  const botsJson = (bots: Device["bots"], unavailable: boolean | undefined): string | null =>
    bots === undefined || unavailable === true ? null : JSON.stringify(bots)

  const upsertDevice = Effect.fn("RelayStore.upsertDevice")(function* (
    device: Device,
  ): Effect.fn.Return<Device, PersistenceError> {
    yield* persist("RelayStore.upsertDevice", () =>
      db.transaction(() => {
        const previous = db
          .query<Pick<DeviceRow, "version" | "bots_json" | "bots_unavailable">, [string]>(
            "SELECT version, bots_json, bots_unavailable FROM devices WHERE id = ?",
          )
          .get(device.id)
        if (previous !== null && previous.version !== device.version) {
          skipOlderUpgrades(device)
        }
        const known = device.providers.includes("grok-bot") ? previous : null
        routingTools.clear()
        targetRosters.delete(device.id)
        db.query(
          `INSERT INTO devices (
            id, name, hostname, platform, architecture, status, providers_json,
            capabilities_json, workspaces_json, version, last_seen_at, connected_at, bots_json, description,
            bots_unavailable
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name, description = excluded.description,
            hostname = excluded.hostname, platform = excluded.platform,
            architecture = excluded.architecture, status = excluded.status,
            providers_json = excluded.providers_json, bots_json = excluded.bots_json,
            bots_unavailable = excluded.bots_unavailable,
            capabilities_json = excluded.capabilities_json,
            workspaces_json = excluded.workspaces_json, version = excluded.version,
            last_seen_at = excluded.last_seen_at, connected_at = excluded.connected_at,
            forgotten_at = NULL`,
        ).run(
          device.id,
          device.name,
          device.hostname,
          device.platform,
          device.architecture,
          device.status,
          JSON.stringify(device.providers),
          JSON.stringify(device.capabilities),
          JSON.stringify(device.workspaces),
          device.version,
          device.lastSeenAt,
          device.connectedAt ?? null,
          botsJson(device.bots, device.botsUnavailable) ?? known?.bots_json ?? null,
          device.description ?? null,
          device.botsUnavailable === true
            ? 1
            : device.bots !== undefined || device.botsUnavailable === false
              ? 0
              : (known?.bots_unavailable ?? 0),
        )
        if (previous) db.query("DELETE FROM unicode_aliases WHERE id = ?").run(device.id)
        indexAliases(db, device)
      })(),
    )
    return device
  })

  const updateDeviceStatus = Effect.fn("RelayStore.updateDeviceStatus")(function* (
    deviceId: DeviceId,
    status: "online" | "busy" | "offline",
    bots?: Device["bots"],
    botsUnavailable?: boolean,
  ) {
    const timestamp = now()
    const result = yield* persist("RelayStore.updateDeviceStatus", () =>
      db.withoutSync(() => {
        if (bots === undefined && botsUnavailable === undefined && status !== "offline") {
          const heartbeat = db
            .query("UPDATE devices SET last_seen_at = ? WHERE id = ? AND status = ?")
            .run(timestamp, deviceId, status)
          if (heartbeat.changes === 1) {
            nonOverviewUpdates++
            return heartbeat
          }
        }
        // Switching between busy and idle keeps the worker in the connected group.
        if (
          status === "offline" ||
          (routingTools.size > 0 &&
            db.query("SELECT 1 FROM devices WHERE id = ? AND status = 'offline'").get(deviceId))
        ) {
          routingTools.clear()
        }
        if (bots !== undefined || botsUnavailable !== undefined) targetRosters.delete(deviceId)
        return db
          .query(
            `UPDATE devices SET status = ?, last_seen_at = ?, bots_json = COALESCE(?, bots_json),
             bots_unavailable = COALESCE(?, bots_unavailable) WHERE id = ?`,
          )
          .run(
            status,
            timestamp,
            botsJson(bots, botsUnavailable),
            // A heartbeat without a roster or gateway status says nothing about the gateway.
            botsUnavailable === true
              ? 1
              : bots !== undefined || botsUnavailable === false
                ? 0
                : null,
            deviceId,
          )
      }),
    )
    if (result.changes !== 1) {
      return yield* Effect.fail(
        new PersistenceError({
          operation: "RelayStore.updateDeviceStatus",
          message: `Unknown device ${deviceId}`,
        }),
      )
    }
  })

  const createDelegation = Effect.fn("RelayStore.createDelegation")(function* (
    input: CreateTaskInput,
    targetDeviceId: DeviceId,
    principal: AuthSession | "owner",
    providerSessionId?: string,
    requestedInput: CreateTaskInput = input,
  ): Effect.fn.Return<Task, PersistenceError | TaskDeadlineError | TaskRequestError> {
    const requesterId = requesterIdFor(principal)
    const boundDeviceId = principal === "owner" ? undefined : principal.deviceId
    const sourceDeviceId = yield* persist("RelayStore.createDelegation.source", () =>
      boundDeviceId === undefined ||
      db
        .query("SELECT id FROM devices WHERE id = ? AND forgotten_at IS NULL")
        .get(boundDeviceId) === null
        ? undefined
        : boundDeviceId,
    )
    const submission = yield* Effect.try({
      try: () =>
        db.transaction(() => {
          const existing = requestedTask(requestedInput, principal)
          if (existing !== null) return { existing }
          if (taskDeadlinePassed(input))
            throw new TaskDeadlineError({
              status: 400,
              message: "Task deadline must be in the future",
            })
          const timestamp = now()
          const threadId = input.threadId ?? makeThreadId()
          const task = Task.make({
            id: makeTaskId(),
            threadId,
            prompt: input.prompt,
            provider: input.provider ?? (input.botId === undefined ? "codex" : "grok-bot"),
            ...(input.botId === undefined ? {} : { botId: input.botId }),
            status: "queued",
            targetDeviceId,
            createdAt: timestamp,
            updatedAt: timestamp,
            ...(input.expiresAt === undefined
              ? {}
              : { expiresAt: Timestamp.make(new Date(input.expiresAt).toISOString()) }),
            ...(input.context === undefined ? {} : { context: input.context }),
            ...(sourceDeviceId === undefined ? {} : { sourceDeviceId }),
            ...(input.parentTaskId === undefined ? {} : { parentTaskId: input.parentTaskId }),
            ...(input.workspace === undefined ? {} : { workspace: input.workspace }),
            ...(input.attachments === undefined || input.attachments.length === 0
              ? {}
              : { inputAttachmentNames: input.attachments.map((attachment) => attachment.name) }),
            ...(providerSessionId === undefined ? {} : { providerSessionId }),
          })
          const thread =
            input.threadId === undefined
              ? Thread.make({
                  id: threadId,
                  title: input.title ?? storedTitle(input.prompt),
                  createdAt: timestamp,
                  updatedAt: timestamp,
                })
              : undefined
          const message = Message.make({
            id: makeMessageId(),
            threadId,
            role: "human",
            authorName: sourceDeviceId === undefined ? "User" : "Remote agent",
            content: input.prompt,
            createdAt: timestamp,
            taskId: task.id,
            ...(sourceDeviceId === undefined ? {} : { deviceId: sourceDeviceId }),
          })
          const outstanding = db
            .query<{ readonly count: number }, [string]>(
              `SELECT COUNT(*) AS count FROM tasks WHERE target_device_id = ?
               AND status IN ${outstandingStatusesSql}`,
            )
            .get(targetDeviceId)
          if ((outstanding?.count ?? 0) >= maxOutstandingTasksPerDevice) {
            throw new Error(`Device ${targetDeviceId} has reached its outstanding task limit`)
          }
          if (thread !== undefined) {
            db.query(
              "INSERT INTO threads (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
            ).run(thread.id, thread.title, thread.createdAt, thread.updatedAt)
          } else if (
            db
              .query<{ readonly id: string }, [string]>("SELECT id FROM threads WHERE id = ?")
              .get(threadId) === null
          ) {
            throw new Error(`Unknown thread ${threadId}`)
          }
          db.query(
            `INSERT INTO tasks (
              id, thread_id, prompt, context, provider, status, source_device_id,
              requester_id, target_device_id, parent_task_id, workspace,
              provider_session_id, bot_id, created_at, updated_at, expires_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            task.id,
            task.threadId,
            task.prompt,
            task.context ?? null,
            task.provider,
            task.status,
            task.sourceDeviceId ?? null,
            requesterId,
            task.targetDeviceId,
            task.parentTaskId ?? null,
            task.workspace ?? null,
            task.providerSessionId ?? null,
            task.botId ?? null,
            task.createdAt,
            task.updatedAt,
            task.expiresAt ?? null,
          )
          for (const attachment of input.attachments ?? []) {
            const data = Buffer.from(attachment.data, "base64")
            if (data.length < 1 || data.length > maxAttachmentBytes) {
              throw new Error(
                `Attachment ${attachment.name} must be 1 to ${maxAttachmentBytes} bytes`,
              )
            }
            db.query(
              "INSERT INTO task_attachments (task_id, name, direction, data) VALUES (?, ?, 'input', ?)",
            ).run(task.id, attachment.name, data)
          }
          if (requestedInput.requestId !== undefined) {
            db.query(
              "INSERT INTO task_requests (requester_id, request_id, input_hash, task_id) VALUES (?, ?, ?, ?)",
            ).run(
              requesterId,
              requestedInput.requestId.toLowerCase(),
              requestHash(requestedInput),
              task.id,
            )
          }
          recordTaskTraceEvent(task.id, "queued", "Relay accepted the task", timestamp)
          db.query(
            `INSERT INTO messages (
              id, thread_id, role, kind, author_id, author_name, content, created_at,
              task_id, device_id
            ) VALUES (?, ?, ?, 'chat', ?, ?, ?, ?, ?, ?)`,
          ).run(
            message.id,
            message.threadId,
            message.role,
            sourceDeviceId ?? "user",
            message.authorName,
            message.content,
            message.createdAt,
            message.taskId ?? null,
            message.deviceId ?? null,
          )
          db.query("UPDATE threads SET updated_at = ? WHERE id = ?").run(timestamp, threadId)
          return { created: task }
        })(),
      catch: (cause) =>
        cause instanceof TaskRequestError || cause instanceof TaskDeadlineError
          ? cause
          : operationError("RelayStore.createDelegation")(cause),
    })
    return "existing" in submission
      ? yield* taskFromRow(db, submission.existing)
      : submission.created
  })

  const readThread = Effect.fn("RelayStore.readThread")(function* (
    threadId: ThreadId,
    requester?: AuthSessionId,
  ) {
    const threadRow = yield* persist("RelayStore.readThread", () => {
      if (requester === undefined) {
        const row = db
          .query<ThreadRow, [string]>("SELECT * FROM threads WHERE id = ?")
          .get(threadId)
        // Only a supplementary character or a split surrogate pair can shorten the stored prefix.
        if (
          row?.title.length !== threadTitleLimit ||
          !/[\u{10000}-\u{10ffff}\ufffd]/u.test(row.title)
        )
          return row
        const prompt = firstPromptPrefix(threadId)
        return prompt !== undefined && row.title === storedTitle(prompt)
          ? { ...row, title: threadTitle.read(prompt) }
          : row
      }
      // A shared thread's title and timestamps can come from another client's prompt.
      const first = db
        .query<ThreadRow>(
          `SELECT thread_id AS id, ${promptPrefix} AS title,
                created_at, NULL AS default_device_id,
                (SELECT MAX(updated_at) FROM tasks
                 WHERE thread_id = first.thread_id AND requester_id = first.requester_id
                   AND requester_id <> 'owner') AS updated_at
           FROM tasks AS first WHERE thread_id = ? AND requester_id = ?
           ORDER BY created_at, rowid LIMIT 1`,
        )
        .get(threadId, requester)
      return first === null ? null : { ...first, title: threadTitle.read(first.title) || "Task" }
    })
    if (threadRow === null) {
      return yield* Effect.fail(
        new PersistenceError({
          operation: "RelayStore.readThread",
          message: `Unknown thread ${threadId}`,
        }),
      )
    }
    return yield* threadFromRow(threadRow)
  })

  // Consume both cursors before yielding so another request can reuse the statements.
  const recentThreadItems = <Row, A>(
    threadId: ThreadId,
    taskRows: Iterable<Row>,
    decodeRow: (row: Row) => A,
    requester?: AuthSessionId,
  ) => {
    const tasks = recentWithin(taskRows, "tasks", decodeRow)
    // Each task writes a prompt at creation and any reply at its final update.
    // One extra prompt proves truncation. Older tasks can still have newer replies,
    // and matching timestamps alone never establish ownership.
    const messageRows =
      requester === undefined
        ? db
            .query<MessageRow>(
              "SELECT * FROM messages WHERE thread_id = ? ORDER BY created_at DESC, rowid DESC",
            )
            .iterate(threadId)
        : db
            .query<MessageRow>(
              `WITH visible AS NOT MATERIALIZED (
               SELECT created_at, updated_at FROM tasks
               WHERE thread_id = ? AND requester_id = ? AND requester_id <> 'owner'
             ), prompts AS (
               SELECT created_at FROM visible ORDER BY created_at DESC LIMIT ${maxThreadItems + 1}
             )
             SELECT * FROM messages WHERE thread_id = ?
               AND created_at IN (
                 SELECT created_at FROM prompts
                 UNION ALL
                 SELECT updated_at FROM visible WHERE updated_at >= COALESCE(
                   (SELECT MIN(created_at) FROM prompts HAVING COUNT(*) > ${maxThreadItems}), ''
                 )
               )
               AND EXISTS (SELECT 1 FROM tasks WHERE id = messages.task_id
                           AND requester_id = ? AND thread_id = messages.thread_id)
             ORDER BY created_at DESC, rowid DESC`,
            )
            .iterate(threadId, requester, threadId, requester)
    const messages = recentWithin(messageRows, "messages", messageFromRow)
    return {
      messages: messages.items,
      tasks: tasks.items,
      truncated: messages.truncated || tasks.truncated,
    }
  }

  const threadHistory = Effect.fn("RelayStore.threadHistory")(function* (
    threadId: ThreadId,
    requester?: AuthSessionId,
  ) {
    const thread = yield* readThread(threadId, requester)
    const items = yield* persist("RelayStore.threadHistory.items", () =>
      recentThreadItems(
        threadId,
        db
          .query<ThreadTaskRow>(
            `SELECT ${threadTaskColumns} FROM tasks WHERE thread_id = ? ${requester === undefined ? "" : "AND requester_id = ?"} ORDER BY created_at DESC, rowid DESC`,
          )
          .iterate(threadId, ...(requester === undefined ? [] : [requester])),
        (row) => decodeThreadTask(threadTaskFields(row, taskAttachmentNames(db, row.id))),
        requester,
      ),
    )
    return ThreadHistory.make({ thread, ...items })
  })

  const latestRootFor = (
    threadId: ThreadId,
    providers: ReadonlyArray<Provider>,
    requester?: AuthSessionId,
  ) => {
    // Each provider's last top-level turn is one index lookup, even after many child tasks.
    const row = db
      .query<Pick<TaskRow, "target_device_id" | "provider" | "bot_id">>(
        `SELECT target_device_id, provider, bot_id FROM tasks
         WHERE rowid IN (
           SELECT (SELECT rowid FROM tasks
                   WHERE thread_id = ? AND parent_task_id IS NULL AND provider = providers.value
                     ${requester === undefined ? "" : "AND requester_id = ?"}
                   ORDER BY created_at DESC, rowid DESC LIMIT 1)
           FROM json_each(?) AS providers
         )
         ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .get(threadId, ...(requester === undefined ? [] : [requester]), JSON.stringify(providers))
    return row === null
      ? undefined
      : decodeThreadRootTask({
          targetDeviceId: row.target_device_id,
          provider: row.provider,
          ...(row.bot_id === null ? {} : { botId: row.bot_id }),
        })
  }

  const threadContext = Effect.fn("RelayStore.threadContext")(function* (
    threadId: ThreadId,
    view: "full" | "target" = "full",
    requester?: AuthSessionId,
  ): Effect.fn.Return<ThreadContext, PersistenceError> {
    const thread = yield* readThread(threadId, requester)
    const filter = requester === undefined ? "" : "AND requester_id = ?"
    const parameters = requester === undefined ? [threadId] : [threadId, requester]
    const items = yield* persist("RelayStore.threadContext.items", () => {
      const latestRootTask = latestRootFor(threadId, Provider.literals, requester)
      const target = latestRootTask === undefined ? {} : { latestRootTask }
      if (view === "target") return { ...target, messages: [], tasks: [], truncated: true }
      return {
        ...target,
        ...recentThreadItems(
          threadId,
          db
            .query<TaskRow>(
              `SELECT * FROM tasks WHERE thread_id = ? ${filter} ORDER BY created_at DESC, rowid DESC`,
            )
            .iterate(...parameters),
          taskFromRowSync,
          requester,
        ),
      }
    })
    return ThreadContext.make({ thread, ...items })
  })

  const pendingCancellationsFor = (deviceId: DeviceId) =>
    persist("RelayStore.pendingCancellationsFor", () =>
      db
        .query<CancellationTargetRow, [string]>(
          `SELECT id, target_device_id, run_id FROM tasks WHERE target_device_id = ?
           AND status IN ${pendingStatusesSql} AND status = 'cancelling'`,
        )
        .all(deviceId)
        .map(cancellationTarget),
    )

  const pendingTasksFor = Effect.fn("RelayStore.pendingTasksFor")(function* (
    deviceId: DeviceId,
  ): Effect.fn.Return<ReadonlyArray<PendingTask>, PersistenceError> {
    // An active task can depend on a child queued behind new work in another slot.
    const rows = yield* persist("RelayStore.pendingTasksFor", () =>
      db
        .query<PendingTaskRow, [string, string]>(
          `SELECT id, provider, bot_id
           FROM tasks WHERE target_device_id = ?
           AND status IN ${pendingStatusesSql} AND status = 'queued'
           AND ${slotColumn} NOT IN (
             SELECT ${slotColumn} FROM tasks WHERE target_device_id = ?
             AND status IN ${occupiedStatusesSql}
           )
           AND (dispatched_at IS NOT NULL OR parent_task_id IS NOT NULL
             OR NOT EXISTS (
               SELECT 1 FROM device_operations WHERE target_device_id = tasks.target_device_id
               AND status IN ('queued', 'assigned', 'running')
             ))
           ORDER BY dispatched_at IS NULL, created_at, rowid LIMIT ${maxOutstandingTasksPerDevice}`,
        )
        .all(deviceId, deviceId),
    )
    return yield* Effect.forEach(rows, (row) =>
      decode("RelayStore.decodePendingTask", PendingTaskSchema, {
        id: row.id,
        provider: row.provider,
        ...(row.bot_id === null ? {} : { botId: row.bot_id }),
      }),
    )
  })

  const taskFromRowSync = (row: TaskRow): Task =>
    decodeTask(taskPayloadFromRow(row, taskAttachmentNames(db, row.id)))

  const stopInTransaction = (
    task: Pick<Task, "id" | "status">,
    { dispatched, expired }: { readonly dispatched: boolean; readonly expired: boolean },
  ) => {
    const stopped = task.status === "needs_input" || (task.status === "queued" && !dispatched)
    const status = !stopped ? "cancelling" : expired ? "failed" : "cancelled"
    const timestamp = now()
    const { changes } = db
      .query(
        `UPDATE tasks SET status = ?, error = COALESCE(?, error),
         completed_at = COALESCE(?, completed_at), updated_at = ?
         WHERE id = ? AND status = ?`,
      )
      .run(
        status,
        expired ? taskDeadlineError : null,
        stopped ? timestamp : null,
        timestamp,
        task.id,
        task.status,
      )
    if (changes === 0) return undefined
    const detail = expired
      ? taskDeadlineError
      : !stopped
        ? "Client requested task cancellation"
        : task.status === "needs_input"
          ? "Client cancelled the task while it awaited clarification"
          : "Client cancelled the task before dispatch"
    recordTaskTraceEvent(task.id, status, detail, timestamp)
    return status
  }

  const taskInTransaction = (id: TaskId) => {
    const row = queryTask(id)
    if (row === null) throw unknownTask(id)
    return taskFromRowSync(row)
  }

  const expireTask = Effect.fn("RelayStore.expireTask")(function* (task: Task) {
    if (!taskDeadlinePassed(task) || task.status === "cancelling" || isTerminalTask(task))
      return task
    return yield* persist(
      "RelayStore.expireTask",
      db.transaction(() => {
        const dispatched =
          task.status === "queued" &&
          db
            .query("SELECT 1 FROM tasks WHERE id = ? AND dispatched_at IS NOT NULL")
            .get(task.id) !== null
        const status = stopInTransaction(task, { dispatched, expired: true })
        if (status === "failed") pruneTerminalHistory(task.id)
        return taskInTransaction(task.id)
      }),
    )
  })

  const deadlineBatchSize = 100
  const expireBatch = (cutoff: Timestamp) =>
    persist("RelayStore.expireTasks", () => {
      // The deadline index breaks ties by rowid. Sorting by UUID rereads every tied task per batch.
      const rows = db
        .query<StopRow, [string]>(
          `SELECT id, status, dispatched_at, target_device_id, run_id FROM tasks
           WHERE expires_at <= ? AND status IN ${deadlineStatusesSql}
           ORDER BY expires_at, rowid LIMIT ${deadlineBatchSize}`,
        )
        .all(cutoff)
      const stops: CancellationTarget[] = []
      if (rows.length === 0) return { stops, more: false }
      // Notify workers only after the transaction commits. A failed batch must be retryable.
      return db.transaction(() => {
        let prune = false
        for (const row of rows) {
          const status = stopInTransaction(
            { id: TaskId.make(row.id), status: decodeTaskStatus(row.status) },
            { dispatched: row.dispatched_at !== null, expired: true },
          )
          if (status === "cancelling") stops.push(cancellationTarget(row))
          if (status === "failed") prune = true
        }
        if (prune) pruneTerminalHistory()
        return { stops, more: rows.length === deadlineBatchSize }
      })()
    })

  const expireTasks = Effect.fn("RelayStore.expireTasks")(function* (
    notify?: (task: CancellationTarget) => void,
  ) {
    // Use one cutoff so new deadlines can't keep this sweep running indefinitely.
    const cutoff = now()
    for (;;) {
      const { stops, more } = yield* expireBatch(cutoff)
      for (const task of stops) notify?.(task)
      if (!more) return
      yield* Effect.promise(() => scheduler.yield())
    }
  })

  const assignTask = Effect.fn("RelayStore.assignTask")(function* (
    taskId: TaskId,
    options?: { readonly markDispatched?: boolean },
  ) {
    const timestamp = now()
    const markDispatched = options?.markDispatched === true ? 1 : 0
    const outcome = yield* persist("RelayStore.assignTask", () =>
      db.transaction(() => {
        const prior = db
          .query<
            Pick<TaskRow, "target_device_id" | "status" | "expires_at" | "dispatched_at"> & {
              readonly slot: string
            },
            [string]
          >(
            `SELECT target_device_id, status, expires_at, dispatched_at, ${slotColumn} AS slot
             FROM tasks WHERE id = ?`,
          )
          .get(taskId)
        if (
          prior?.status !== "queued" ||
          (prior.expires_at !== null &&
            taskDeadlinePassed({ expiresAt: Timestamp.make(prior.expires_at) }))
        )
          return undefined
        // Reconcile work already sent before a disconnect. While draining for an upgrade,
        // only start new children if a task on this device may be waiting for them.
        const updatedRow = db
          .query<TaskRow>(
            `UPDATE tasks SET status = 'assigned', updated_at = ?,
                 dispatched_at = CASE WHEN ? = 1 THEN COALESCE(dispatched_at, ?) ELSE dispatched_at END,
                 run_id = CASE
                 WHEN dispatched_at IS NOT NULL OR started_at IS NOT NULL OR (
                   provider = 'grok-bot' AND NOT EXISTS (
                     SELECT 1 FROM devices, json_each(devices.capabilities_json) capability
                     WHERE devices.id = tasks.target_device_id
                       AND json_extract(capability.value, '$.id') = 'task-clarification'
                   )
                 )
                   THEN run_id ELSE COALESCE(run_id, ?) END,
                 provider_session_id = CASE
                   WHEN provider = 'grok-bot' THEN NULL
                   WHEN started_at IS NULL AND EXISTS (
                     SELECT 1 FROM auth_sessions WHERE id = tasks.requester_id AND scope_json IS NOT NULL
                   ) THEN COALESCE((${scopedSessionSql("task")}), provider_session_id)
                   WHEN started_at IS NULL THEN COALESCE((
                     SELECT session_id FROM provider_sessions
                     WHERE thread_id = tasks.thread_id AND device_id = tasks.target_device_id
                       AND provider = tasks.provider
                   ), provider_session_id)
                   ELSE provider_session_id END
               WHERE id = ? AND status = 'queued' AND NOT EXISTS (
                 SELECT 1 FROM tasks active
                 WHERE active.target_device_id = ? AND active.id <> ?
                   AND ${slotColumn} = ?
                   AND active.status IN ${occupiedStatusesSql}
               ) AND NOT EXISTS (
                 SELECT 1 FROM device_operations active
                 WHERE active.target_device_id = ?
                   AND (active.status IN ('assigned', 'running') OR (
                     active.status = 'queued' AND tasks.dispatched_at IS NULL
                     AND (tasks.parent_task_id IS NULL OR NOT EXISTS (
                       SELECT 1 FROM tasks busy WHERE busy.target_device_id = tasks.target_device_id
                         AND busy.status IN ('assigned', 'running')
                     ))
                   ))
               )
               RETURNING *`,
          )
          .get(
            timestamp,
            markDispatched,
            timestamp,
            crypto.randomUUID(),
            taskId,
            prior.target_device_id,
            taskId,
            prior.slot,
            prior.target_device_id,
          )
        if (updatedRow === null) return undefined
        // Materialize and size-check the assignment before committing so a read failure cannot strand it.
        const attachments = taskAttachmentNames(db, taskId)
        const assignedTask = decodeTask(taskPayloadFromRow(updatedRow, attachments))
        const frame = JSON.stringify({
          _tag: "TaskAssigned",
          task: assignedTask,
        } satisfies SocketEvent)
        if (Buffer.byteLength(frame) > maxSocketPayloadBytes) {
          const error =
            "Task prompt, context, and clarification history exceed the 1 MiB transfer limit. Retry with a shorter prompt or context."
          const failedRow = db
            .query<TaskRow>(
              `UPDATE tasks SET status = 'failed', error = ?, completed_at = ?, updated_at = ?,
                 dispatched_at = ?, progress_note = NULL, progress_at = NULL
               WHERE id = ?
               RETURNING *`,
            )
            .get(error, timestamp, timestamp, prior.dispatched_at, taskId)
          recordTaskTraceEvent(taskId, "failed", error, timestamp)
          pruneTerminalHistory(taskId)
          return {
            claimed: false as const,
            work:
              failedRow === null
                ? assignedTask
                : decodeTask(taskPayloadFromRow(failedRow, attachments)),
          }
        }
        recordTaskTraceEvent(
          taskId,
          "assigned",
          "Relay dispatched the task over the device WebSocket",
          timestamp,
        )
        return {
          claimed: true as const,
          work: assignedTask,
          frame,
          previousDispatchedAt:
            prior.dispatched_at === null ? null : Timestamp.make(prior.dispatched_at),
        }
      })(),
    )
    if (outcome !== undefined) return outcome
    const work = yield* getTask(taskId).pipe(Effect.flatMap(expireTask))
    return { work, claimed: false as const }
  })

  // Worker events only need the current turn and its ownership. Read the prompt, context,
  // result and attachment names when a caller actually requests the full task.
  const taskState = Effect.fn("RelayStore.taskState")(function* (taskId: TaskId) {
    const state = yield* persist("RelayStore.taskState", () => {
      const row = db
        .query<ThreadTaskRow & Pick<TaskRow, "requester_id" | "dispatched_at">, [string]>(
          `SELECT ${threadTaskColumns}, requester_id, dispatched_at FROM tasks WHERE id = ?`,
        )
        .get(taskId)
      if (row === null) return null
      return {
        task: decodeThreadTask(threadTaskFields(row, [])),
        requester: row.requester_id,
        dispatchedAt: row.dispatched_at,
      }
    })
    if (state === null) return yield* unknownTask(taskId)
    return state
  })

  const requireTarget = Effect.fn("RelayStore.requireTarget")(function* (
    taskId: TaskId,
    deviceId: DeviceId,
  ) {
    const { task } = yield* taskState(taskId)
    if (task.targetDeviceId !== deviceId) {
      return yield* Effect.fail(
        new PersistenceError({
          operation: "RelayStore.requireTarget",
          message: `Task ${taskId} belongs to another device`,
        }),
      )
    }
    return task
  })

  const reportTaskProgress = Effect.fn("RelayStore.reportTaskProgress")(function* (
    taskId: TaskId,
    deviceId: DeviceId | undefined,
    note: TaskProgressInput["note"],
    runId?: TaskRunId,
  ): Effect.fn.Return<TaskProgress, PersistenceError | TaskProgressError> {
    if (deviceId !== undefined) {
      const progress = TaskProgress.make({ note, at: now() })
      const changed = yield* writeTaskMetadata("RelayStore.reportTaskProgress", () =>
        db.withoutSync(() =>
          db
            .query(
              `UPDATE tasks SET progress_note = ?, progress_at = ?, updated_at = ?
               WHERE id = ? AND target_device_id = ? AND status = 'running'
                 AND (? IS NULL OR run_id = ?)`,
            )
            .run(note, progress.at, progress.at, taskId, deviceId, runId ?? null, runId ?? null),
        ),
      )
      if (changed === 1) {
        notifyWaiters(traceChanges, taskId)
        return progress
      }
    }
    // Look up the target only to explain why the update failed.
    const task = yield* getTaskTarget(taskId)
    if (task.targetDeviceId !== deviceId) {
      return yield* new TaskProgressError({
        status: 403,
        message: "Only the target device can report progress",
      })
    }
    if (
      task.interrupted &&
      (runId === undefined || task.runId === undefined || task.runId === runId)
    )
      return yield* new TaskProgressError(awaitingWorker)
    return yield* new TaskProgressError({
      status: 409,
      message: "Only the current worker turn can report progress on a running task",
    })
  })

  const recordQuestion = Effect.fn("RelayStore.requestTaskInput")(function* (
    task: typeof ThreadTask.Type,
    deviceId: DeviceId,
    input: RequestTaskInput,
    dispatchedAt: string | null,
    turnFinished = false,
  ): Effect.fn.Return<TaskClarification, PersistenceError | TaskInputError> {
    if (task.targetDeviceId !== deviceId) {
      return yield* new TaskInputError({
        status: 403,
        message: "Only the target device can request input",
      })
    }
    if (taskDeadlinePassed(task))
      return yield* new TaskInputError({ status: 409, message: taskDeadlineError })
    const active =
      task.status === "running" ||
      (turnFinished && (task.status === "queued" || task.status === "assigned"))
    if (
      task.runId === input.runId &&
      !active &&
      isInterruptedRun(task.status, task.provider, task.startedAt, dispatchedAt)
    )
      return yield* new TaskInputError(awaitingWorker)
    if (!active || task.runId !== input.runId) {
      return yield* new TaskInputError({
        status: 409,
        message: "Input can only be requested by the current running turn",
      })
    }
    const device = yield* findRoutingDevice(deviceId)
    if (!device?.capabilities.some((capability) => capability.id === "task-clarification")) {
      return yield* new TaskInputError({
        status: 409,
        message: "Upgrade the target worker before requesting clarification",
      })
    }
    const history = task.clarifications ?? []
    const pending = history.at(-1)
    if (pending !== undefined && pending.answer === undefined) {
      if (pending.question === input.question) return pending
      return yield* new TaskInputError({
        status: 409,
        message: "This task already has an unanswered question",
      })
    }
    if (history.length >= maxTaskClarifications) {
      return yield* new TaskInputError({
        status: 409,
        message: `A task supports at most ${maxTaskClarifications} clarifications`,
      })
    }
    const question = TaskClarification.make({
      id: ClarificationId.make(crypto.randomUUID()),
      question: input.question,
      at: now(),
    })
    const changed = yield* persist("RelayStore.requestTaskInput", () =>
      db.transaction(() => {
        const result = db
          .query(
            `UPDATE tasks SET clarifications_json = ?, updated_at = ?
           WHERE id = ? AND status = ? AND run_id = ?
             AND COALESCE(clarifications_json, '[]') = ?`,
          )
          .run(
            JSON.stringify([...history, question]),
            question.at,
            task.id,
            task.status,
            input.runId,
            JSON.stringify(history),
          )
        if (result.changes === 1)
          recordTaskTraceEvent(
            task.id,
            "input_requested",
            "Worker requested clarification and is ending its turn",
            question.at,
          )
        return result.changes
      })(),
    )
    if (changed !== 1)
      return yield* new TaskInputError({
        status: 409,
        message: "Task changed while requesting input; check its status",
      })
    return question
  })

  const answerTaskInput = Effect.fn("RelayStore.answerTaskInput")(function* (
    taskId: TaskId,
    principal: AuthSession | "owner",
    input: AnswerTaskInput,
  ) {
    const { task, requester } = yield* taskState(taskId)
    if (principal !== "owner" && (principal.role !== "client" || requester !== principal.id)) {
      return yield* new TaskInputError({
        status: 403,
        message: "Only the original requester or relay owner can answer",
      })
    }
    const history = task.clarifications ?? []
    // The worker may have asked another question before a lost response is retried.
    const question = history.find((entry) => entry.id === input.requestId)
    if (question?.answer?.text === input.answer) return yield* getTask(taskId)
    if (taskDeadlinePassed(task))
      return yield* new TaskInputError({ status: 409, message: taskDeadlineError })
    if (task.status !== "needs_input" || question === undefined || question.answer !== undefined) {
      return yield* new TaskInputError({
        status: 409,
        message: "This question is no longer awaiting an answer; check task status",
      })
    }
    const timestamp = now()
    const answered = TaskClarification.make({
      ...question,
      answer: { text: input.answer, at: timestamp },
    })
    const changed = yield* persist("RelayStore.answerTaskInput", () =>
      db.transaction(() => {
        const result = db
          .query(
            `UPDATE tasks SET status = 'queued', run_id = ?, clarifications_json = ?, updated_at = ?,
             result = NULL, error = NULL, completed_at = NULL, progress_note = NULL, progress_at = NULL,
             started_at = CASE WHEN provider = 'grok-bot' THEN NULL ELSE started_at END,
             dispatched_at = NULL
           WHERE id = ? AND status = 'needs_input' AND clarifications_json = ?`,
          )
          .run(
            crypto.randomUUID(),
            JSON.stringify([...history.slice(0, -1), answered]),
            timestamp,
            taskId,
            JSON.stringify(history),
          )
        if (result.changes === 1) {
          recordTaskTraceEvent(
            taskId,
            "input_answered",
            "Requester answered the worker's question",
            timestamp,
          )
          recordTaskTraceEvent(taskId, "queued", "Task queued to resume with the answer", timestamp)
        }
        return result.changes
      })(),
    )
    if (changed !== 1)
      return yield* new TaskInputError({
        status: 409,
        message: "Task changed while answering; check its status",
      })
    return yield* getTask(taskId)
  })

  const matchesTaskRun = (task: typeof ThreadTask.Type, runId: TaskRunId | undefined): boolean =>
    task.runId === undefined ||
    task.runId === runId ||
    (runId === undefined && (task.clarifications?.length ?? 0) === 0)

  const acceptTask = Effect.fn("RelayStore.acceptTask")(function* (
    taskId: TaskId,
    deviceId: DeviceId,
    runId?: TaskRunId,
  ) {
    const current = yield* requireTarget(taskId, deviceId)
    if (current.status !== "assigned" || !matchesTaskRun(current, runId)) return current
    const timestamp = now()
    const updated = yield* persist(
      "RelayStore.acceptTask",
      db.transaction(() => {
        const row = db
          .query<ThreadTaskRow, [string, string, string, string | null]>(
            `UPDATE tasks SET status = 'running', started_at = COALESCE(started_at, ?), updated_at = ?
             WHERE id = ? AND status = 'assigned' AND run_id IS ? RETURNING ${threadTaskColumns}`,
          )
          .get(timestamp, timestamp, taskId, current.runId ?? null)
        if (row === null) return undefined
        recordTaskTraceEvent(
          taskId,
          "running",
          current.startedAt === undefined
            ? "Target device accepted the task and started the provider"
            : "Target device accepted the task again",
          timestamp,
        )
        return decodeThreadTask(threadTaskFields(row, []))
      }),
    )
    return updated ?? (yield* taskState(taskId)).task
  })

  const terminal = Effect.fn("RelayStore.terminal")(function* (
    taskId: TaskId,
    deviceId: DeviceId,
    status: "completed" | "failed" | "cancelled",
    result?: string,
    error?: string,
    providerSessionId?: string,
    attachments?: ReadonlyArray<InputAttachment>,
    runId?: TaskRunId,
  ) {
    const current = yield* requireTarget(taskId, deviceId)
    if (
      !matchesTaskRun(current, runId) ||
      (current.status === "cancelling" && status !== "cancelled") ||
      isTerminalTask(current)
    ) {
      return current
    }
    if (taskDeadlinePassed(current) && status !== "cancelled")
      return yield* getTask(taskId).pipe(Effect.flatMap(expireTask))
    // A worker stops a task unasked only at its deadline; its clock may run ahead of the relay's.
    const stoppedAtDeadline =
      status === "cancelled" &&
      (current.status === "cancelling"
        ? current.error === taskDeadlineError
        : current.expiresAt !== undefined)
    const finalStatus = stoppedAtDeadline ? "failed" : status
    const finalError = stoppedAtDeadline ? taskDeadlineError : error
    const timestamp = now()
    yield* persist("RelayStore.terminal", () =>
      db.transaction(() => {
        const saveProviderSession = () => {
          if (current.provider === "grok-bot" || providerSessionId === undefined) return
          db.query(
            `INSERT INTO provider_sessions (thread_id, device_id, provider, session_id, updated_at)
               SELECT ?, ?, ?, ?, ?
               WHERE NOT EXISTS (
                 SELECT 1 FROM tasks JOIN auth_sessions ON auth_sessions.id = tasks.requester_id
                 WHERE tasks.id = ? AND auth_sessions.scope_json IS NOT NULL
               )
               ON CONFLICT(thread_id, device_id, provider) DO UPDATE SET
               session_id = excluded.session_id, updated_at = excluded.updated_at`,
          ).run(current.threadId, deviceId, current.provider, providerSessionId, timestamp, taskId)
        }
        if (current.status === "needs_input" && status !== "cancelled") {
          if (current.provider === "grok-bot" || providerSessionId === undefined) return
          const updated = db
            .query(
              `UPDATE tasks SET provider_session_id = ?, started_at = COALESCE(started_at, ?),
                 updated_at = ?
                 WHERE id = ? AND status = 'needs_input' AND run_id IS ?`,
            )
            .run(providerSessionId, timestamp, timestamp, taskId, current.runId ?? null)
          if (updated.changes === 1) saveProviderSession()
          return
        }
        if (
          status !== "cancelled" &&
          current.clarifications?.at(-1)?.answer === undefined &&
          (current.clarifications?.length ?? 0) > 0
        ) {
          const changed = db
            .query(
              `UPDATE tasks SET status = 'needs_input', provider_session_id = ?,
               started_at = COALESCE(started_at, ?), updated_at = ?,
               progress_note = NULL, progress_at = NULL
               WHERE id = ? AND status = ? AND run_id IS ?`,
            )
            .run(
              current.provider === "grok-bot"
                ? null
                : (providerSessionId ?? current.providerSessionId ?? null),
              timestamp,
              timestamp,
              taskId,
              current.status,
              current.runId ?? null,
            )
          if (changed.changes === 1) {
            saveProviderSession()
            recordTaskTraceEvent(
              taskId,
              "needs_input",
              "Worker paused for clarification",
              timestamp,
            )
          }
          return
        }
        const recordStart = finalStatus === "completed" || providerSessionId !== undefined
        const updated = db
          .query(
            `UPDATE tasks SET status = ?, result = ?, error = ?, provider_session_id = ?,
             started_at = CASE WHEN ? THEN COALESCE(started_at, ?) ELSE started_at END,
             completed_at = ?, updated_at = ?, progress_note = NULL, progress_at = NULL WHERE id = ?
             AND status NOT IN ${terminalStatusesSql}
             AND (status <> 'needs_input' OR ? = 'cancelled')
             AND (status <> 'cancelling' OR ? = 'cancelled') AND run_id IS ?`,
          )
          .run(
            finalStatus,
            result ?? null,
            finalError ?? null,
            current.provider === "grok-bot"
              ? null
              : (providerSessionId ?? current.providerSessionId ?? null),
            Number(recordStart),
            timestamp,
            timestamp,
            timestamp,
            taskId,
            status,
            status,
            current.runId ?? null,
          )
        if (updated.changes !== 1) {
          return
        }
        db.query("DELETE FROM task_attachments WHERE task_id = ? AND direction = 'output'").run(
          taskId,
        )
        if (finalStatus === "completed") {
          if ((attachments?.length ?? 0) > maxTaskAttachments) {
            throw new Error(`A task supports at most ${maxTaskAttachments} output files`)
          }
          for (const attachment of attachments ?? []) {
            const data = Buffer.from(attachment.data, "base64")
            if (data.length < 1 || data.length > maxAttachmentBytes) {
              throw new Error(
                `Attachment ${attachment.name} must be 1 to ${maxAttachmentBytes} bytes`,
              )
            }
            db.query(
              "INSERT INTO task_attachments (task_id, name, direction, data) VALUES (?, ?, 'output', ?)",
            ).run(taskId, attachment.name, data)
          }
        }
        recordTaskTraceEvent(
          taskId,
          finalStatus,
          finalStatus === "completed"
            ? "Target device completed the task"
            : finalStatus === "failed"
              ? "Target device reported a task failure"
              : "Target device acknowledged cancellation",
          timestamp,
        )
        saveProviderSession()
        const content = result ?? finalError
        if (content !== undefined) {
          const role = finalStatus === "completed" ? "agent" : "system"
          db.query(
            `INSERT INTO messages (
                id, thread_id, role, kind, author_id, author_name, content, created_at,
                task_id, device_id
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            makeMessageId(),
            current.threadId,
            role,
            finalStatus === "failed" ? "error" : "chat",
            deviceId,
            finalStatus === "completed" ? providerName(current.provider) : "Cohall",
            content,
            timestamp,
            taskId,
            deviceId,
          )
          db.query("UPDATE threads SET updated_at = ? WHERE id = ?").run(
            timestamp,
            current.threadId,
          )
        }
        pruneTerminalHistory(taskId)
      })(),
    )
    return (yield* taskState(taskId)).task
  })

  const pauseTaskForInput = Effect.fn("RelayStore.pauseTaskForInput")(function* (
    taskId: TaskId,
    deviceId: DeviceId,
    input: RequestTaskInput,
  ): Effect.fn.Return<typeof ThreadTask.Type, PersistenceError | TaskInputError> {
    const task = yield* requireTarget(taskId, deviceId)
    if (
      task.runId !== input.runId ||
      (task.status !== "queued" && task.status !== "assigned" && task.status !== "running")
    )
      return task
    // A terminal reply can arrive before the reconnect assignment is accepted.
    return yield* recordQuestion(task, deviceId, input, null, true).pipe(
      Effect.andThen(
        terminal(taskId, deviceId, "completed", "", undefined, undefined, undefined, input.runId),
      ),
      // The worker ended this turn; a rejected question must not leave its slot occupied.
      Effect.catchTag("RelayStore.TaskInputError", (cause) =>
        terminal(
          taskId,
          deviceId,
          "failed",
          undefined,
          cause.message,
          undefined,
          undefined,
          input.runId,
        ),
      ),
    )
  })

  const cancelsBotRequests = (deviceId: string): boolean =>
    db
      .query(
        `SELECT 1 FROM devices, json_each(devices.capabilities_json) capability
         WHERE devices.id = ? AND json_extract(capability.value, '$.id') = 'bot-cancellation'`,
      )
      .get(deviceId) !== null

  const cancelInTransaction = (row: CancellationRow, rootId: TaskId, time: number) => {
    const status = decodeTaskStatus(row.status)
    if (terminalTaskStatuses.has(status)) return status
    const dispatched = row.dispatched_at !== null
    if (
      botRequestInFlight(row.provider, status, row.started_at !== null, dispatched) &&
      !cancelsBotRequests(row.target_device_id)
    ) {
      // A bot child on an older worker must finish on its own.
      if (row.id !== rootId) return status
      throw new BotCancellationError({
        status: 409,
        message:
          "The worker on this bot's computer is too old to cancel a request the bot may have received; upgrade it first",
      })
    }
    if (status === "cancelling") return status
    const id = TaskId.make(row.id)
    const expired = row.expires_at !== null && Date.parse(row.expires_at) <= time
    const updated = stopInTransaction({ id, status }, { dispatched, expired })
    if (updated === undefined) throw new Error(`Could not cancel task ${id}`)
    return updated
  }

  const requestCancellation = Effect.fn("RelayStore.requestCancellation")(function* (
    taskId: TaskId,
    notify?: (task: CancellationTarget) => void,
  ): Effect.fn.Return<Task, PersistenceError | BotCancellationError> {
    const { root, stops } = yield* Effect.try({
      try: db.transaction(() => {
        const columns =
          "tasks.id, status, provider, target_device_id, run_id, dispatched_at, started_at, expires_at"
        const row = db
          .query<CancellationRow>(`SELECT ${columns} FROM tasks WHERE id = ?`)
          .get(taskId)
        if (row === null) throw unknownTask(taskId)
        const time = Date.now()
        const status = cancelInTransaction(row, taskId, time)
        const root = taskInTransaction(taskId)
        const stops: CancellationTarget[] = []
        if (status === "cancelling") stops.push(cancellationTarget(row))
        if (
          status !== "cancelling" &&
          status !== "cancelled" &&
          !(
            status === "failed" &&
            root.error === taskDeadlineError &&
            taskDeadlinePassed(root, time)
          )
        )
          return { root, stops }
        // Only the caller needs the full parent. Child prompts and context can be hundreds of KiB each.
        const children = db
          .query<CancellationRow, [string, string]>(
            `WITH RECURSIVE descendants(id) AS (
               SELECT id FROM tasks WHERE parent_task_id = ?
               UNION SELECT tasks.id FROM tasks JOIN descendants ON tasks.parent_task_id = descendants.id
             )
             SELECT ${columns} FROM tasks JOIN descendants USING (id)
             WHERE tasks.id <> ?
               AND tasks.status IN ${outstandingStatusesSql}`,
          )
          .all(taskId, taskId)
        let prune = isTerminalTask(root) && root.status !== row.status
        for (const child of children) {
          const next = cancelInTransaction(child, taskId, time)
          if (next === "cancelling") stops.push(cancellationTarget(child))
          if (terminalTaskStatuses.has(next)) prune = true
        }
        if (prune) pruneTerminalHistory(isTerminalTask(root) ? root.id : undefined)
        return { root, stops }
      }),
      catch: (cause) =>
        cause instanceof BotCancellationError || cause instanceof PersistenceError
          ? cause
          : operationError("RelayStore.requestCancellation")(cause),
    })
    // A rollback must leave every worker running and eligible for the next attempt.
    for (const task of stops) notify?.(task)
    return root
  })

  const requeueTasksFor = Effect.fn("RelayStore.requeueTasksFor")(function* (deviceId: DeviceId) {
    const timestamp = now()
    yield* persist("RelayStore.requeueTasksFor", () =>
      db.transaction(() => {
        requeueInterruptedTasks(
          timestamp,
          "Target device disconnected before task completion",
          deviceId,
        )
      })(),
    )
  })

  const sessionFor = Effect.fn("RelayStore.sessionFor")(function* (
    threadId: ThreadId,
    deviceId: DeviceId,
    provider: Provider,
    requester?: AuthSessionId,
  ) {
    const row = yield* persist("RelayStore.sessionFor", () =>
      db
        .query<{ readonly session_id: string }>(
          requester === undefined
            ? `SELECT session_id FROM provider_sessions
           WHERE thread_id = ? AND device_id = ? AND provider = ?`
            : scopedSessionSql("input"),
        )
        .get(threadId, deviceId, provider, ...(requester === undefined ? [] : [requester])),
    )
    return row?.session_id
  })

  /** The thread's latest top-level coding turn, limited to `provider` when given. */
  const threadTurn = Effect.fn("RelayStore.threadTurn")(function* (
    threadId: ThreadId,
    provider?: Provider,
    requester?: AuthSessionId,
  ) {
    return yield* persist("RelayStore.threadTurn", () => {
      if (provider === "grok-bot") return undefined
      const root = latestRootFor(
        threadId,
        provider === undefined ? codingProviders : [provider],
        requester,
      )
      return root === undefined
        ? undefined
        : { deviceId: root.targetDeviceId, provider: root.provider }
    })
  })

  const createPairing = Effect.fn("RelayStore.createPairing")(function* (
    input: CreatePairingInput,
  ): Effect.fn.Return<PairingCredential, PersistenceError> {
    const roles = [...new Set(input.roles)]
    const token = secret("pair", input.scope !== undefined)
    const expiresAt = new Date(Date.now() + 10 * 60 * 1_000).toISOString()
    yield* persist("RelayStore.createPairing", () =>
      db
        .query(
          `INSERT INTO auth_pairings (token_hash, label, roles_json, expires_at, created_at, scope_json)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          tokenHash(token),
          input.label,
          JSON.stringify(roles),
          expiresAt,
          now(),
          input.scope === undefined ? null : JSON.stringify(input.scope),
        ),
    )
    return PairingCredential.make({ token, expiresAt: Timestamp.make(expiresAt) })
  })

  const sessionLifetimeMs = 90 * 24 * 60 * 60 * 1_000
  const sessionRenewalIntervalMs = 60 * 1_000

  const exchangePairing = Effect.fn("RelayStore.exchangePairing")(function* (
    token: string,
    mode?: ExchangePairingInput["mode"],
  ): Effect.fn.Return<PairingResult, PersistenceError | InvalidPairingError> {
    const timestamp = now()
    const expiresAt = new Date(Date.parse(timestamp) + sessionLifetimeMs).toISOString()
    const created = yield* persist("RelayStore.exchangePairing", () =>
      db.transaction(() => {
        const pairing = db
          .query<PairingRow, [string, string]>(
            `SELECT * FROM auth_pairings
             WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`,
          )
          .get(tokenHash(token), timestamp)
        if (
          pairing === null ||
          pairing.token_hash.startsWith("restricted:") !== (pairing.scope_json !== null)
        ) {
          return undefined
        }
        const roles = new Set(rolesFromRow(pairing))
        // Older clients omit the mode and receive all the roles on the invitation.
        if (mode === "worker" && !roles.has("device")) {
          return new InvalidPairingError({
            message:
              "This token is for a client. Retry with --client-only before the token expires.",
          })
        }
        if (mode === "client-only") {
          if (!roles.has("client")) {
            return new InvalidPairingError({
              message:
                "This token is for a worker. Pairing without --client-only replaces any existing worker and removes client access. For a client, request a client token.",
            })
          }
          roles.delete("device")
        }
        const deviceId = roles.has("device") ? makeDeviceId() : undefined
        const consumed = db
          .query("UPDATE auth_pairings SET used_at = ? WHERE token_hash = ? AND used_at IS NULL")
          .run(timestamp, pairing.token_hash)
        if (consumed.changes !== 1) {
          return undefined
        }
        return [...roles].map((role) => {
          const scope = role === "client" ? pairing.scope_json : null
          const sessionToken = secret("session", scope !== null)
          const row = {
            id: makeAuthSessionId(),
            token_hash: tokenHash(sessionToken),
            label: pairing.label,
            roles_json: JSON.stringify([role]),
            scope_json: scope,
            created_at: timestamp,
            expires_at: expiresAt,
            last_seen_at: timestamp,
            bound_device_id: deviceId ?? null,
            revoked_at: null,
          } satisfies AuthSessionRow
          db.query(
            `INSERT INTO auth_sessions (
                id, token_hash, label, roles_json, created_at, expires_at, last_seen_at,
                bound_device_id, scope_json
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            row.id,
            row.token_hash,
            row.label,
            row.roles_json,
            row.created_at,
            row.expires_at,
            row.last_seen_at,
            row.bound_device_id,
            row.scope_json,
          )
          return { token: sessionToken, row }
        })
      })(),
    )
    if (created instanceof InvalidPairingError) return yield* created
    if (created === undefined) {
      return yield* new InvalidPairingError({
        message:
          "Pairing credential is invalid, expired, or already used. Run cohall pair on the relay computer for a new one.",
      })
    }
    const credentials = yield* Effect.forEach(created, ({ token: sessionToken, row }) =>
      authSessionFromRow(row).pipe(Effect.map((session) => ({ token: sessionToken, session }))),
    )
    return PairingResult.make({ credentials })
  })

  const extendSession = Effect.fn("RelayStore.extendSession")(function* (sessionId: AuthSessionId) {
    const timestamp = now()
    const expiresAt = new Date(Date.parse(timestamp) + sessionLifetimeMs).toISOString()
    const row = yield* persist("RelayStore.renewAuthSession", () =>
      db.withoutSync(() => {
        // RETURNING can produce a row before commit fails. Read to completion before counting it.
        const [updated] = db
          .query<AuthSessionRow, [string, string, string, string]>(
            // A relay clock that runs behind must not expire credentials once it is corrected.
            `UPDATE auth_sessions SET last_seen_at = ?, expires_at = MAX(expires_at, ?)
             WHERE id = ? AND revoked_at IS NULL AND expires_at > ?
             RETURNING *`,
          )
          .all(timestamp, expiresAt, sessionId, timestamp)
        if (updated !== undefined) nonOverviewUpdates++
        return updated
      }),
    )
    return row === undefined ? undefined : yield* authSessionFromRow(row)
  })

  const renewIfDue = (session: AuthSessionRow, checkedAt: Timestamp) => {
    // Polls and heartbeats check every time. Only the timestamp write can wait.
    const checkedMs = Date.parse(checkedAt)
    const lastSeenAgeMs = checkedMs - Date.parse(session.last_seen_at)
    if (
      lastSeenAgeMs >= 0 &&
      lastSeenAgeMs < sessionRenewalIntervalMs &&
      Date.parse(session.expires_at) - checkedMs > sessionLifetimeMs - sessionRenewalIntervalMs
    ) {
      return authSessionFromRow(session)
    }
    return extendSession(AuthSessionId.make(session.id))
  }

  /** Renew only sessions belonging to an already authenticated connection. */
  const renewAuthSession = Effect.fn("RelayStore.renewAuthSession")(function* (
    sessionId: AuthSessionId,
  ) {
    const timestamp = now()
    const row = yield* persist("RelayStore.renewAuthSession", () =>
      db
        .query<AuthSessionRow, [string, string]>(
          "SELECT * FROM auth_sessions WHERE id = ? AND revoked_at IS NULL AND expires_at > ?",
        )
        .get(sessionId, timestamp),
    )
    if (row === null) return undefined
    return yield* renewIfDue(row, timestamp)
  })

  const authenticateSession = Effect.fn("RelayStore.authenticateSession")(function* (
    token: string,
    role: ConnectionRoleName,
  ) {
    const timestamp = now()
    const row = yield* persist("RelayStore.authenticateSession", () =>
      db
        .query<AuthSessionRow, [string, string]>(
          `SELECT * FROM auth_sessions
           WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?`,
        )
        .get(tokenHash(token), timestamp),
    )
    if (row === null || !rolesFromRow(row).includes(role)) {
      return undefined
    }
    return yield* renewIfDue(row, timestamp)
  })

  const listAuthSessions = Effect.fn("RelayStore.listAuthSessions")(function* (): Effect.fn.Return<
    ReadonlyArray<AuthSession>,
    PersistenceError
  > {
    return yield* persist("RelayStore.listAuthSessions", () => {
      const timestamp = now()
      const active = "revoked_at IS NULL AND expires_at > ?"
      const order = "ORDER BY created_at DESC, id LIMIT ?"
      // Sorting on a time-dependent expression would read and sort the whole history.
      const list = (condition: string, limit: number) =>
        db
          .query<AuthSessionRow, [string, number]>(
            `SELECT * FROM auth_sessions WHERE ${condition} ${order}`,
          )
          .all(timestamp, limit)
      const current = list(active, maxListedSessions)
      const rows =
        current.length === maxListedSessions
          ? current
          : current.concat(list(`NOT (${active})`, maxListedSessions - current.length))
      return rows.map(authSessionFromRowSync)
    })
  })

  const revokeAuthSession = Effect.fn("RelayStore.revokeAuthSession")(function* (
    sessionId: AuthSessionId,
  ) {
    const revokedAt = now()
    const result = yield* persist("RelayStore.revokeAuthSession", () =>
      db
        .query("UPDATE auth_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
        .run(revokedAt, sessionId),
    )
    if (result.changes !== 1) {
      return yield* Effect.fail(
        new PersistenceError({
          operation: "RelayStore.revokeAuthSession",
          message: `Unknown or already revoked session ${sessionId}`,
        }),
      )
    }
    revocations.emit(sessionId)
    const row = db
      .query<AuthSessionRow, [string]>("SELECT * FROM auth_sessions WHERE id = ?")
      .get(sessionId)
    if (row === null) {
      return yield* Effect.fail(
        new PersistenceError({
          operation: "RelayStore.revokeAuthSession.read",
          message: `Session ${sessionId} disappeared after revocation`,
        }),
      )
    }
    return yield* authSessionFromRow(row)
  })

  return {
    keyFile: db.keyFile,
    recover,
    requireOwnTask,
    checkDelegation,
    deviceConnection,
    pruneExpiredHistory,
    findRoutingDevice,
    routingDevices,
    workspaceTargets,
    toolTargets,
    routingOptions,
    listDevices,
    deviceOverview,
    deviceOverviewPage,
    // total_changes() tracks this connection. data_version tracks commits from other connections.
    overviewRevisions: persist("RelayStore.overviewRevisions", () => {
      const row = db
        .query<{ writes: number; data_version: number }>(
          "SELECT total_changes() AS writes, data_version FROM pragma_data_version",
        )
        .get()
      if (!row) return undefined
      return {
        page: `${row.writes}:${row.data_version}`,
        watch: `${row.writes - nonOverviewUpdates}:${row.data_version}`,
      }
    }),
    listDevicePage,
    usage,
    usagePage,
    forgetDevice,
    upsertDevice,
    heartbeat: (
      deviceId: DeviceId,
      status: "online" | "busy",
      bots?: Device["bots"],
      botsUnavailable?: boolean,
    ) => updateDeviceStatus(deviceId, status, bots, botsUnavailable),
    markDeviceOffline: (deviceId: DeviceId) => updateDeviceStatus(deviceId, "offline"),
    createDelegation,
    expireTasks,
    findDelegation,
    getTask,
    getTaskTurn,
    getTaskStatus,
    taskAncestors,
    getTaskTarget,
    awaitTaskChange,
    reportTaskProgress,
    requestTaskInput: (taskId: TaskId, deviceId: DeviceId, input: RequestTaskInput) =>
      taskState(taskId).pipe(
        Effect.flatMap(({ task, dispatchedAt }) =>
          recordQuestion(task, deviceId, input, dispatchedAt),
        ),
      ),
    pauseTaskForInput,
    answerTaskInput,
    listAttachments,
    readAttachment,
    inboxFor,
    listTasks,
    acknowledgeCompletion,
    clearInbox,
    traceTask,
    threadHistory,
    threadContext,
    pendingTasksFor,
    pendingCancellationsFor,
    assignTask,
    markTaskDispatched: (taskId: TaskId) =>
      persist("RelayStore.markTaskDispatched", () => {
        db.query(
          "UPDATE tasks SET dispatched_at = COALESCE(dispatched_at, ?) WHERE id = ? AND status = 'assigned'",
        ).run(now(), taskId)
      }),
    rollbackAssignment: (
      taskId: TaskId,
      options?: { readonly restoreDispatchedAt?: Timestamp | null },
    ) =>
      Effect.gen(function* () {
        const timestamp = now()
        const restoreDispatched = options !== undefined && "restoreDispatchedAt" in options ? 1 : 0
        yield* persist("RelayStore.rollbackAssignment", () =>
          db.transaction(() => {
            const result = db
              .query(
                `UPDATE tasks SET status = 'queued',
                   dispatched_at = CASE WHEN ? = 1 THEN ? ELSE dispatched_at END,
                   updated_at = ?
                 WHERE id = ? AND status = 'assigned'`,
              )
              .run(restoreDispatched, options?.restoreDispatchedAt ?? null, timestamp, taskId)
            if (result.changes === 0) return
            recordTaskTraceEvent(
              taskId,
              "requeued",
              "Target device was unavailable during dispatch",
              timestamp,
            )
          })(),
        )
        return yield* getTask(taskId)
      }),
    acceptTask,
    finishTask: (
      taskId: TaskId,
      deviceId: DeviceId,
      result: string,
      providerSessionId?: string,
      attachments?: ReadonlyArray<InputAttachment>,
      runId?: TaskRunId,
    ) =>
      terminal(
        taskId,
        deviceId,
        "completed",
        result,
        undefined,
        providerSessionId,
        attachments,
        runId,
      ),
    failTask: (
      taskId: TaskId,
      deviceId: DeviceId,
      error: string,
      runId?: TaskRunId,
      providerSessionId?: string,
    ) =>
      terminal(taskId, deviceId, "failed", undefined, error, providerSessionId, undefined, runId),
    acknowledgeCancellation: (taskId: TaskId, deviceId: DeviceId, runId?: TaskRunId) =>
      terminal(taskId, deviceId, "cancelled", undefined, undefined, undefined, undefined, runId),
    requestCancellation,
    requeueTasksFor,
    previewDeviceUpgrade: (id?: DeviceId) =>
      persist("RelayStore.previewDeviceUpgrade", () => upgradeTargets(id)),
    createUpgradeOperations,
    listOperations,
    getOperation,
    abandonOperation,
    pendingOperationsFor,
    assignOperation,
    assignOperations,
    acceptOperation,
    finishOperation,
    failOperation,
    requeueOperationsFor,
    sessionFor,
    threadTurn,
    createPairing,
    exchangePairing,
    authenticateSession,
    renewAuthSession,
    listAuthSessions,
    revokeAuthSession,
  }
}

// The relay is the sole writer. Count once per connection so pruning reads only excess rows.
// Updating the count in the same transaction also handles rollbacks.
const terminalCountSql = (table: "tasks" | "device_operations") => {
  const statuses = table === "tasks" ? terminalStatusesSql : terminalOperationsSql
  const pruneTracking =
    table !== "tasks"
      ? ""
      : `
    CREATE TEMP TABLE IF NOT EXISTS deferred_prunes (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS temp.deferred_prunes_thread ON deferred_prunes(thread_id);
    CREATE TEMP TABLE IF NOT EXISTS dirty_prune_threads (
      thread_id TEXT PRIMARY KEY
    ) WITHOUT ROWID;
    CREATE TEMP TABLE IF NOT EXISTS prune_state (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      completed_at TEXT,
      updated_at TEXT,
      task_id TEXT,
      full_scan INTEGER NOT NULL DEFAULT 1
    ) WITHOUT ROWID;
    INSERT OR IGNORE INTO temp.prune_state (id, full_scan) VALUES (1, 1);
    CREATE TEMP TRIGGER IF NOT EXISTS track_prune_tasks_insert AFTER INSERT ON main.tasks
      WHEN (SELECT full_scan FROM temp.prune_state) = 0
      BEGIN
        INSERT OR IGNORE INTO temp.dirty_prune_threads (thread_id)
          SELECT NEW.thread_id WHERE EXISTS (
            SELECT 1 FROM temp.deferred_prunes WHERE thread_id = NEW.thread_id
          );
        UPDATE temp.prune_state SET full_scan = 1
          WHERE (NEW.status IN ${statuses}
                 AND (NEW.completed_at IS NULL
                      OR (NEW.completed_at, NEW.updated_at, NEW.id) <= (completed_at, updated_at, task_id)))
             OR (NEW.parent_task_id IS NOT NULL
                 AND COALESCE((SELECT thread_id FROM main.tasks WHERE id = NEW.parent_task_id), NEW.thread_id) <> NEW.thread_id);
      END;
    CREATE TEMP TRIGGER IF NOT EXISTS track_prune_tasks_update
      AFTER UPDATE OF status, parent_task_id, completed_at, updated_at, thread_id ON main.tasks
      WHEN (SELECT full_scan FROM temp.prune_state) = 0
      BEGIN
        INSERT OR IGNORE INTO temp.dirty_prune_threads (thread_id)
          SELECT OLD.thread_id WHERE EXISTS (
            SELECT 1 FROM temp.deferred_prunes WHERE thread_id = OLD.thread_id
          );
        INSERT OR IGNORE INTO temp.dirty_prune_threads (thread_id)
          SELECT NEW.thread_id WHERE NEW.thread_id <> OLD.thread_id AND EXISTS (
            SELECT 1 FROM temp.deferred_prunes WHERE thread_id = NEW.thread_id
          );
        UPDATE temp.prune_state SET full_scan = 1
          WHERE (EXISTS (SELECT 1 FROM temp.deferred_prunes WHERE id = OLD.id)
                 AND (NEW.status NOT IN ${statuses}
                      OR NEW.completed_at IS NOT OLD.completed_at
                      OR NEW.updated_at IS NOT OLD.updated_at
                      OR NEW.thread_id <> OLD.thread_id))
             OR (NEW.status IN ${statuses}
                 AND (OLD.status NOT IN ${statuses}
                      OR NEW.completed_at IS NOT OLD.completed_at
                      OR NEW.updated_at IS NOT OLD.updated_at)
                 AND (NEW.completed_at IS NULL
                      OR (NEW.completed_at, NEW.updated_at, NEW.id) <= (completed_at, updated_at, task_id)))
             OR (NEW.parent_task_id IS NOT NULL
                 AND COALESCE((SELECT thread_id FROM main.tasks WHERE id = NEW.parent_task_id), NEW.thread_id) <> NEW.thread_id);
      END;
    CREATE TEMP TRIGGER IF NOT EXISTS track_prune_tasks_delete AFTER DELETE ON main.tasks
      WHEN (SELECT full_scan FROM temp.prune_state) = 0
      BEGIN
        DELETE FROM temp.deferred_prunes WHERE id = OLD.id;
        INSERT OR IGNORE INTO temp.dirty_prune_threads (thread_id)
          SELECT OLD.thread_id WHERE EXISTS (
            SELECT 1 FROM temp.deferred_prunes WHERE thread_id = OLD.thread_id
          );
      END;
  `
  return `
    CREATE TEMP TABLE IF NOT EXISTS terminal_${table}_count AS
      SELECT COUNT(*) AS total FROM ${table}
      WHERE status IN ${statuses};
    CREATE TEMP TRIGGER IF NOT EXISTS count_terminal_${table}_insert AFTER INSERT ON main.${table}
      WHEN NEW.status IN ${statuses}
      BEGIN UPDATE terminal_${table}_count SET total = total + 1; END;
    CREATE TEMP TRIGGER IF NOT EXISTS count_terminal_${table}_update AFTER UPDATE OF status ON main.${table}
      WHEN (NEW.status IN ${statuses}) <> (OLD.status IN ${statuses})
      BEGIN
        UPDATE terminal_${table}_count SET total = total
          + CASE WHEN NEW.status IN ${statuses} THEN 1 ELSE -1 END;
      END;
    CREATE TEMP TRIGGER IF NOT EXISTS count_terminal_${table}_delete AFTER DELETE ON main.${table}
      WHEN OLD.status IN ${statuses}
      BEGIN UPDATE terminal_${table}_count SET total = total - 1; END;
    ${pruneTracking}
  `
}

// Match the CLI's Unicode casing without requiring older relays to know cohall_lower.
const indexTargetAliases = (db: Database) => {
  const botAliases = (source: "devices" | "NEW" | "OLD") =>
    `json_each(${source}.bots_json) bot, json_each('["id","name"]') field`
  const add = `
    INSERT INTO device_bots (bot_alias, device_id)
    SELECT cohall_lower(bot.value ->> field.value), NEW.id FROM ${botAliases("NEW")}
    WHERE NEW.forgotten_at IS NULL ON CONFLICT DO NOTHING;`
  db.transaction(() => {
    db.exec(`
      DROP TABLE IF EXISTS temp.unicode_aliases;
      CREATE TEMP TABLE unicode_aliases (
        alias TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY(alias, id)
      ) WITHOUT ROWID;
      INSERT OR IGNORE INTO unicode_aliases
        SELECT cohall_lower(name), id FROM devices INDEXED BY devices_multibyte
        WHERE forgotten_at IS NULL AND (${multibyteAliases}) AND cohall_lower(name) <> lower(name)
        UNION ALL
        SELECT cohall_lower(hostname), id FROM devices INDEXED BY devices_multibyte
        WHERE forgotten_at IS NULL AND (${multibyteAliases}) AND cohall_lower(hostname) <> lower(hostname);
      CREATE INDEX temp.unicode_aliases_id ON unicode_aliases(id);
      DROP TABLE IF EXISTS temp.device_bots;
      CREATE TEMP TABLE device_bots (
        bot_alias TEXT NOT NULL, device_id TEXT NOT NULL,
        PRIMARY KEY(bot_alias, device_id)
      ) WITHOUT ROWID;
      INSERT OR IGNORE INTO device_bots (bot_alias, device_id)
        SELECT cohall_lower(bot.value ->> field.value), devices.id
        FROM devices INDEXED BY devices_bot_hosts, ${botAliases("devices")}
        WHERE forgotten_at IS NULL AND (${botHostsSql});
      CREATE TEMP TRIGGER IF NOT EXISTS device_bots_insert AFTER INSERT ON main.devices
      WHEN NEW.bots_json IS NOT NULL
      BEGIN ${add} END;
      CREATE TEMP TRIGGER IF NOT EXISTS device_bots_update AFTER UPDATE OF bots_json, forgotten_at ON main.devices
      WHEN NEW.bots_json IS NOT OLD.bots_json OR NEW.forgotten_at IS NOT OLD.forgotten_at
      BEGIN
        DELETE FROM device_bots WHERE device_id = OLD.id AND bot_alias IN (
          SELECT cohall_lower(bot.value ->> field.value) FROM ${botAliases("OLD")}
        );
        ${add}
      END;`)
  })()
}

const migrate = (db: Database): Effect.Effect<void, PersistenceError> =>
  persist("RelayStore.migrate", () => {
    db.exec("PRAGMA journal_mode = WAL")
    db.exec("PRAGMA foreign_keys = ON")
    db.exec("PRAGMA busy_timeout = 5000")
    db.exec(`
        CREATE TABLE IF NOT EXISTS devices (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, hostname TEXT NOT NULL,
          platform TEXT NOT NULL, architecture TEXT NOT NULL, status TEXT NOT NULL,
          providers_json TEXT NOT NULL, bots_json TEXT, capabilities_json TEXT NOT NULL,
          workspaces_json TEXT NOT NULL, version TEXT NOT NULL, last_seen_at TEXT NOT NULL,
          connected_at TEXT, forgotten_at TEXT, description TEXT, bots_unavailable INTEGER
        );
        CREATE TABLE IF NOT EXISTS threads (
          id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL, archived_at TEXT,
          default_device_id TEXT REFERENCES devices(id)
        );
        CREATE TABLE IF NOT EXISTS messages (
          id TEXT PRIMARY KEY, thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
          role TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'chat', author_id TEXT NOT NULL,
          author_name TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL,
          task_id TEXT, reply_to TEXT, device_id TEXT REFERENCES devices(id)
        );
        CREATE INDEX IF NOT EXISTS messages_thread_created_task ON messages(thread_id, created_at, task_id);
        DROP INDEX IF EXISTS messages_thread_created;
        CREATE INDEX IF NOT EXISTS messages_task_id ON messages(task_id);
        CREATE TABLE IF NOT EXISTS tasks (
          id TEXT PRIMARY KEY, thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
          prompt TEXT NOT NULL, context TEXT, provider TEXT NOT NULL, bot_id TEXT, status TEXT NOT NULL,
          source_device_id TEXT REFERENCES devices(id),
          requester_id TEXT, completion_seen_at TEXT,
          target_device_id TEXT NOT NULL REFERENCES devices(id), parent_task_id TEXT,
          workspace TEXT, provider_session_id TEXT, result TEXT, error TEXT,
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL, started_at TEXT, completed_at TEXT,
          dispatched_at TEXT, progress_note TEXT, progress_at TEXT,
          run_id TEXT, clarifications_json TEXT, expires_at TEXT
        );
        CREATE INDEX IF NOT EXISTS tasks_thread_created ON tasks(thread_id, created_at);
        CREATE INDEX IF NOT EXISTS tasks_thread_root_provider
          ON tasks(thread_id, provider, created_at) WHERE parent_task_id IS NULL;
        CREATE INDEX IF NOT EXISTS tasks_device_activity
          ON tasks(target_device_id, status, provider, created_at);
        DROP INDEX IF EXISTS tasks_target_status_provider;
        DROP INDEX IF EXISTS tasks_target_status;
        CREATE INDEX IF NOT EXISTS tasks_parent ON tasks(parent_task_id)
          WHERE parent_task_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS tasks_active_parent ON tasks(parent_task_id)
          WHERE parent_task_id IS NOT NULL AND status NOT IN ${terminalStatusesSql};
        CREATE INDEX IF NOT EXISTS tasks_terminal_history
          ON tasks(completed_at DESC, updated_at DESC, id DESC)
          WHERE status IN ${terminalStatusesSql};
        ${terminalCountSql("tasks")}
        CREATE TABLE IF NOT EXISTS task_requests (
          requester_id TEXT NOT NULL, request_id TEXT NOT NULL, input_hash TEXT NOT NULL,
          task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
          PRIMARY KEY(requester_id, request_id)
        );
        CREATE INDEX IF NOT EXISTS task_requests_retained_task
          ON task_requests(task_id) WHERE task_id IS NOT NULL;
        CREATE TABLE IF NOT EXISTS task_attachments (
          task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
          name TEXT NOT NULL, direction TEXT NOT NULL CHECK(direction IN ('input', 'output')),
          data BLOB NOT NULL CHECK(length(data) BETWEEN 1 AND ${maxAttachmentBytes}),
          PRIMARY KEY(task_id, direction, name)
        );
        CREATE TABLE IF NOT EXISTS task_trace_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
          kind TEXT NOT NULL, created_at TEXT NOT NULL, detail TEXT
        );
        CREATE INDEX IF NOT EXISTS task_trace_events_task_id
          ON task_trace_events(task_id, id);
        CREATE TABLE IF NOT EXISTS provider_sessions (
          thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
          device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
          provider TEXT NOT NULL, session_id TEXT NOT NULL, updated_at TEXT NOT NULL,
          PRIMARY KEY(thread_id, device_id, provider)
        );
        CREATE TABLE IF NOT EXISTS device_operations (
          id TEXT PRIMARY KEY, kind TEXT NOT NULL, status TEXT NOT NULL,
          target_device_id TEXT NOT NULL REFERENCES devices(id),
          requested_version TEXT NOT NULL, restart INTEGER NOT NULL,
          result TEXT, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
          completed_at TEXT
        );
        CREATE INDEX IF NOT EXISTS device_operations_target_status
          ON device_operations(target_device_id, status);
        CREATE INDEX IF NOT EXISTS device_operations_active_order
          ON device_operations(created_at DESC, id DESC) WHERE status IN ${activeOperationsSql};
        DROP INDEX IF EXISTS device_operations_active;
        CREATE INDEX IF NOT EXISTS device_operations_recent_order
          ON device_operations(created_at DESC, id DESC) WHERE status IN ${terminalOperationsSql};
        DROP INDEX IF EXISTS device_operations_recent;
        CREATE INDEX IF NOT EXISTS device_operations_history_order
          ON device_operations(completed_at, updated_at, id) WHERE status IN ${terminalOperationsSql};
        DROP INDEX IF EXISTS device_operations_history;
        ${terminalCountSql("device_operations")}
        CREATE TABLE IF NOT EXISTS auth_pairings (
          token_hash TEXT PRIMARY KEY, label TEXT NOT NULL, roles_json TEXT NOT NULL,
          expires_at TEXT NOT NULL, created_at TEXT NOT NULL, used_at TEXT
        );
        CREATE TABLE IF NOT EXISTS auth_sessions (
          id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, label TEXT NOT NULL,
          roles_json TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL, bound_device_id TEXT, revoked_at TEXT
        );
        -- UNIQUE already indexes token_hash.
        DROP INDEX IF EXISTS auth_sessions_token;
        CREATE INDEX IF NOT EXISTS auth_sessions_recent ON auth_sessions(created_at DESC, id, expires_at, revoked_at);
        CREATE INDEX IF NOT EXISTS auth_sessions_active
          ON auth_sessions(created_at DESC, id, expires_at)
          WHERE revoked_at IS NULL;
        CREATE INDEX IF NOT EXISTS auth_sessions_bound ON auth_sessions(bound_device_id)
          WHERE bound_device_id IS NOT NULL AND revoked_at IS NULL;
      `)
    for (const table of ["auth_pairings", "auth_sessions"]) {
      const columns = db.query<{ name: string }>(`PRAGMA table_info(${table})`).all()
      if (!columns.some((column) => column.name === "scope_json"))
        db.exec(`ALTER TABLE ${table} ADD COLUMN scope_json TEXT`)
    }
    const deviceColumns = db
      .query<{ readonly name: string }, []>("PRAGMA table_info(devices)")
      .all()
    if (!deviceColumns.some((column) => column.name === "forgotten_at")) {
      db.exec("ALTER TABLE devices ADD COLUMN forgotten_at TEXT")
    }
    if (!deviceColumns.some((column) => column.name === "bots_json")) {
      db.exec("ALTER TABLE devices ADD COLUMN bots_json TEXT")
    }
    if (!deviceColumns.some((column) => column.name === "bots_unavailable")) {
      db.exec("ALTER TABLE devices ADD COLUMN bots_unavailable INTEGER")
    }
    if (!deviceColumns.some((column) => column.name === "description")) {
      db.exec("ALTER TABLE devices ADD COLUMN description TEXT")
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS devices_workspace_root ON devices(${workspaceRootSql})
        WHERE forgotten_at IS NULL;
      CREATE INDEX IF NOT EXISTS devices_offline_routing
        ON devices(last_seen_at DESC, name COLLATE NOCASE, id, providers_json)
        WHERE status = 'offline' AND forgotten_at IS NULL;
      CREATE INDEX IF NOT EXISTS devices_connected_routing
        ON devices(name COLLATE NOCASE, id, providers_json)
        WHERE status <> 'offline' AND forgotten_at IS NULL;
      DROP INDEX IF EXISTS devices_offline;
      DROP INDEX IF EXISTS devices_connected;
      CREATE INDEX IF NOT EXISTS devices_name ON devices(name COLLATE NOCASE, id)
        WHERE forgotten_at IS NULL;
      CREATE INDEX IF NOT EXISTS devices_hostname ON devices(hostname COLLATE NOCASE, id)
        WHERE forgotten_at IS NULL;
      CREATE INDEX IF NOT EXISTS devices_bot_hosts ON devices(id)
        WHERE forgotten_at IS NULL AND (${botHostsSql});
      DROP INDEX IF EXISTS devices_extra_targets;
      CREATE INDEX IF NOT EXISTS devices_multibyte ON devices(id)
        WHERE forgotten_at IS NULL AND (${multibyteAliases});
      CREATE INDEX IF NOT EXISTS devices_unavailable ON devices(id)
        WHERE forgotten_at IS NULL AND bots_unavailable = 1;
    `)
    indexTargetAliases(db)
    const taskColumns = db.query<{ readonly name: string }, []>("PRAGMA table_info(tasks)").all()
    if (!taskColumns.some((column) => column.name === "expires_at"))
      db.exec("ALTER TABLE tasks ADD COLUMN expires_at TEXT")
    db.exec(
      `CREATE INDEX IF NOT EXISTS tasks_pending_deadline ON tasks(expires_at) WHERE status IN ${deadlineStatusesSql}`,
    )
    if (!taskColumns.some((column) => column.name === "run_id"))
      db.exec("ALTER TABLE tasks ADD COLUMN run_id TEXT")
    if (!taskColumns.some((column) => column.name === "clarifications_json"))
      db.exec("ALTER TABLE tasks ADD COLUMN clarifications_json TEXT")
    if (!taskColumns.some((column) => column.name === "progress_note")) {
      db.exec("ALTER TABLE tasks ADD COLUMN progress_note TEXT")
    }
    if (!taskColumns.some((column) => column.name === "progress_at")) {
      db.exec("ALTER TABLE tasks ADD COLUMN progress_at TEXT")
    }
    if (!taskColumns.some((column) => column.name === "bot_id")) {
      db.exec("ALTER TABLE tasks ADD COLUMN bot_id TEXT")
    }
    db.exec(`CREATE INDEX IF NOT EXISTS tasks_occupied_by_status
        ON tasks(target_device_id, status, ${slotColumn}) WHERE status IN ${occupiedStatusesSql};
      DROP INDEX IF EXISTS tasks_occupied_slots`)
    if (!taskColumns.some((column) => column.name === "requester_id")) {
      db.exec("ALTER TABLE tasks ADD COLUMN requester_id TEXT")
    }
    // History seeks by thread and usage pages seek by device. Only scoped clients
    // use these indexes, so owner tasks need neither entry.
    db.exec(`DROP INDEX IF EXISTS tasks_requester_activity;
      CREATE INDEX IF NOT EXISTS tasks_requester_updated
        ON tasks(requester_id, thread_id, updated_at) WHERE requester_id <> 'owner';
      CREATE INDEX IF NOT EXISTS tasks_requester_usage
        ON tasks(requester_id, target_device_id, status, provider) WHERE requester_id <> 'owner'`)
    // A restricted follow-up may have no saved session, even on a long thread.
    db.exec(`CREATE INDEX IF NOT EXISTS tasks_requester_session
        ON tasks(requester_id, thread_id, target_device_id, provider, updated_at)
        WHERE requester_id <> 'owner' AND started_at IS NOT NULL AND provider_session_id IS NOT NULL`)
    // Find this client's turns in creation order and check message ownership
    // without loading other clients' prompts or messages from a shared thread.
    db.exec(`CREATE INDEX IF NOT EXISTS tasks_requester_created
        ON tasks(requester_id, thread_id, created_at) WHERE requester_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS tasks_requester_root_provider
        ON tasks(requester_id, thread_id, provider, created_at)
        WHERE requester_id IS NOT NULL AND parent_task_id IS NULL;
      CREATE INDEX IF NOT EXISTS tasks_requester_membership
        ON tasks(requester_id, thread_id, id) WHERE requester_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS tasks_requester_recent
        ON tasks(requester_id, created_at, id, status) WHERE requester_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS tasks_requester_active
        ON tasks(requester_id, created_at, id)
        WHERE requester_id IS NOT NULL AND status NOT IN ${terminalStatusesSql}`)
    db.exec("DROP INDEX IF EXISTS tasks_requester_thread_updated")
    if (!taskColumns.some((column) => column.name === "completion_seen_at")) {
      db.exec("ALTER TABLE tasks ADD COLUMN completion_seen_at TEXT")
    }
    db.exec(`CREATE INDEX IF NOT EXISTS tasks_unseen_inbox
        ON tasks(requester_id, COALESCE(completed_at, updated_at), id)
        WHERE ${unseenInboxSql}`)
    db.exec("DROP INDEX IF EXISTS tasks_inbox")
    if (!taskColumns.some((column) => column.name === "dispatched_at")) {
      db.transaction(() => {
        db.exec("ALTER TABLE tasks ADD COLUMN dispatched_at TEXT")
        // Older queued Bot tasks may already be running with a lost acceptance event.
        db.exec(`UPDATE tasks SET dispatched_at = COALESCE(started_at, updated_at)
            WHERE ${outstandingRowsSql} AND provider = 'grok-bot'`)
      })()
    }
    // Scanning the queue must not read every pending prompt each time a worker frees a slot.
    db.exec(`CREATE INDEX IF NOT EXISTS tasks_pending_dispatch
        ON tasks(target_device_id, status, created_at, id, provider, bot_id,
                 run_id, parent_task_id, dispatched_at)
        WHERE status IN ${pendingStatusesSql}`)
    // Legacy coding assignments may be running even when their acceptance event was lost.
    db.exec(`UPDATE tasks SET dispatched_at = COALESCE(started_at, updated_at)
        WHERE ${outstandingRowsSql}
          AND provider <> 'grok-bot' AND dispatched_at IS NULL AND run_id IS NULL
          AND (status IN ('assigned', 'running') OR started_at IS NOT NULL OR EXISTS (
            SELECT 1 FROM task_trace_events
            WHERE task_id = tasks.id AND kind IN ('assigned', 'running')
          ))`)
  })

const acquireDatabase = <A extends { close(): void }>(operation: string, open: () => A) =>
  Effect.acquireRelease(persist(operation, open), (db) => Effect.sync(() => db.close()))

export const layer = (
  path: string,
  retainedTerminalTasks: RelayConfiguration["historyTaskLimit"] = 1_000,
) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      if (path !== ":memory:") yield* acquireDatabase("RelayStore.lock", () => lockRelay(path))
      const db = yield* acquireDatabase(
        "RelayStore.open",
        () => new Database(path, { initializeRelay: true }),
      )
      yield* migrate(db)
      return makeService(db, retainedTerminalTasks)
    }),
  )

export const layerFromDatabase = (db: Database, retainedTerminalTasks = 1_000) =>
  Layer.effect(Service, migrate(db).pipe(Effect.map(() => makeService(db, retainedTerminalTasks))))

export * as RelayStore from "./store.ts"
