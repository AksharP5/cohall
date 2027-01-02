import {
  AuthSessionId,
  AttachmentName,
  AttachmentDirection,
  Device,
  DeviceId,
  DeviceOverview,
  DeviceTargetHint,
  DeviceView,
  TaskCursor,
  OperationId,
  SocketEvent,
  maxSocketPayloadBytes,
  maxDevicePageDevices,
  largeDevicePageSize,
  pagedOverviewTagPrefix,
  defaultDevicePageSize,
  maxAuthTokenBytes,
  maxAttachmentBytes,
  maxErrorMessageLength,
  TaskId,
  TaskSnapshot,
  TaskWaitSeconds,
  ThreadId,
  decodeCreatePairingInput,
  decodeCreateTaskInput,
  decodeTaskProgressInput,
  decodeRequestTaskInput,
  decodeAnswerTaskInput,
  decodeCreateUpgradeOperationsInput,
  decodeExchangePairingInput,
  decodeSocketEvent,
  noVisibleDevicesError,
  previewThreadResults,
  relayStorageUnavailable,
  now,
  isSettledTask,
  taskSlot,
  version,
  type AuthSession,
  type CreateTaskInput,
  type DeviceId as DeviceIdType,
  type DeviceOperation,
  type Task,
  type TaskId as TaskIdType,
  type TaskTrace,
} from "@cohall/protocol"
import { Effect, ManagedRuntime, Schema, Schedule } from "effect"
import { createHash, hash, timingSafeEqual } from "node:crypto"
import { access, chmod } from "node:fs/promises"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { ListenOptions } from "node:net"
import { platform } from "node:os"
import { posix, win32 } from "node:path"
import { promisify } from "node:util"
import { constants, gzip } from "node:zlib"
import { WebSocketServer, type RawData } from "ws"
import { loadEnvironmentConfiguration, type RelayConfiguration } from "./config.ts"
import {
  Hub,
  clearCloseDeadline,
  closeSocket,
  sendSocketEvent,
  settleProbe,
  type ConnectionSocket,
} from "./hub.ts"
import { plaintextRelayWarning } from "./storage.ts"
import {
  RelayStore,
  type CancellationTarget,
  type PendingTask,
  type RoutingAvailability,
  type RoutingDevice,
  type RoutingMatch,
  type RoutingTool,
  type TaskChange,
} from "./store.ts"

export type PendingTaskLoad<T> =
  | { readonly _tag: "Task"; readonly task: T }
  | { readonly _tag: "Missing" | "Unavailable" }

export const dispatchPendingQueue = async <T>(options: {
  readonly tasks: ReadonlyArray<PendingTask>
  readonly requestedTaskId?: TaskIdType
  readonly hasDevice: () => boolean
  readonly loadTask: (taskId: TaskIdType) => Promise<PendingTaskLoad<T>>
  readonly dispatchTask: (task: T) => Promise<{ readonly task: T; readonly slotOccupied: boolean }>
}): Promise<{
  readonly hadUnavailable: boolean
  readonly claimError?: unknown
  readonly dispatched: ReadonlyMap<TaskIdType, T>
}> => {
  // A worker slot runs one task at a time, so skip the rest of its queue without loading prompts.
  const occupiedSlots = new Set<string>()
  const dispatched = new Map<TaskIdType, T>()
  let hadUnavailable = false
  let claimError: unknown
  for (const task of options.tasks) {
    const slot = taskSlot(task)
    if (occupiedSlots.has(slot)) continue
    if (!options.hasDevice()) break
    let loaded = await options.loadTask(task.id)
    if (loaded._tag === "Unavailable") loaded = await options.loadTask(task.id)
    if (loaded._tag === "Missing") continue
    if (loaded._tag !== "Task") {
      // Keep the slot blocked in this pass so later queued work cannot jump ahead of the head.
      hadUnavailable = true
      occupiedSlots.add(slot)
      continue
    }
    let outcome: { readonly task: T; readonly slotOccupied: boolean }
    try {
      outcome = await options.dispatchTask(loaded.task)
    } catch (cause: unknown) {
      // Treat a failed claim like an unavailable head so the slot retries without jumping ahead.
      hadUnavailable = true
      // An unrelated slot's retry must not turn a committed submission into an HTTP error.
      if (options.requestedTaskId === undefined || options.requestedTaskId === task.id)
        claimError ??= cause
      occupiedSlots.add(slot)
      continue
    }
    dispatched.set(task.id, outcome.task)
    if (outcome.slotOccupied) occupiedSlots.add(slot)
  }
  return {
    hadUnavailable,
    ...(claimError === undefined ? {} : { claimError }),
    dispatched,
  }
}

type RelayListenOptions = ListenOptions | { readonly fd: number }

class RequestError extends Schema.TaggedError<RequestError>()("Relay.RequestError", {
  status: Schema.Int,
  message: Schema.String,
}) {}

export const relayListenOptions = (
  configuration: Pick<RelayConfiguration, "host" | "port">,
  environment: NodeJS.ProcessEnv = process.env,
  pid = process.pid,
): RelayListenOptions => {
  const listenPid = Number(environment.LISTEN_PID)
  const listenFds = Number(environment.LISTEN_FDS)
  if (listenPid !== pid || !Number.isInteger(listenFds) || listenFds < 1) {
    return { host: configuration.host, port: configuration.port }
  }

  const descriptorNames = environment.LISTEN_FDNAMES?.split(":") ?? []
  const namedIndex = descriptorNames.indexOf("cohall-relay")
  if (namedIndex >= 0 && namedIndex < listenFds) {
    return { fd: 3 + namedIndex }
  }
  if (listenFds === 1) {
    return { fd: 3 }
  }
  throw new Error("Cohall received multiple systemd sockets but none was named cohall-relay")
}

interface RelayResponse {
  readonly status: number
  readonly body: string | Uint8Array
  readonly compression?: {
    readonly bytes: number
    pending?: Promise<Buffer | undefined>
  }
  readonly etag?: string
}

const json = (value: unknown, status = 200): RelayResponse => ({
  status,
  body: JSON.stringify(value),
})

const compressibleJson = (
  value: unknown,
  status = 200,
  gzipThreshold = 64 * 1024,
): RelayResponse => {
  const response = json(value, status)
  const bytes = Buffer.byteLength(response.body)
  return bytes < gzipThreshold ? response : { ...response, compression: { bytes } }
}

// Following a task repeats the same workspace paths and lifecycle events on every update.
const traceResponse = (trace: TaskTrace) => compressibleJson(trace, 200, 4 * 1024)

// Heartbeats change lastSeenAt even when the terminal would show the same list.
const watchFields = Object.keys(DeviceOverview.fields).filter((key) => key !== "lastSeenAt")

const makeOverviewReader = (store: RelayStore.Interface) => {
  const watches = new Map<AuthSessionId | undefined, { revision: string; etag: string }>()
  const pending = new Map<string, Effect.Effect<RelayResponse, RelayStore.PersistenceError>>()

  return Effect.fn("Relay.overviewPage")(function* (
    url: URL,
    validator: string | undefined,
    client: AuthSession | undefined,
  ) {
    const targets = client?.scope?.targets
    const cursor = url.searchParams.get("after")
    const after = cursor === null ? undefined : yield* pathId(DeviceId, cursor)
    const watch = after === undefined && url.searchParams.get("watch") === "1"
    const revisions = yield* store.overviewRevisions
    const scope = targets === undefined ? undefined : client?.id
    const currentTag = () => {
      const entry = watches.get(scope)
      return entry && entry.revision === revisions?.watch ? entry.etag : undefined
    }
    if (watch && validator && validator === currentTag())
      return { status: 304, body: "", etag: validator }

    // A heartbeat changes lastSeenAt even when a terminal can reuse its view.
    // Restricted lists fit in one batch. Keep those reads separate for each session.
    const key =
      targets === undefined && revisions
        ? `${revisions.page}:${after ?? (watch ? "watch" : "first")}`
        : undefined
    let read = key === undefined ? undefined : pending.get(key)
    if (!read) {
      read = store.deviceOverviewPage(targets, after).pipe(
        Effect.map((page) => {
          if (!watch) return compressibleJson(page)
          // A change on a later page leaves the first page's hash untouched.
          const etag = page.nextCursor
            ? (currentTag() ?? `${pagedOverviewTagPrefix}${crypto.randomUUID()}"`)
            : `W/"${hash("sha256", JSON.stringify(page.devices, watchFields), "base64url")}"`
          if (revisions) {
            if (watches.size >= 256 && !watches.has(scope)) watches.clear()
            watches.set(scope, { revision: revisions.watch, etag })
          }
          return { ...compressibleJson(page), etag }
        }),
      )
      if (key !== undefined) {
        // Keep just the tag once the last batch has been read.
        read = yield* read.pipe(
          Effect.ensuring(Effect.sync(() => pending.delete(key))),
          Effect.cached,
        )
        pending.set(key, read)
      }
    }
    const response = yield* read
    return response.etag && validator === response.etag
      ? { status: 304, body: "", etag: validator }
      : response
  })
}

const taskResponse = (
  url: URL,
  task: Task,
  status = 200,
  inboxPending?: boolean,
): RelayResponse => {
  if (url.searchParams.get("view") !== "status") return compressibleJson(task, status)
  const { clarifications, ...fields } = task
  return compressibleJson(
    TaskSnapshot.make({
      ...fields,
      ...(inboxPending === undefined ? {} : { inboxPending }),
      ...(task.status === "needs_input" && clarifications
        ? { clarifications: clarifications.slice(-1) }
        : {}),
    }),
    status,
  )
}

const requestBody = (request: IncomingMessage, limit: number): Promise<Buffer | undefined> => {
  if (request.method === "GET" || request.method === "HEAD") {
    return Promise.resolve(undefined)
  }
  return new Promise((resolve, reject) => {
    const chunks: Array<Buffer> = []
    let size = 0
    const cleanup = (): void => {
      request.off("data", onData)
      request.off("end", onEnd)
      request.off("error", onError)
    }
    const onData = (chunk: Buffer): void => {
      size += chunk.byteLength
      if (size <= limit) {
        chunks.push(chunk)
        return
      }
      cleanup()
      request.pause()
      reject(new Error(`Request body exceeded ${Math.floor(limit / 1024)} KiB`))
    }
    const onEnd = (): void => {
      cleanup()
      resolve(chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, size))
    }
    const onError = (cause: Error): void => {
      cleanup()
      reject(cause)
    }
    request.on("data", onData)
    request.once("end", onEnd)
    request.once("error", onError)
  })
}

export const maxTaskRequestBodyBytes = 3 * 1024 * 1024

const requestHead = (request: IncomingMessage) => {
  const url = new URL(request.url ?? "/", "http://cohall.local")
  if (url.username || url.password || request.method === "TRACE" || request.method === "TRACK")
    throw new Error("Invalid request")
  return { method: request.method, url, headers: request.headers }
}

type RequestHead = ReturnType<typeof requestHead>

interface RelayRequest extends RequestHead {
  readonly payload: Buffer | undefined
}

const maxUnauthenticatedBodyBytes = 64 * 1024

// A chunked body doesn't declare its size.
const hasLargeBody = ({ headers }: RequestHead): boolean =>
  headers["transfer-encoding"] !== undefined ||
  Number(headers["content-length"] ?? 0) > maxUnauthenticatedBodyBytes

const bodyLimit = (pathname: string): number => {
  if (pathname === "/api/auth/pair") return maxUnauthenticatedBodyBytes
  return pathname === "/api/tasks" ? maxTaskRequestBodyBytes : maxAttachmentBytes
}

const compress = promisify(gzip)

const sendResponse = async (
  target: ServerResponse,
  response: RelayResponse,
  stopping: AbortSignal,
): Promise<void> => {
  if (target.destroyed || target.headersSent || target.writableEnded) return
  const { status, body, compression, etag } = response
  target.statusCode = status
  if (etag !== undefined) target.setHeader("etag", etag)
  target.setHeader("cache-control", "no-store")
  target.setHeader("x-content-type-options", "nosniff")
  target.setHeader(
    "content-type",
    typeof body === "string" ? "application/json" : "application/octet-stream",
  )
  const end = (payload = body) => {
    if (target.destroyed || target.writableEnded) return
    // Shutdown can start during compression. Don't leave an idle connection holding it up.
    if (stopping.aborted) target.setHeader("connection", "close")
    target.end(payload)
  }
  // Keep Vary on both the snapshot and its 304. Avoid extra headers on small one-shot reads.
  if (compression || etag !== undefined) target.setHeader("vary", "Accept-Encoding")
  if (!compression) return end()
  const accepted = target.req.headers["accept-encoding"]
  if (!accepted?.split(",").some((item) => item.trim().toLowerCase() === "gzip")) return end()
  compression.pending ??= compress(body, { level: constants.Z_BEST_SPEED }).catch(() => undefined)
  const compressed = await compression.pending
  if (target.destroyed || target.headersSent || target.writableEnded) return
  if (!compressed || compressed.length >= compression.bytes) return end()
  target.setHeader("content-encoding", "gzip")
  end(compressed)
}

export const socketByteLength = (message: RawData): number => {
  if (Buffer.isBuffer(message)) return message.byteLength
  if (Array.isArray(message)) {
    let total = 0
    for (const chunk of message) total += chunk.byteLength
    return total
  }
  return message.byteLength
}

const socketText = (message: RawData): string => {
  if (Buffer.isBuffer(message)) {
    return message.toString("utf8")
  }
  if (message instanceof ArrayBuffer) {
    return Buffer.from(message).toString("utf8")
  }
  if (Array.isArray(message)) {
    return Buffer.concat(message).toString("utf8")
  }
  return Buffer.from(message).toString("utf8")
}

const rejectUpgrade = (socket: NodeJS.WritableStream, status: number, message: string): void => {
  socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  if ("destroy" in socket && typeof socket.destroy === "function") {
    socket.destroy()
  }
}

const body = <A, E, R>(
  request: RelayRequest,
  decode: (input: unknown) => Effect.Effect<A, E, R>,
): Effect.Effect<A, RequestError, R> =>
  Effect.try({
    try: () =>
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(request.payload)) as unknown,
    catch: () => new RequestError({ status: 400, message: "Expected a UTF-8 JSON request body" }),
  }).pipe(
    Effect.flatMap(decode),
    Effect.mapError((cause) =>
      cause instanceof RequestError
        ? cause
        : new RequestError({
            status: 400,
            message: (cause instanceof Error ? cause.message : String(cause)).slice(
              0,
              maxErrorMessageLength,
            ),
          }),
    ),
  )

const pathId = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  value: string,
): Effect.Effect<S["Type"], RequestError> =>
  Schema.decodeUnknownEffect(schema)(value).pipe(
    Effect.mapError(
      () => new RequestError({ status: 400, message: `Invalid identifier: ${value}` }),
    ),
  )

const connectedStatus = (status: Device["status"]) => (status === "busy" ? "busy" : "online")

// Workers without bot cancellation keep waiting for a bot past any deadline.
const deadlineCapability = (provider: Task["provider"]) =>
  provider === "grok-bot" ? "bot-cancellation" : "task-deadlines"

const providerHint = (devices: ReadonlyArray<Pick<RoutingDevice, "providers">>): string => {
  const providers = new Set(devices.flatMap((device) => device.providers))
  const choices = [...providers].filter((name) => name !== "grok-bot")
  if (choices.length > 0)
    return `To choose another provider, pass ${choices.map((name) => `--provider ${name}`).join(" or ")}.`
  return providers.has("grok-bot")
    ? "Run cohall bots to choose a named bot."
    : "Run cohall doctor on the worker to check installed providers."
}

const missingWorkspace =
  "No worker advertises this workspace. Use an absolute path under a root from cohall devices, or name the worker with --target for a symlink."

const workspaceMatcher = (workspace: string) => {
  const unixPath = posix.isAbsolute(workspace) ? posix.resolve(workspace) : undefined
  const isAbsoluteWindowsPath = win32.isAbsolute(workspace)
  // Ranking and error reporting can both need the same path comparison.
  type Location = Pick<RoutingDevice, "platform" | "workspaces">
  const matches = new WeakMap<Location, boolean>()
  return (device: Location): boolean => {
    const known = matches.get(device)
    if (known !== undefined) return known
    const found = device.workspaces.some(({ path }) => {
      if (device.platform === "windows") {
        if (!isAbsoluteWindowsPath || !win32.isAbsolute(path)) return false
        const child = win32.relative(path, workspace)
        return child !== ".." && !child.startsWith("..\\") && !win32.isAbsolute(child)
      }
      if (unixPath === undefined || !posix.isAbsolute(path)) return false
      const root = posix.resolve(path)
      return root === "/" || unixPath === root || unixPath.startsWith(root + "/")
    })
    matches.set(device, found)
    return found
  }
}

const deviceScorer = (input: CreateTaskInput, sourceDeviceId: DeviceIdType | undefined) => {
  const prompt = `${input.prompt} ${input.context ?? ""}`.toLowerCase()
  const needsXcode = /\b(xcode|ios|macos|swiftui|app store)\b/.test(prompt)
  const needsBrowser =
    /\b(browser|chrome|youtube|twitter|logged[- ]?in|signed[- ]?in|x\.com)\b/.test(prompt)
  const tools: RoutingTool[] = []
  if (needsXcode) tools.push("xcode")
  if (needsBrowser) tools.push("browser-session")
  const bonus = (tool: RoutingTool) => (tool === "xcode" ? 60 : 40)
  const idle = 100
  return {
    tools,
    max: (state: "connected" | "offline", available: ReadonlyArray<RoutingTool>) =>
      (state === "connected" ? idle : 0) + available.reduce((sum, tool) => sum + bonus(tool), 0),
    score: (device: RoutingDevice) => {
      let score = device.status === "offline" ? 0 : device.status === "busy" ? 90 : idle
      for (const tool of tools) {
        if (device.capabilities.some(({ id }) => id === tool)) score += bonus(tool)
      }
      return score - (sourceDeviceId === device.id ? 5 : 0)
    },
  }
}

export const resolveDelegation = (
  input: CreateTaskInput,
  sourceDeviceId?: DeviceIdType,
  restricted?: AuthSession,
): Effect.Effect<
  { readonly input: CreateTaskInput; readonly targetDeviceId: DeviceIdType },
  RequestError,
  RelayStore.Service
> =>
  Effect.gen(function* () {
    const store = yield* RelayStore.Service
    const ancestors =
      input.parentTaskId === undefined
        ? []
        : yield* store
            .taskAncestors(input.parentTaskId)
            .pipe(
              Effect.mapError((cause) => new RequestError({ status: 500, message: cause.message })),
            )
    const parent = ancestors.find((task) => task.id === input.parentTaskId)
    if (input.parentTaskId !== undefined && parent === undefined)
      return yield* new RequestError({ status: 404, message: `Unknown task ${input.parentTaskId}` })
    if (
      parent !== undefined &&
      input.threadId !== undefined &&
      input.threadId !== parent.threadId
    ) {
      return yield* new RequestError({
        status: 400,
        message: "A child task must use its parent's thread",
      })
    }
    // Completed children keep their status when an ancestor is cancelled.
    const cancelled = ancestors.find(
      (task) => task.status === "cancelling" || task.status === "cancelled",
    )
    if (cancelled !== undefined)
      return yield* new RequestError({
        status: 409,
        message:
          cancelled.id === input.parentTaskId
            ? "The parent task has been cancelled"
            : "An earlier task in the parent chain has been cancelled",
      })
    // A follow-up resumes the thread's latest coding turn with its provider, or with the
    // provider it names: only that provider's device holds a session for the thread.
    const threadTurn =
      parent === undefined && input.threadId !== undefined && input.botId === undefined
        ? yield* store
            .threadTurn(input.threadId, input.provider, restricted?.id)
            .pipe(
              Effect.mapError((cause) => new RequestError({ status: 500, message: cause.message })),
            )
        : undefined
    const provider =
      input.provider ?? (input.botId === undefined ? (threadTurn?.provider ?? "codex") : "grok-bot")
    // Children cannot outlive their parent's deadline.
    const expiresAt =
      parent?.expiresAt === undefined ||
      (input.expiresAt !== undefined && Date.parse(input.expiresAt) <= Date.parse(parent.expiresAt))
        ? input.expiresAt
        : parent.expiresAt
    const inheritsDeadline = expiresAt !== undefined && expiresAt !== input.expiresAt
    if (inheritsDeadline && Date.parse(expiresAt) <= Date.now())
      return yield* new RequestError({
        status: 409,
        message: "The parent task's deadline has passed",
      })
    const deadlineSource = inheritsDeadline ? " inherited from the parent task" : ""
    const resolvedInput =
      parent === undefined
        ? { ...input, provider }
        : {
            ...input,
            threadId: parent.threadId,
            ...(expiresAt === undefined ? {} : { expiresAt }),
          }
    const hasAttachments = (input.attachments?.length ?? 0) > 0
    if (hasAttachments && provider === "grok-bot") {
      return yield* new RequestError({
        status: 400,
        message: "File attachments require a coding provider",
      })
    }
    const slot = taskSlot({
      provider,
      ...(input.botId === undefined ? {} : { botId: input.botId }),
    })
    const blocked = new Set(
      ancestors
        .filter((task) => !isSettledTask(task) && taskSlot(task) === slot)
        .map((task) => task.targetDeviceId),
    )
    const allowed = restricted?.scope?.targets
    const lookup = (
      targets: ReadonlyArray<DeviceIdType> | undefined,
      availability?: RoutingAvailability,
      bestMatch?: RoutingMatch,
    ) =>
      store
        .routingDevices(resolvedInput, targets, availability, bestMatch)
        .pipe(Effect.mapError((cause) => new RequestError({ status: 500, message: cause.message })))
    const advertisesBot = (device: RoutingDevice) =>
      device.bots?.some((bot) => bot.id === input.botId) === true
    let target: RoutingDevice | undefined
    if (input.targetDeviceId !== undefined) {
      if (allowed !== undefined && !allowed.includes(input.targetDeviceId))
        return yield* new RequestError({
          status: 403,
          message: "This client cannot send work to that device",
        })
      target = yield* store
        .findRoutingDevice(input.targetDeviceId, input.botId)
        .pipe(Effect.mapError((cause) => new RequestError({ status: 500, message: cause.message })))
      if (target === undefined) {
        return yield* new RequestError({
          status: 404,
          message: `Unknown target device ${input.targetDeviceId}`,
        })
      }
      if (!target.providers.includes(provider)) {
        return yield* new RequestError({
          status: 409,
          message: `${target.name} does not advertise the ${provider} provider. ${input.botId === undefined ? providerHint([target]) : "Run cohall bots to update the bot list."}`,
        })
      }
      if (input.botId !== undefined && !advertisesBot(target)) {
        return yield* new RequestError({
          status: 404,
          message: `${target.name} does not advertise bot ${input.botId}; refresh the bot list`,
        })
      }
    } else if (input.botId !== undefined) {
      // A deadline must never choose between distinct conversations with the same bot ID.
      const visible = yield* lookup(allowed)
      if (visible.length === 0)
        return yield* new RequestError({ status: 409, message: noVisibleDevicesError })
      const hosts = visible.filter(
        (device) => device.providers.includes(provider) && advertisesBot(device),
      )
      target = hosts[0]
      if (target === undefined)
        return yield* new RequestError({
          status: 409,
          message: `No Cohall device advertises bot ${input.botId}; refresh the bot list`,
        })
      if (hosts.length > 1)
        return yield* new RequestError({
          status: 409,
          message: `Bot ${input.botId} is advertised by more than one device; select a device`,
        })
    }
    if (target !== undefined) {
      if (
        expiresAt !== undefined &&
        !target.capabilities.some((capability) => capability.id === deadlineCapability(provider))
      )
        return yield* new RequestError({
          status: 409,
          message: `${target.name} does not support task deadlines${deadlineSource}; upgrade its Cohall worker`,
        })
      if (
        hasAttachments &&
        !target.capabilities.some((capability) => capability.id === "task-attachments")
      ) {
        return yield* new RequestError({
          status: 409,
          message: `${target.name} does not support file attachments; upgrade its Cohall worker`,
        })
      }
      if (blocked.has(target.id)) {
        return yield* new RequestError({
          status: 409,
          message: `${target.name} cannot run this task while an unfinished parent occupies the same worker slot; select another device or bot`,
        })
      }
      return { input: resolvedInput, targetDeviceId: target.id }
    }
    const targets =
      allowed !== undefined || input.workspace === undefined
        ? allowed
        : yield* store
            .workspaceTargets(input.workspace)
            .pipe(
              Effect.mapError((cause) => new RequestError({ status: 500, message: cause.message })),
            )
    if (targets?.length === 0)
      return yield* new RequestError({ status: 409, message: missingWorkspace })
    const matchesWorkspace =
      input.workspace === undefined ? () => true : workspaceMatcher(input.workspace)
    const supportsProvider = (device: RoutingDevice) =>
      device.providers.includes(provider) &&
      (expiresAt === undefined ||
        device.capabilities.some((capability) => capability.id === deadlineCapability(provider)))
    const supportsFiles = (device: RoutingDevice) =>
      !hasAttachments ||
      device.capabilities.some((capability) => capability.id === "task-attachments")
    const eligible = (device: RoutingDevice) =>
      matchesWorkspace(device) && supportsProvider(device) && supportsFiles(device)
    const canAccept = (device: RoutingDevice) =>
      !device.atCapacity && !blocked.has(device.id) && eligible(device)

    // Only the previous worker can resume its provider session. Prompt hints cannot move it.
    if (
      threadTurn !== undefined &&
      (allowed === undefined || allowed.includes(threadTurn.deviceId))
    ) {
      const [previous] = yield* lookup([threadTurn.deviceId])
      if (previous !== undefined && eligible(previous)) {
        if (previous.status === "offline") {
          const alternatives = yield* lookup(targets, "connected", canAccept)
          if (alternatives.some(canAccept))
            return yield* new RequestError({
              status: 409,
              message: `This thread ran on ${previous.name}, which is offline. Pass --target ${previous.id} to queue the follow-up there, or choose another device to start a new session without the thread's history`,
            })
        }
        return { input: resolvedInput, targetDeviceId: previous.id }
      }
    }
    // Only read sleeping workers' capabilities and workspaces when no connected worker
    // can take the job.
    const { score: scoreDevice, max, tools } = deviceScorer(input, sourceDeviceId)
    const ranked = (state: "connected" | "offline") =>
      Effect.gen(function* () {
        const find = (ids: ReadonlyArray<DeviceIdType> | undefined, best: number) =>
          lookup(ids, state, (device) => scoreDevice(device) === best && canAccept(device))
        if (targets !== undefined || tools.length === 0)
          return yield* find(targets, max(state, tools))
        const { available, common, candidates } = yield* store
          .toolTargets(provider, state, tools)
          .pipe(
            Effect.mapError((cause) => new RequestError({ status: 500, message: cause.message })),
          )
        const bestOther = max(state, common)
        if (candidates.length > 0) {
          const matches = yield* find(candidates, max(state, available))
          // Workers outside this list can only score bonuses for common tools.
          if (matches.some((device) => scoreDevice(device) > bestOther && canAccept(device)))
            return matches
        }
        return yield* find(undefined, bestOther)
      })
    let visible = yield* ranked("connected")
    let hasRoom = visible.some(canAccept)
    if (!hasRoom) {
      const offline = yield* ranked("offline")
      hasRoom = offline.some(canAccept)
      visible = [...offline, ...visible]
    }
    const devices = input.workspace === undefined ? visible : visible.filter(matchesWorkspace)
    if (devices.length === 0) {
      const options = yield* store
        .routingOptions(targets, input.workspace)
        .pipe(Effect.mapError((cause) => new RequestError({ status: 500, message: cause.message })))
      if (options.length === 0)
        return yield* new RequestError({ status: 409, message: noVisibleDevicesError })
      const matches = options.filter(matchesWorkspace)
      if (matches.length === 0)
        return yield* new RequestError({ status: 409, message: missingWorkspace })
      return yield* new RequestError({
        status: 409,
        message: `No matching Cohall device advertises the ${provider} provider. ${providerHint(matches)}`,
      })
    }
    const providerDevices = devices.filter(supportsProvider)
    const candidates = hasAttachments ? providerDevices.filter(supportsFiles) : providerDevices
    let selected: RoutingDevice | undefined
    let highestScore = -Infinity
    for (const device of candidates) {
      if (blocked.has(device.id) || (hasRoom && device.atCapacity)) continue
      const score = scoreDevice(device)
      if (score > highestScore) {
        highestScore = score
        selected = device
      }
    }
    if (selected === undefined) {
      return yield* new RequestError({
        status: 409,
        message:
          candidates.length > 0
            ? "No available delegation target avoids an unfinished parent's worker slot; select another device or bot"
            : hasAttachments && providerDevices.length > 0
              ? `No Cohall device advertising the ${provider} provider supports file attachments; upgrade a Cohall worker`
              : `No Cohall device advertising the ${provider} provider supports task deadlines${deadlineSource}; upgrade a Cohall worker`,
      })
    }
    return { input: resolvedInput, targetDeviceId: selected.id }
  })

type Principal = "owner" | AuthSession

export const canReadTaskAttachments = (
  principal: Principal,
  task: Pick<Task, "targetDeviceId">,
): boolean =>
  principal === "owner" || principal.role === "client" || principal.deviceId === task.targetDeviceId

type DispatchTask = Pick<
  Task,
  "provider" | "runId" | "inputAttachmentNames" | "clarifications" | "expiresAt"
>
type DispatchDevice = Pick<Device, "capabilities">

// Hold deadline and resumed work for a capable worker. Losing file support alone fails the task.
const missingDispatchCapability = (task: DispatchTask, device?: DispatchDevice) => {
  const supports = (id: string) => device?.capabilities.some((capability) => capability.id === id)
  if (task.expiresAt !== undefined && !supports(deadlineCapability(task.provider)))
    return "task-deadlines"
  if (
    ((task.clarifications?.length ?? 0) > 0 ||
      (task.provider === "grok-bot" && task.runId !== undefined)) &&
    !supports("task-clarification")
  )
    return "task-clarification"
  if ((task.inputAttachmentNames?.length ?? 0) > 0 && !supports("task-attachments"))
    return "task-attachments"
  return undefined
}

export const canDispatchTaskToDevice = (
  task: DispatchTask,
  device: DispatchDevice | undefined,
): boolean => missingDispatchCapability(task, device) === undefined

export interface RunningRelay {
  readonly baseUrl: string
  readonly port: number
  readonly shutdown: () => Promise<void>
}

export const startRelayServer = async (
  configuration: RelayConfiguration,
  options: { readonly quiet?: boolean; readonly registerSignals?: boolean } = {},
): Promise<RunningRelay> => {
  if (!options.quiet) process.umask(0o077)
  const runtime = ManagedRuntime.make(
    RelayStore.layer(configuration.databasePath, configuration.historyTaskLimit),
  )
  const run = <A, E>(effect: Effect.Effect<A, E, RelayStore.Service>): Promise<A> =>
    runtime.runPromise(effect)
  const store = await run(RelayStore.Service)
  if (!options.quiet) {
    if (store.keyFile)
      console.warn(
        `Encrypted relay. Save a private copy of ${store.keyFile} separately from the data and backups. Without it, you can't restore them.`,
      )
    else console.warn(plaintextRelayWarning)
  }
  if (
    platform() !== "win32" &&
    (await access(configuration.databasePath)
      .then(() => true)
      .catch(() => false))
  ) {
    await chmod(configuration.databasePath, 0o600)
  }

  const hub = new Hub()
  const stopping = new AbortController()
  const overviewPage = makeOverviewReader(store)
  const taskResponses = new WeakMap<TaskSnapshot | Task, RelayResponse>()
  const fullTraces = new WeakMap<TaskChange, RelayResponse>()
  const commandTraces = new WeakMap<TaskChange, RelayResponse>()
  let connections = 0
  const unauthenticated = new Set<ConnectionSocket>()
  const dropOldestUnauthenticated = (): boolean => {
    for (const socket of unauthenticated) {
      unauthenticated.delete(socket)
      if (hub.isAuthorized(socket)) continue
      socket.terminate()
      return true
    }
    return false
  }

  const tokenDigest = (token: string): Buffer => createHash("sha256").update(token).digest()
  const ownerToken = (token: string): boolean =>
    timingSafeEqual(tokenDigest(token), tokenDigest(configuration.token))

  // A storage failure says nothing about the credential, so callers report it as temporary.
  const authenticate = async (
    token: string,
    role: "client" | "device",
  ): Promise<Principal | "unavailable" | undefined> => {
    if (ownerToken(token)) {
      return "owner"
    }
    return run(
      Effect.gen(function* () {
        const store = yield* RelayStore.Service
        return yield* store.authenticateSession(token, role)
      }),
    ).catch(() => "unavailable" as const)
  }
  const unavailable = () => json({ error: relayStorageUnavailable }, 503)

  const principalFor = async (
    request: RequestHead,
    allowDevice = false,
  ): Promise<Principal | "unavailable" | undefined> => {
    const authorization = request.headers.authorization
    if (authorization?.startsWith("Bearer ") !== true) {
      return undefined
    }
    const token = authorization.slice("Bearer ".length)
    return (
      (await authenticate(token, "client")) ??
      (allowDevice ? authenticate(token, "device") : undefined)
    )
  }

  const sendCancellation = (task: CancellationTarget): void => {
    hub.sendToDevice(
      task.targetDeviceId,
      SocketEvent.make({
        _tag: "CancelTask",
        taskId: task.id,
        ...(task.runId === undefined ? {} : { runId: task.runId }),
      }),
    )
  }

  const unassignedTask = (task: Task) => {
    // An interrupted turn can expire while checking capabilities or claiming it.
    if (task.status === "cancelling") sendCancellation(task)
    return { task, slotOccupied: !isSettledTask(task) }
  }

  const dispatchTask = async (
    task: Task,
  ): Promise<{ readonly task: Task; readonly slotOccupied: boolean }> => {
    const store = await run(RelayStore.Service)
    if (!canDispatchTaskToDevice(task, undefined)) {
      const device = await Effect.runPromise(store.findRoutingDevice(task.targetDeviceId))
      const missing = missingDispatchCapability(task, device)
      if (missing === "task-deadlines" || missing === "task-clarification") {
        return { task, slotOccupied: false }
      }
      if (missing === "task-attachments") {
        const updated = await Effect.runPromise(
          store
            .failTask(
              task.id,
              task.targetDeviceId,
              "Target worker no longer supports task file attachments. Upgrade the worker and retry.",
              task.runId,
            )
            .pipe(Effect.andThen(store.getTask(task.id))),
        )
        return unassignedTask(updated)
      }
    }
    const channel = hub.openChannel(task.targetDeviceId)
    if (channel === undefined) return { task, slotOccupied: false }
    // Claim, materialize, size-check, and mark dispatched in one transaction so failures cannot strand work.
    const assignment = Effect.runSync(store.assignTask(task.id, { markDispatched: true }))
    const assigned = assignment.work
    if (!assignment.claimed || assigned.status !== "assigned") return unassignedTask(assigned)
    const sendOutcome = channel.send(assignment.frame)
    if (sendOutcome === "sent") {
      return { task: assigned, slotOccupied: true }
    }
    return {
      task: Effect.runSync(
        store.rollbackAssignment(
          task.id,
          sendOutcome === "not_sent"
            ? { restoreDispatchedAt: assignment.previousDispatchedAt }
            : undefined,
        ),
      ),
      slotOccupied: false,
    }
  }

  const retryDispatchDevices = new Set<DeviceIdType>()

  const loadPendingTask = (taskId: TaskIdType): Promise<PendingTaskLoad<Task>> =>
    run(
      Effect.gen(function* () {
        const store = yield* RelayStore.Service
        return yield* store.getTask(taskId).pipe(
          Effect.map((task) => ({ _tag: "Task", task }) as const),
          Effect.catchTag("RelayStore.PersistenceError", (cause) =>
            Effect.succeed({
              _tag: cause.missingRecord === "task" ? "Missing" : "Unavailable",
            } as const),
          ),
        )
      }),
    )

  const dispatchPendingTasks = async (
    deviceId: DeviceIdType,
    preloaded?: Task,
  ): Promise<ReadonlyMap<TaskIdType, Task>> => {
    if (!hub.hasDevice(deviceId)) {
      retryDispatchDevices.delete(deviceId)
      return new Map()
    }
    let tasks: ReadonlyArray<PendingTask>
    try {
      tasks = await run(
        Effect.gen(function* () {
          const store = yield* RelayStore.Service
          return yield* store.pendingTasksFor(deviceId)
        }),
      )
    } catch (cause: unknown) {
      retryDispatchDevices.add(deviceId)
      throw cause
    }
    const { hadUnavailable, claimError, dispatched } = await dispatchPendingQueue({
      tasks,
      ...(preloaded === undefined ? {} : { requestedTaskId: preloaded.id }),
      hasDevice: () => hub.hasDevice(deviceId),
      loadTask: (taskId) =>
        preloaded !== undefined && preloaded.id === taskId
          ? Promise.resolve({ _tag: "Task", task: preloaded } as const)
          : loadPendingTask(taskId),
      dispatchTask,
    })
    if (hadUnavailable) retryDispatchDevices.add(deviceId)
    if (claimError !== undefined) throw claimError
    return dispatched
  }

  const dispatch = async (task: Task): Promise<Task> => {
    if (!hub.hasDevice(task.targetDeviceId)) return task
    const dispatched = await dispatchPendingTasks(task.targetDeviceId, task).catch(
      (cause: unknown) => {
        if (!(cause instanceof RelayStore.PersistenceError)) throw cause
        // The task or answer is already saved. The queue will retry assignment on the next tick.
        console.error(cause)
      },
    )
    const updated = dispatched?.get(task.id)
    if (updated !== undefined) return updated
    return Effect.runPromise(store.getTask(task.id)).catch(() => task)
  }

  const dispatchOperation = (operation: DeviceOperation, retrying: boolean): DeviceOperation => {
    const channel = hub.openChannel(operation.targetDeviceId)
    if (channel === undefined) return operation
    let assignment
    try {
      assignment = Effect.runSync(store.assignOperation(operation.id))
    } catch (cause: unknown) {
      if (!(cause instanceof RelayStore.PersistenceError)) throw cause
      // The upgrade is already durable. Keep its ID visible and retry the claim, not the request.
      retryDispatchDevices.add(operation.targetDeviceId)
      if (!retrying) console.error(cause)
      return operation
    }
    const { work: assigned, claimed } = assignment
    if (claimed && assigned.status === "assigned") {
      // A failed send closes the socket. Disconnect recovery requeues the claim even if storage is down.
      channel.send(SocketEvent.make({ _tag: "OperationAssigned", operation: assigned }))
    }
    return assigned
  }

  const dispatchOperations = (
    operations: ReadonlyArray<DeviceOperation>,
  ): ReadonlyArray<DeviceOperation> => {
    const candidates: Array<{
      readonly index: number
      readonly operation: DeviceOperation
      readonly channel: NonNullable<ReturnType<Hub["openChannel"]>>
    }> = []
    for (const [index, operation] of operations.entries()) {
      const channel = hub.openChannel(operation.targetDeviceId)
      if (channel !== undefined) candidates.push({ index, operation, channel })
    }
    if (candidates.length === 0) return operations
    let assignments
    try {
      assignments = Effect.runSync(
        store.assignOperations(candidates.map((candidate) => candidate.operation)),
      )
    } catch (cause: unknown) {
      if (!(cause instanceof RelayStore.PersistenceError)) throw cause
      // The upgrades are already durable. Keep their IDs visible and retry the claims, not the request.
      for (const candidate of candidates)
        retryDispatchDevices.add(candidate.operation.targetDeviceId)
      console.error(cause)
      return operations
    }
    const dispatched = [...operations]
    for (const [position, candidate] of candidates.entries()) {
      const assignment = assignments[position]
      if (assignment === undefined) continue
      dispatched[candidate.index] = assignment.work
      if (assignment.claimed && assignment.work.status === "assigned") {
        // A failed send closes the socket. Disconnect recovery requeues the claim even if storage is down.
        candidate.channel.send(
          SocketEvent.make({ _tag: "OperationAssigned", operation: assignment.work }),
        )
      }
    }
    return dispatched
  }

  const dispatchPending = async (deviceId: DeviceIdType): Promise<void> => {
    // Reconcile tasks the worker may still be running before an upgrade can occupy the device.
    const retrying = retryDispatchDevices.delete(deviceId)
    if (!hub.hasDevice(deviceId)) return
    await dispatchPendingTasks(deviceId)
    if (!hub.hasDevice(deviceId) || retryDispatchDevices.has(deviceId)) return
    try {
      for (const operation of Effect.runSync(store.pendingOperationsFor(deviceId))) {
        dispatchOperation(operation, retrying)
      }
    } catch (cause: unknown) {
      retryDispatchDevices.add(deviceId)
      throw cause
    }
  }

  const recordDisconnect = (deviceId: DeviceIdType): void => {
    run(
      Effect.gen(function* () {
        const store = yield* RelayStore.Service
        yield* store.requeueTasksFor(deviceId)
        yield* store.requeueOperationsFor(deviceId)
        yield* store.markDeviceOffline(deviceId)
      }),
    ).catch((cause: unknown) => {
      console.error(cause)
      // A full disk or locked database can clear up while the device stays away, and only its return would fix this.
      setTimeout(() => {
        if (!stopping.signal.aborted && !hub.hasDevice(deviceId)) recordDisconnect(deviceId)
      }, 5_000).unref()
    })
  }

  const sendError = (socket: ConnectionSocket, code: string, message: string): void => {
    sendSocketEvent(
      socket,
      SocketEvent.make({
        _tag: "Error",
        code: code.slice(0, 64),
        message: message.slice(0, maxErrorMessageLength),
      }),
    )
  }

  const handleSocketEvent = async (socket: ConnectionSocket, input: RawData): Promise<void> => {
    const event = await Effect.runPromise(
      Effect.try({
        try: () => JSON.parse(socketText(input)) as unknown,
        catch: () => new RequestError({ status: 400, message: "Invalid socket JSON" }),
      }).pipe(Effect.flatMap(decodeSocketEvent)),
    ).catch((cause: unknown) => {
      sendError(socket, "invalid_event", cause instanceof Error ? cause.message : String(cause))
      return undefined
    })
    if (event === undefined) {
      return
    }

    if (!hub.isAuthorized(socket)) {
      if (event._tag !== "Authenticate") {
        closeSocket(socket, 4003, "Authentication required")
        return
      }
      const principal = await authenticate(event.token, "device")
      if (principal === "unavailable") {
        closeSocket(socket, 1011, "Relay storage is unavailable")
        return
      }
      if (principal === undefined) {
        closeSocket(socket, 4003, "Authentication failed")
        return
      }
      if (hub.pendingConnections() >= 64) {
        closeSocket(socket, 4008, "Pending device connection limit reached")
        return
      }
      const attached = hub.attach(socket, {
        ...(principal === "owner" ? {} : { sessionId: principal.id }),
        ...(principal === "owner" || principal.deviceId === undefined
          ? {}
          : { boundDeviceId: principal.deviceId }),
        ...(principal === "owner" ? {} : { expiresAt: principal.expiresAt }),
      })
      if (!attached) {
        closeSocket(
          socket,
          4008,
          principal === "owner"
            ? "Credential connection limit reached"
            : "This pairing already has a worker connected, or its last connection hasn't closed yet",
        )
        return
      }
      socket.data.stageDeadline = setTimeout(() => {
        if (hub.deviceId(socket) === undefined) {
          closeSocket(socket, 4003, "Device registration timeout")
        }
      }, 5_000)
      sendSocketEvent(
        socket,
        SocketEvent.make({
          _tag: "Connected",
          serverVersion: version,
          connectedAt: now(),
          taskAttachments: true,
          taskClarification: true,
          taskDeadlines: true,
        }),
      )
      return
    }

    if (event._tag === "Authenticate") {
      return
    }
    if (event._tag === "DeviceHello") {
      const bound = hub.boundDeviceId(socket)
      if (bound !== undefined && bound !== event.device.id) {
        closeSocket(socket, 4003, "Device identity does not match its session")
        return
      }
      const device = Device.make({
        ...event.device,
        status: connectedStatus(event.device.status),
        connectedAt: now(),
        lastSeenAt: now(),
      })
      if (!hub.registerDevice(device.id, socket)) {
        closeSocket(socket, 4009, "Device is already connected")
        return
      }
      await run(
        Effect.gen(function* () {
          const store = yield* RelayStore.Service
          // Disconnect cleanup may have failed before this work was requeued.
          yield* store.requeueTasksFor(device.id)
          yield* store.requeueOperationsFor(device.id)
          yield* store.upsertDevice(device)
          // Replay outstanding stops once per connection. Each reply otherwise resends every other stop.
          const stops = yield* store.pendingCancellationsFor(device.id)
          for (const task of stops) sendCancellation(task)
        }),
      )
      await dispatchPending(device.id)
      return
    }

    const deviceId = hub.deviceId(socket)
    if (deviceId === undefined) {
      sendError(socket, "device_hello_required", "Send DeviceHello before device events")
      return
    }

    const taskTerminal =
      event._tag === "TaskFinished" ||
      event._tag === "TaskInputRequested" ||
      event._tag === "TaskFailed" ||
      event._tag === "TaskCancelled"
    const operationTerminal = event._tag === "OperationFinished" || event._tag === "OperationFailed"
    const processed = await run(
      Effect.gen(function* () {
        const store = yield* RelayStore.Service
        switch (event._tag) {
          case "DeviceHeartbeat":
            if (event.deviceId === deviceId) {
              const sessionId = hub.sessionId(socket)
              if (sessionId !== undefined) {
                const session = yield* store.renewAuthSession(sessionId)
                if (session === undefined) {
                  closeSocket(socket, 4003, "Session expired or revoked")
                  return
                }
                hub.updateSessionExpiry(socket, session.expiresAt)
              }
              yield* store.heartbeat(
                deviceId,
                connectedStatus(event.status),
                event.bots,
                event.botsUnavailable,
              )
            }
            return
          case "TaskAccepted":
            yield* store.acceptTask(event.taskId, deviceId, event.runId)
            return
          case "TaskFinished":
            return yield* store.finishTask(
              event.taskId,
              deviceId,
              event.result,
              event.providerSessionId,
              event.attachments,
              event.runId,
            )
          case "TaskInputRequested":
            return yield* store.pauseTaskForInput(event.taskId, deviceId, {
              runId: event.runId,
              question: event.question,
            })
          case "TaskFailed":
            return yield* store.failTask(
              event.taskId,
              deviceId,
              event.error,
              event.runId,
              event.providerSessionId,
            )
          case "TaskCancelled":
            return yield* store.acknowledgeCancellation(event.taskId, deviceId, event.runId)
          case "OperationAccepted":
            yield* store.acceptOperation(event.operationId, deviceId)
            return
          case "OperationFinished":
            yield* store.finishOperation(event.operationId, deviceId, event.result)
            return
          case "OperationFailed":
            yield* store.failOperation(event.operationId, deviceId, event.error)
            return
          case "Connected":
          case "TaskAssigned":
          case "TaskSettled":
          case "CancelTask":
          case "OperationAssigned":
          case "OperationSettled":
          case "Error":
            return
        }
      }),
    )
      .then((task) => ({ task }))
      .catch((cause: unknown) => {
        // History pruning must not leave workers replaying replies that can no longer be saved.
        if (
          cause instanceof RelayStore.PersistenceError &&
          ((taskTerminal && cause.missingRecord === "task") ||
            (operationTerminal && cause.missingRecord === "operation"))
        )
          return { task: undefined }
        sendError(socket, "event_failed", cause instanceof Error ? cause.message : String(cause))
        if (
          cause instanceof RelayStore.PersistenceError &&
          (taskTerminal || operationTerminal) &&
          cause.operation !== "RelayStore.requireTarget" &&
          cause.operation !== "RelayStore.requireOperationTarget"
        ) {
          // Reconnect so the worker replays the reply it still has pending.
          closeSocket(socket, 1011, "Could not persist worker reply")
        }
        return undefined
      })
    if (processed && taskTerminal) {
      sendSocketEvent(
        socket,
        SocketEvent.make({
          _tag: "TaskSettled",
          taskId: event.taskId,
          ...(event.runId === undefined ? {} : { runId: event.runId }),
        }),
      )
      if (processed.task?.status === "cancelling") {
        // A late reply can trigger expiry ahead of the deadline sweep. Never echo a stale stop acknowledgement.
        if (event._tag !== "TaskCancelled") sendCancellation(processed.task)
      } else await dispatchPending(deviceId)
    }
    if (processed && operationTerminal) {
      sendSocketEvent(
        socket,
        SocketEvent.make({ _tag: "OperationSettled", operationId: event.operationId }),
      )
      await dispatchPending(deviceId)
    }
    if (processed && event._tag === "DeviceHeartbeat" && retryDispatchDevices.has(deviceId)) {
      await dispatchPending(deviceId)
    }
  }

  const api = async (
    request: RelayRequest,
    disconnected: AbortSignal,
  ): Promise<RelayResponse | null> => {
    const { url } = request
    if (url.pathname === "/api/health" && request.method === "GET") {
      return json({
        ok: true,
        version,
        taskAttachments: true,
        taskProgress: true,
        taskClarification: true,
        taskDeadlines: true,
        taskIdempotency: true,
      })
    }
    if (url.pathname === "/api/auth/pair" && request.method === "POST") {
      return run(
        Effect.gen(function* () {
          const store = yield* RelayStore.Service
          const input = yield* body(request, decodeExchangePairingInput)
          return yield* store.exchangePairing(input.token, input.mode)
        }).pipe(
          Effect.map((value) => json(value, 201)),
          Effect.catchTags({
            "Relay.RequestError": (cause) =>
              Effect.succeed(json({ error: cause.message }, cause.status)),
            "RelayStore.InvalidPairingError": (cause) =>
              Effect.succeed(json({ error: cause.message }, 401)),
            "RelayStore.PersistenceError": () => Effect.succeed(unavailable()),
          }),
        ),
      )
    }

    if (url.pathname === "/api/device/credential" && request.method === "GET") {
      const authorization = request.headers.authorization
      const token =
        authorization?.startsWith("Bearer ") === true
          ? authorization.slice("Bearer ".length)
          : undefined
      const principal = token === undefined ? undefined : await authenticate(token, "device")
      if (principal === "unavailable") return unavailable()
      if (principal === undefined) {
        return json({ error: "Unauthorized" }, 401)
      }
      const id = principal === "owner" ? undefined : principal.deviceId
      if (id === undefined) return json({ ok: true })
      return run(
        Effect.gen(function* () {
          const store = yield* RelayStore.Service
          const device = yield* store.deviceConnection(id)
          return json(
            device === undefined ? { ok: true, deviceId: id, device: null } : { ok: true, device },
          )
        }),
      ).catch(unavailable)
    }

    const attachmentRoute =
      request.method === "GET" &&
      /^\/api\/tasks\/[^/]+\/attachments(?:\/[^/]+)?$/.test(url.pathname)
    const progressRoute =
      request.method === "POST" && /^\/api\/tasks\/[^/]+\/progress$/.test(url.pathname)
    const inputRoute =
      request.method === "POST" && /^\/api\/tasks\/[^/]+\/input$/.test(url.pathname)
    const principal = await principalFor(request, attachmentRoute || progressRoute || inputRoute)
    if (principal === "unavailable") return unavailable()
    if (principal === undefined) {
      return json({ error: "Unauthorized" }, 401)
    }
    const ownerOnly =
      url.pathname.startsWith("/api/auth/") || url.pathname.startsWith("/api/operations")
    if (ownerOnly && principal !== "owner") {
      return json({ error: "Owner token required" }, 403)
    }
    const sourceDeviceId = principal === "owner" ? undefined : principal.deviceId
    const restricted =
      principal !== "owner" && principal.scope !== undefined ? principal : undefined
    const targets = restricted?.scope?.targets

    const effect = Effect.gen(function* () {
      const store = yield* RelayStore.Service
      if (restricted !== undefined) {
        const taskId = url.pathname.match(/^\/api\/tasks\/([^/]+)/)?.[1]
        if (taskId !== undefined)
          yield* store.requireOwnTask(yield* pathId(TaskId, taskId), restricted.id)
      }
      const restrictedPairing = url.pathname === "/api/auth/pairings/restricted"
      if (
        (url.pathname === "/api/auth/pairings" || restrictedPairing) &&
        request.method === "POST"
      ) {
        const input = yield* body(request, decodeCreatePairingInput)
        if (restrictedPairing !== (input.scope !== undefined))
          return json(
            { error: "Use the restricted pairing route with an explicit client scope" },
            400,
          )
        return json(yield* store.createPairing(input), 201)
      }
      if (url.pathname === "/api/auth/sessions" && request.method === "GET") {
        return compressibleJson(yield* store.listAuthSessions())
      }
      const revoke = url.pathname.match(/^\/api\/auth\/sessions\/([^/]+)\/revoke$/)
      if (request.method === "POST" && revoke?.[1] !== undefined) {
        const id = yield* pathId(AuthSessionId, revoke[1])
        const session = yield* store.revokeAuthSession(id)
        hub.closeSession(id)
        return json(session)
      }
      if (url.pathname === "/api/devices/overview" && request.method === "GET") {
        if (url.searchParams.get("view") === "page") {
          return yield* overviewPage(url, request.headers["if-none-match"], restricted)
        }
        return json(yield* store.deviceOverview(targets))
      }
      if (url.pathname === "/api/devices/page" && request.method === "GET") {
        const after = url.searchParams.get("after")
        const view = url.searchParams.get("view") ?? "full"
        if (!Schema.is(DeviceView)(view))
          return yield* new RequestError({ status: 400, message: "Unknown device view" })
        const rawLimit = url.searchParams.get("limit")
        const limit = rawLimit === null ? undefined : Number(rawLimit)
        if (
          limit !== undefined &&
          (!Number.isInteger(limit) || limit < 1 || limit > maxDevicePageDevices)
        )
          return yield* new RequestError({
            status: 400,
            message: `Device page limit must be an integer from 1 to ${maxDevicePageDevices}`,
          })
        const hint = Schema.decodeUnknownOption(DeviceTargetHint)(request.headers["cohall-target"])
        const bots = url.searchParams.get("bots")
        // Clients request the old maximum for views that otherwise default to 16 rows.
        const largeSize = largeDevicePageSize(view)
        const defaultSize = defaultDevicePageSize(view)
        const large =
          largeSize > maxDevicePageDevices &&
          url.searchParams.get("large") === "1" &&
          (limit === undefined ||
            (defaultSize < maxDevicePageDevices && limit === maxDevicePageDevices))
        const pageSize = large ? largeSize : (limit ?? defaultSize)
        return compressibleJson(
          yield* store.listDevicePage(
            after === null ? undefined : yield* pathId(DeviceId, after),
            view,
            {
              ...(bots === "omit" || bots === "only" ? { bots } : {}),
              limit: pageSize,
              targets,
              ...(hint._tag === "Some" ? { target: hint.value } : {}),
            },
          ),
        )
      }
      if (url.pathname === "/api/devices" && request.method === "GET") {
        return json(yield* store.listDevices(targets))
      }
      if (url.pathname === "/api/usage" && request.method === "GET") {
        if (url.searchParams.get("view") === "page") {
          const after = url.searchParams.get("after")
          return compressibleJson(
            yield* store.usagePage(
              restricted?.id,
              after === null ? undefined : yield* pathId(DeviceId, after),
            ),
          )
        }
        return compressibleJson(yield* store.usage(restricted?.id))
      }
      if (url.pathname === "/api/operations" && request.method === "GET") {
        return compressibleJson(yield* store.listOperations())
      }
      const upgradeDevice = url.pathname.match(
        /^\/api\/operations\/devices\/([^/]+)\/upgrade$/,
      )?.[1]
      if (
        (request.method === "GET" || request.method === "POST") &&
        (upgradeDevice !== undefined || url.pathname === "/api/operations/upgrades")
      ) {
        const id = upgradeDevice === undefined ? undefined : yield* pathId(DeviceId, upgradeDevice)
        if (request.method === "GET") return json(yield* store.previewDeviceUpgrade(id))
        const input = yield* body(request, decodeCreateUpgradeOperationsInput)
        const operations = yield* store.createUpgradeOperations(input, id)
        return json(yield* Effect.try(() => dispatchOperations(operations)), 201)
      }
      const operationId = url.pathname.match(/^\/api\/operations\/([^/]+)$/)?.[1]
      if (request.method === "GET" && operationId !== undefined) {
        const id = yield* pathId(OperationId, operationId)
        return json(yield* store.getOperation(id))
      }
      const abandonOperation = url.pathname.match(/^\/api\/operations\/([^/]+)\/abandon$/)
      if (request.method === "POST" && abandonOperation?.[1] !== undefined) {
        const operation = yield* store.abandonOperation(
          yield* pathId(OperationId, abandonOperation[1]),
        )
        hub.sendToDevice(
          operation.targetDeviceId,
          SocketEvent.make({ _tag: "OperationSettled", operationId: operation.id }),
        )
        if (hub.hasDevice(operation.targetDeviceId)) {
          yield* Effect.tryPromise(() => dispatchPending(operation.targetDeviceId))
        }
        return json(operation)
      }
      const forgetDevice = url.pathname.match(/^\/api\/devices\/([^/]+)\/forget$/)
      if (request.method === "POST" && forgetDevice?.[1] !== undefined) {
        if (principal !== "owner") {
          return yield* new RequestError({ status: 403, message: "Owner token required" })
        }
        const id = yield* pathId(DeviceId, forgetDevice[1])
        if (hub.hasDevice(id)) {
          return yield* new RequestError({
            status: 409,
            message: `Device ${id} must be offline before it can be forgotten`,
          })
        }
        const forgotten = yield* store.forgetDevice(id)
        hub.closeDevice(id)
        return json(forgotten)
      }
      if (url.pathname === "/api/tasks" && request.method === "POST") {
        const requestedInput = yield* body(request, decodeCreateTaskInput)
        const existing = yield* store.findDelegation(requestedInput, principal)
        if (existing !== undefined) {
          const task =
            existing.task.status === "queued"
              ? yield* Effect.tryPromise(() => dispatch(existing.task))
              : existing.task
          return taskResponse(url, task, 200, existing.inboxPending)
        }
        if (restricted !== undefined) yield* store.checkDelegation(requestedInput, restricted)
        const { input, targetDeviceId: target } = yield* resolveDelegation(
          requestedInput,
          sourceDeviceId,
          restricted,
        )
        const providerSessionId =
          input.threadId === undefined || input.provider === "grok-bot"
            ? undefined
            : yield* store.sessionFor(
                input.threadId,
                target,
                input.provider ?? "codex",
                restricted?.id,
              )
        const task = yield* store.createDelegation(
          input,
          target,
          principal,
          providerSessionId,
          requestedInput,
        )
        return taskResponse(url, yield* Effect.tryPromise(() => dispatch(task)), 201)
      }
      if (
        (url.pathname === "/api/inbox" || url.pathname === "/api/tasks") &&
        request.method === "GET"
      ) {
        const after = url.searchParams.get("after") ?? undefined
        if (after !== undefined && !Schema.is(TaskCursor)(after))
          return yield* new RequestError({ status: 400, message: "Invalid page cursor" })
        if (url.pathname === "/api/inbox")
          return compressibleJson(yield* store.inboxFor(principal, after))
        const active = url.searchParams.get("active") === "1"
        return compressibleJson(yield* store.listTasks(principal, { active, after }))
      }
      if (url.pathname === "/api/inbox/ack" && request.method === "POST")
        return json(yield* store.clearInbox(principal))
      const acknowledge = url.pathname.match(/^\/api\/inbox\/([^/]+)\/ack$/)
      if (request.method === "POST" && acknowledge?.[1] !== undefined) {
        const id = yield* pathId(TaskId, acknowledge[1])
        const view = url.searchParams.get("view") === "receipt" ? "receipt" : "item"
        return json(yield* store.acknowledgeCompletion(id, principal, view))
      }
      const attachments = url.pathname.match(/^\/api\/tasks\/([^/]+)\/attachments$/)
      if (request.method === "GET" && attachments?.[1] !== undefined) {
        const id = yield* pathId(TaskId, attachments[1])
        const task = yield* store.getTaskTarget(id)
        if (!canReadTaskAttachments(principal, task)) {
          return yield* new RequestError({
            status: 403,
            message: "Device cannot read this task's attachments",
          })
        }
        return json(yield* store.listAttachments(id))
      }
      const attachment = url.pathname.match(/^\/api\/tasks\/([^/]+)\/attachments\/([^/]+)$/)
      if (
        attachment?.[1] !== undefined &&
        attachment[2] !== undefined &&
        request.method === "GET"
      ) {
        const id = yield* pathId(TaskId, attachment[1])
        const name = yield* Effect.try({
          try: () => decodeURIComponent(attachment[2]!),
          catch: () => new RequestError({ status: 400, message: "Invalid attachment name" }),
        }).pipe(Effect.flatMap((value) => pathId(AttachmentName, value)))
        const task = yield* store.getTaskTarget(id)
        if (!canReadTaskAttachments(principal, task)) {
          return yield* new RequestError({
            status: 403,
            message: "Device cannot read this task's attachments",
          })
        }
        const directionInput = url.searchParams.get("direction")
        const direction =
          directionInput === null ? undefined : yield* pathId(AttachmentDirection, directionInput)
        const data = yield* store.readAttachment(id, name, direction)
        return { status: 200, body: data }
      }
      const task = url.pathname.match(/^\/api\/tasks\/([^/]+)(\/trace)?$/)
      if (request.method === "GET" && task?.[1] !== undefined) {
        const id = yield* pathId(TaskId, task[1])
        const trace = task[2] !== undefined
        const view = url.searchParams.get("view")
        let key: TaskIdType | TaskChange = id
        const wait = url.searchParams.get("wait")
        const traceOptions = {
          includeRevision: wait !== null,
          omitBots: url.searchParams.get("bots") === "omit",
        }
        if (wait !== null) {
          const seconds = yield* Schema.decodeUnknownEffect(TaskWaitSeconds)(wait).pipe(
            Effect.mapError(
              () => new RequestError({ status: 400, message: "wait must be 1 to 25 seconds" }),
            ),
          )
          const after = trace ? url.searchParams.get("after") : undefined
          if (after === null) return traceResponse(yield* store.traceTask(id, traceOptions))
          const change = yield* store.awaitTaskChange(
            id,
            seconds,
            AbortSignal.any([disconnected, stopping.signal]),
            after,
            principal === "owner" ? undefined : principal,
          )
          if (disconnected.aborted) return null
          // The session may have been revoked even if the wait timed out.
          if (principal !== "owner") {
            const current = yield* Effect.promise(() => principalFor(request))
            if (current === "unavailable") return unavailable()
            if (current === undefined) return json({ error: "Unauthorized" }, 401)
            if (current !== "owner" && current.scope !== undefined)
              yield* store.requireOwnTask(id, current.id)
          }
          if (change._tag === "None" && after !== undefined && view === "changes") return json(null)
          if (change._tag === "Some" && change.value) key = change.value
        }
        if (trace) {
          // Only readers woken by the same event share a response, after authorization.
          const traces = traceOptions.omitBots ? commandTraces : fullTraces
          if (typeof key !== "string") {
            const previous = traces.get(key)
            if (previous) return previous
          }
          const response = traceResponse(yield* store.traceTask(id, traceOptions))
          if (typeof key !== "string") traces.set(key, response)
          return response
        }
        if (view === "turn") return json(yield* store.getTaskTurn(id))
        const result =
          view === "status" ? yield* store.getTaskStatus(key, principal) : yield* store.getTask(key)
        if (typeof key === "string") return compressibleJson(result)
        const previous = taskResponses.get(result)
        if (previous) return previous
        const response = compressibleJson(result)
        taskResponses.set(result, response)
        return response
      }
      const progress = url.pathname.match(/^\/api\/tasks\/([^/]+)\/progress$/)
      if (request.method === "POST" && progress?.[1] !== undefined) {
        const id = yield* pathId(TaskId, progress[1])
        const input = yield* body(request, decodeTaskProgressInput)
        const deviceId =
          principal === "owner"
            ? (yield* store.getTaskTarget(id)).targetDeviceId
            : principal.deviceId
        return json(yield* store.reportTaskProgress(id, deviceId, input.note, input.runId))
      }
      const cancel = url.pathname.match(/^\/api\/tasks\/([^/]+)\/cancel$/)
      const inputRequest = url.pathname.match(/^\/api\/tasks\/([^/]+)\/input$/)
      if (request.method === "POST" && inputRequest?.[1] !== undefined) {
        const id = yield* pathId(TaskId, inputRequest[1])
        const input = yield* body(request, decodeRequestTaskInput)
        const task = yield* store.getTaskTarget(id)
        const deviceId = principal === "owner" ? task.targetDeviceId : principal.deviceId
        if (deviceId === undefined)
          return yield* new RequestError({
            status: 403,
            message: "Only the target device can request input",
          })
        return json(yield* store.requestTaskInput(id, deviceId, input))
      }
      const answer = url.pathname.match(/^\/api\/tasks\/([^/]+)\/answer$/)
      if (request.method === "POST" && answer?.[1] !== undefined) {
        const task = yield* store.answerTaskInput(
          yield* pathId(TaskId, answer[1]),
          principal,
          yield* body(request, decodeAnswerTaskInput),
        )
        if (task.status !== "queued") return taskResponse(url, task)
        return taskResponse(
          url,
          yield* Effect.tryPromise({
            try: () => dispatch(task),
            catch: (cause) =>
              new RequestError({
                status: 500,
                message: cause instanceof Error ? cause.message : String(cause),
              }),
          }),
        )
      }
      if (request.method === "POST" && cancel?.[1] !== undefined) {
        const id = yield* pathId(TaskId, cancel[1])
        return taskResponse(url, yield* store.requestCancellation(id, sendCancellation))
      }
      const thread = url.pathname.match(/^\/api\/threads\/([^/]+)$/)
      if (request.method === "GET" && thread?.[1] !== undefined) {
        const id = yield* pathId(ThreadId, thread[1])
        const view = url.searchParams.get("view")
        if (view === "history") {
          const history = yield* store.threadHistory(id, restricted?.id)
          // Shortening a large repetitive result can otherwise make the transfer larger.
          if (url.searchParams.get("results") === "preview")
            return compressibleJson(previewThreadResults(history), 200, 4 * 1024)
          return compressibleJson(history)
        }
        return compressibleJson(
          yield* store.threadContext(id, view === "target" ? "target" : "full", restricted?.id),
        )
      }
      return yield* new RequestError({ status: 404, message: "Route not found" })
    }).pipe(
      Effect.mapError((cause) =>
        cause instanceof RequestError
          ? cause
          : cause._tag === "RelayStore.TaskProgressError" ||
              cause._tag === "RelayStore.TaskInputError" ||
              cause._tag === "RelayStore.TaskDeadlineError" ||
              cause._tag === "RelayStore.TaskRequestError" ||
              cause._tag === "RelayStore.BotCancellationError"
            ? new RequestError({ status: cause.status, message: cause.message })
            : cause.message === "database or disk is full"
              ? new RequestError({
                  status: 507,
                  message:
                    "The relay's disk is full. Free up space on the relay computer, then try again.",
                })
              : new RequestError({
                  status:
                    cause._tag !== "RelayStore.PersistenceError"
                      ? 500
                      : cause.message.startsWith("Unknown")
                        ? 404
                        : cause.message.includes("outstanding task limit")
                          ? 429
                          : cause.message.includes("must be offline") ||
                              cause.message.includes("still has outstanding tasks") ||
                              cause.message.includes("upgrade operation in progress") ||
                              cause.message === "No Cohall devices are registered" ||
                              cause.message.startsWith("All-device operations support") ||
                              cause.message.startsWith("Remote upgrades require")
                            ? 409
                            : 500,
                  message: cause.message,
                }),
      ),
    )
    return run(effect).catch((cause: unknown) =>
      cause instanceof RequestError
        ? json(
            {
              error:
                cause.status === 500
                  ? "Relay request failed"
                  : cause.message.slice(0, maxErrorMessageLength),
            },
            cause.status,
          )
        : json({ error: "Relay request failed" }, 500),
    )
  }

  const websocketServer = new WebSocketServer({
    noServer: true,
    maxPayload: maxSocketPayloadBytes,
    perMessageDeflate: false,
    allowSynchronousEvents: false,
  })
  websocketServer.on("connection", (rawSocket) => {
    const socket = rawSocket as ConnectionSocket
    socket.on("error", () => socket.terminate())
    socket.data = {
      processing: Promise.resolve(),
      stageDeadline: undefined,
      probeDeadline: undefined,
      preAuthFrameReceived: false,
      queuedMessages: 0,
      closed: false,
    }
    connections += 1
    unauthenticated.add(socket)
    socket.data.stageDeadline = setTimeout(() => {
      if (!hub.isAuthorized(socket)) {
        closeSocket(socket, 4003, "Authentication timeout")
      }
    }, 5_000)
    let alive = true
    socket.on("pong", () => {
      alive = true
      settleProbe(socket)
    })
    const heartbeat = setInterval(() => {
      if (!hub.isAuthorized(socket)) {
        return
      }
      if (!alive) {
        socket.terminate()
        return
      }
      alive = false
      socket.ping()
    }, 30_000)
    heartbeat.unref()

    socket.on("message", (message: RawData) => {
      if (!hub.isAuthorized(socket)) {
        const size = socketByteLength(message)
        // JSON escaping can expand each decoded token byte to six bytes.
        if (socket.data.preAuthFrameReceived || size > maxAuthTokenBytes * 6 + 64) {
          closeSocket(socket, 4003, "Only one authentication frame is allowed")
          return
        }
        socket.data.preAuthFrameReceived = true
        socket.data.processing = handleSocketEvent(socket, message).catch((cause: unknown) => {
          sendError(socket, "event_failed", cause instanceof Error ? cause.message : String(cause))
        })
        return
      }
      if (socket.data.queuedMessages >= 8) {
        closeSocket(socket, 4008, "Message queue limit reached")
        return
      }
      socket.data.queuedMessages += 1
      socket.data.processing = socket.data.processing
        .then(() => (socket.data.closed ? undefined : handleSocketEvent(socket, message)))
        .catch((cause: unknown) => {
          sendError(socket, "event_failed", cause instanceof Error ? cause.message : String(cause))
          if (cause instanceof RelayStore.PersistenceError)
            closeSocket(socket, 1011, "Could not persist device event")
        })
        .finally(() => {
          socket.data.queuedMessages = Math.max(0, socket.data.queuedMessages - 1)
        })
    })

    socket.once("close", () => {
      clearInterval(heartbeat)
      clearCloseDeadline(socket)
      socket.data.closed = true
      connections = Math.max(0, connections - 1)
      unauthenticated.delete(socket)
      const deviceId = hub.detach(socket)
      if (deviceId === undefined) {
        return
      }
      retryDispatchDevices.delete(deviceId)
      recordDisconnect(deviceId)
    })
  })

  const respond = async (
    incoming: IncomingMessage,
    disconnected: AbortSignal,
  ): Promise<RelayResponse | null> => {
    const head = requestHead(incoming)
    if (!head.url.pathname.startsWith("/api/"))
      return json({ name: "Cohall relay", version, status: "running" })
    // Without this, strangers could fill the relay's memory with unfinished uploads. The route
    // checks the credential again, since it can be revoked while a body arrives.
    if (head.url.pathname !== "/api/auth/pair" && hasLargeBody(head)) {
      const principal = await principalFor(head, true)
      if (principal === "unavailable") return unavailable()
      if (principal === undefined) return json({ error: "Unauthorized" }, 401)
    }
    const payload = await requestBody(incoming, bodyLimit(head.url.pathname))
    return api({ ...head, payload }, disconnected)
  }

  const server = createServer({ joinDuplicateHeaders: true }, (incoming, outgoing) => {
    const disconnected = new AbortController()
    outgoing.once("close", () => disconnected.abort())
    void respond(incoming, disconnected.signal)
      .then((response) => {
        if (response === null || disconnected.signal.aborted) return
        return sendResponse(outgoing, response, stopping.signal)
      })
      .catch((cause: unknown) => {
        if (
          disconnected.signal.aborted ||
          outgoing.destroyed ||
          outgoing.headersSent ||
          outgoing.writableEnded
        ) {
          return
        }
        const tooLarge = cause instanceof Error && cause.message.includes("Request body exceeded")
        if (tooLarge) outgoing.setHeader("connection", "close")
        return sendResponse(
          outgoing,
          json(
            { error: cause instanceof Error ? cause.message : "Invalid request" },
            tooLarge ? 413 : 400,
          ),
          stopping.signal,
        ).catch(() => {})
      })
  })
  server.on("upgrade", (request, socket, head) => {
    const url = URL.parse(request.url ?? "/", "http://cohall.local")
    if (url === null) {
      rejectUpgrade(socket, 400, "Bad Request")
      return
    }
    if (url.pathname !== "/ws/device") {
      rejectUpgrade(socket, 404, "Not Found")
      return
    }
    // Anyone who reaches the relay can open sockets, so idle ones must not keep workers out.
    if (connections >= 1_024 && !dropOldestUnauthenticated()) {
      rejectUpgrade(socket, 503, "Service Unavailable")
      return
    }
    websocketServer.handleUpgrade(request, socket, head, (websocket) => {
      websocketServer.emit("connection", websocket, request)
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(relayListenOptions(configuration), () => {
      server.off("error", reject)
      resolve()
    })
  })
  // Bind first so a duplicate relay exits before it can reset work the running relay owns.
  try {
    Effect.runSync(store.recover())
  } catch (cause) {
    server.close()
    await runtime.dispose()
    throw cause
  }

  const address = server.address()
  const port = typeof address === "object" && address !== null ? address.port : configuration.port
  const listener =
    typeof address === "string"
      ? address
      : address?.family === "IPv6"
        ? `[${address.address}]:${address.port}`
        : `${address?.address ?? configuration.host}:${address?.port ?? configuration.port}`
  const baseUrl = `http://${listener}`
  if (!options.quiet) console.log(`Cohall relay listening on ${baseUrl}`)
  const enforceDeadlines = Effect.gen(function* () {
    const store = yield* RelayStore.Service
    yield* store.expireTasks(sendCancellation)
    // Snapshot the set so a device that still fails is retried once per tick, not re-visited immediately.
    for (const deviceId of Array.from(retryDispatchDevices)) {
      yield* Effect.tryPromise(() => dispatchPending(deviceId)).pipe(
        Effect.catch(() => Effect.void),
      )
    }
  }).pipe(
    Effect.catch((cause) => Effect.logError(cause)),
    Effect.repeat({ schedule: Schedule.spaced("1 second") }),
  )
  // After a restore, cleanup can span several deadline checks.
  const { historyDays } = configuration
  const pruneHistory =
    historyDays === undefined
      ? Effect.void
      : RelayStore.Service.pipe(
          Effect.flatMap((store) => store.pruneExpiredHistory(historyDays)),
          Effect.catch((cause) => Effect.logError(cause)),
          Effect.repeat({ schedule: Schedule.spaced("1 minute") }),
        )
  const maintenance = runtime
    .runPromise(Effect.all([enforceDeadlines, pruneHistory], { concurrency: 2 }), {
      signal: stopping.signal,
    })
    .catch((cause: unknown) => {
      if (!stopping.signal.aborted)
        console.error(
          `Relay maintenance failed: ${cause instanceof Error ? cause.message : String(cause)}`,
        )
    })
  const shutdown = async (): Promise<void> => {
    if (stopping.signal.aborted) {
      return
    }
    stopping.abort()
    await maintenance
    for (const socket of websocketServer.clients) {
      socket.close(1001, "Relay shutting down")
    }
    // A sleeping laptop or a silent connection never closes, and nobody can connect until the relay restarts.
    const lingering = setTimeout(() => {
      for (const socket of websocketServer.clients) socket.terminate()
      server.closeAllConnections()
    }, 2_000)
    await Promise.all([
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeIdleConnections()
      }),
      // Calls back after every socket's disconnect cleanup, which still needs the database.
      new Promise<void>((resolve) => websocketServer.close(() => resolve())),
    ])
    clearTimeout(lingering)
    await runtime.dispose()
  }
  if (options.registerSignals) {
    process.once("SIGINT", () => void shutdown())
    process.once("SIGTERM", () => void shutdown())
  }
  return { baseUrl, port, shutdown }
}

export const runRelay = async (): Promise<void> => {
  const configuration = await Effect.runPromise(loadEnvironmentConfiguration)
  await startRelayServer(configuration, { quiet: false, registerSignals: true })
}

if (import.meta.main) {
  await runRelay().catch((cause: unknown) => {
    console.error(cause instanceof Error ? cause.message : String(cause))
    process.exitCode = 1
  })
}
