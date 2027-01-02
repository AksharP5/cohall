import {
  AuthSession,
  AuthSessionList,
  maxSessionListBytes,
  CreatePairingInput,
  CreateTaskInput,
  CreateUpgradeOperationsInput,
  Device,
  DeviceId,
  DeviceHealth,
  defaultDevicePageSize,
  devicePageSchema,
  BotHost,
  DeviceTarget,
  DeviceTargetHint,
  type DeviceView,
  DeviceOverview,
  DeviceOperation,
  DeviceConnection,
  DeviceVersion,
  ErrorResponse,
  relayStorageUnavailable,
  ExchangePairingInput,
  fitsAuthorizationHeader,
  isTerminalTask,
  PairingCredential,
  PairingResult,
  Task,
  TaskSnapshot,
  TaskTurn,
  TaskProgress,
  TaskClarification,
  type RequestTaskInput,
  type AnswerTaskInput,
  type TaskProgressInput,
  TaskAttachment,
  maxAttachmentBytes,
  maxDevicePageResponseBytes,
  TaskInbox,
  TaskCursor,
  TaskInboxItem,
  TaskList,
  ClearedInbox,
  TaskTrace,
  makeTaskRequestId,
  maxDevicePageDevices,
  largeDevicePageSize,
  maxOverviewPageDevices,
  pagedOverviewTagPrefix,
  ThreadContext,
  ThreadHistory,
  UsageSummary,
  UsagePage,
  summarizeUsage,
  type AuthSessionId,
  type AttachmentDirection,
  type AttachmentName as AttachmentNameType,
  type OperationId,
  type TaskId,
  type ThreadId,
} from "@cohall/protocol"
import { Context, Effect, Layer, Schedule, Schema, Struct } from "effect"
import { setImmediate } from "node:timers/promises"
import { transport, type RelayRequest, type RelayResponse } from "./transport.ts"

export { transport }

export interface RelayClientOptions {
  readonly baseUrl: string
  readonly token: string
  /** Runs after each request that found the relay unavailable, including ones that are retried. */
  readonly onOutage?: () => void
  /** A successful response can arrive immediately after a proxy drops a held request. */
  readonly onResponse?: () => void
}

export class RelayRequestError extends Schema.TaggedError<RelayRequestError>()(
  "RelayClient.RequestError",
  {
    operation: Schema.String,
    message: Schema.String,
    status: Schema.optionalKey(Schema.Number),
  },
) {}

// A restarting relay or its proxy, not a rejected request.
export const isRelayOutage = (cause: unknown): boolean =>
  cause instanceof RelayRequestError &&
  (cause.status === undefined || [502, 503, 504].includes(cause.status))

const turnedAway = (cause: RelayRequestError): boolean => {
  // A proxy can send an outage response after the relay committed the task.
  if (cause.status !== undefined)
    return cause.status === 503 && cause.message === relayStorageUnavailable
  return /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|did not connect|certificate/.test(
    cause.message,
  )
}

/** Long enough for a relay restart or a returning tunnel, short enough to report a real outage. */
export const outageRetry = {
  while: isRelayOutage,
  schedule: Schedule.spaced("1 second").pipe(Schedule.upTo({ duration: "15 seconds" })),
}

const rideOutOutage = <A>(operation: Result<A>): Result<A> =>
  operation.pipe(Effect.retry(outageRetry))

export class RelayDecodeError extends Schema.TaggedError<RelayDecodeError>()(
  "RelayClient.DecodeError",
  { operation: Schema.String, message: Schema.String },
) {}

export type RelayClientError = RelayRequestError | RelayDecodeError

const routeMissing = (cause: RelayClientError) =>
  cause instanceof RelayRequestError && cause.status === 404 && cause.message === "Route not found"

type Result<A> = Effect.Effect<A, RelayClientError>

const upgradeRelay = (message: string) =>
  Effect.mapError((cause: RelayClientError) =>
    routeMissing(cause)
      ? new RelayRequestError({ operation: cause.operation, status: 404, message })
      : cause,
  )

const normalizeBaseUrl = (url: string): string => url.replace(/\/+$/, "")

const DeviceWithoutBots = Device.mapFields(Struct.omit(["bots"]))
const completionReceipt = TaskInboxItem.mapFields(Struct.pick(["id", "status"])).check(
  Schema.makeFilter(isTerminalTask),
)

const matchesTask = (taskId: TaskId) =>
  Schema.makeFilter<Pick<Task, "id"> | Pick<TaskTrace, "taskId">>((reply) =>
    ("id" in reply ? reply.id : reply.taskId) === taskId
      ? undefined
      : `Relay returned a different task than ${taskId}`,
  )

const matchesThread = (threadId: ThreadId) =>
  Schema.makeFilter<ThreadHistory | Pick<Task, "threadId">>((reply) => {
    const matches =
      "threadId" in reply
        ? reply.threadId === threadId
        : reply.thread.id === threadId &&
          reply.tasks.every((task) => task.threadId === threadId) &&
          reply.messages.every((message) => message.threadId === threadId)
    return matches ? undefined : `Relay returned a different thread than ${threadId}`
  })

type NamedDevice = Pick<Device, "id" | "name">
type Page<D extends NamedDevice> = ReturnType<typeof devicePageSchema<Schema.Decoder<D>>>["Type"]
const overviewPage = devicePageSchema(DeviceOverview, maxOverviewPageDevices)
const usageResponse = Schema.Union([UsageSummary, UsagePage])
const overviewPath = "/api/devices/overview?view=page"
const overviewResponse = Schema.Union([overviewPage, Schema.Array(DeviceOverview)])

// Pages arrive in ID order. A stable sort keeps that tie-breaker for equal names.
const sortDevices = <D extends NamedDevice>(devices: ReadonlyArray<D>) =>
  devices
    .map((device) => {
      // SQLite NOCASE folds ASCII, stops at NUL, then compares the original byte lengths.
      const bytes = Buffer.from(device.name.replace(/[A-Z]/g, (letter) => letter.toLowerCase()))
      const nul = bytes.indexOf(0)
      return { device, prefix: nul < 0 ? bytes : bytes.subarray(0, nul), length: bytes.length }
    })
    .sort((a, b) => Buffer.compare(a.prefix, b.prefix) || a.length - b.length)
    .map(({ device }) => device)

const collectDevices = <D extends NamedDevice>(
  firstPage: Result<Page<D> | ReadonlyArray<D>>,
  nextPage: (after: DeviceId) => Result<Page<D>>,
): Result<ReadonlyArray<D>> =>
  Effect.gen(function* () {
    const first = yield* firstPage
    if (!("devices" in first)) return first
    const devices = [...first.devices]
    let cursor = first.nextCursor
    while (cursor !== undefined) {
      const page = yield* nextPage(cursor)
      const next = page.devices[0]
      if (next === undefined) break
      if (next.id <= cursor)
        return yield* new RelayDecodeError({
          operation: "RelayClient.devices",
          message: "Relay device page did not advance",
        })
      devices.push(...page.devices)
      cursor = page.nextCursor
    }
    return sortDevices(devices)
  })

const maxJsonResponseBytes = 2 * 1024 * 1024
const maxTraceResponseBytes = 4 * 1024 * 1024
// The last 50 results or errors can take 4.7 MiB after JSON escaping, before pending upgrades.
const maxOperationListBytes = 8 * 1024 * 1024

const responseBytes = async (
  response: RelayResponse,
  operation: string,
  maxBytes: number,
  emptyMessage: string,
  limitMessage: string,
): Promise<Uint8Array> => {
  if (response.body === null) {
    throw new RelayDecodeError({ operation, message: emptyMessage })
  }
  const chunks: Array<Uint8Array> = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > maxBytes) throw new RelayDecodeError({ operation, message: limitMessage })
    chunks.push(chunk)
  }
  if (size === 0) throw new RelayDecodeError({ operation, message: emptyMessage })
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

export const readJsonResponse = async (
  response: RelayResponse,
  operation: string,
  maxBytes = maxJsonResponseBytes,
): Promise<unknown> => {
  const bytes = await responseBytes(
    response,
    operation,
    maxBytes,
    "Relay returned an empty response",
    `Relay response exceeded ${maxBytes / (1024 * 1024)} MiB`,
  )
  let text: string
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    throw new RelayDecodeError({ operation, message: "Relay returned invalid UTF-8" })
  }
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new RelayDecodeError({ operation, message: "Relay returned invalid JSON" })
  }
}

const ownerRoute = /\/api\/(?:auth|operations)\/|\/api\/operations$|\/forget$/

const responseMessage = async (
  response: RelayResponse,
  operation: string,
  url: string,
  credential: string | undefined,
): Promise<string> => {
  const json = await readJsonResponse(response, operation).catch(() => undefined)
  const decoded = Schema.decodeUnknownOption(ErrorResponse)(json)
  if (
    response.status === 404 &&
    url.includes("/api/operations/devices/") &&
    decoded._tag === "Some" &&
    decoded.value.error === "Route not found"
  )
    return "This relay does not support single-device upgrades. Upgrade the relay first."
  if (response.status === 401 && decoded._tag === "Some" && decoded.value.error === "Unauthorized")
    return ownerRoute.test(url)
      ? "Unauthorized. The relay did not accept this owner token. On the relay host, set COHALL_TOKEN from the owner-token file in the relay's data directory or from the relay's own COHALL_TOKEN setting."
      : "Unauthorized. This Cohall credential may have expired or been revoked. Run cohall pair on the relay computer and cohall join here, then restart the Cohall MCP connection in your agent host."
  const message =
    decoded._tag === "Some"
      ? decoded.value.error
      : `${response.status} ${response.statusText}`.trim()
  // A proxy can quote the Authorization header or pairing body in its error.
  return credential && message.includes(credential)
    ? `Relay returned HTTP ${response.status}`
    : message
}

/** OpenSSL and the HTTP parser answer a wrong http:// or https:// with codes instead of a reason. */
const schemeProblem = (url: string, failure: Error): string | undefined => {
  const secure = url.startsWith("https:")
  if (secure && /wrong version number|packet length too long/.test(failure.message))
    return "this port does not use HTTPS. Check the port, or use http:// if the relay has no TLS"
  if (!secure && "code" in failure && String(failure.code).startsWith("HPE_"))
    return "this port did not answer in HTTP. Check the port, or use https:// if the relay has TLS"
  return undefined
}

/** Node ignores a proxy named in the environment unless it is told to use it. */
export const proxyHint = (url: string): string =>
  url.startsWith("https:") &&
  process.env.NODE_USE_ENV_PROXY !== "1" &&
  (process.env.HTTPS_PROXY || process.env.https_proxy)
    ? ". If this computer needs the proxy in HTTPS_PROXY to reach it, set NODE_USE_ENV_PROXY=1"
    : ""

/** Says which relay a request could not reach and why. */
export const connectionProblem = (url: string, cause: unknown): string => {
  if (!(cause instanceof Error)) return String(cause)
  const unreachable = `Cannot reach the relay at ${new URL(url).origin}`
  if (cause.name === "TimeoutError")
    return `${unreachable}: it did not answer in time${proxyHint(url)}`
  // The transport reports a network failure as "fetch failed" and keeps the reason in its cause.
  // A host with several addresses, such as localhost, fails with one error for each and no message.
  const failure = cause.cause
  const reason =
    failure instanceof AggregateError
      ? failure.errors
          .map((error: unknown) => (error instanceof Error ? error.message : error))
          .join("; ")
      : failure instanceof Error
        ? (schemeProblem(url, failure) ?? failure.message)
        : ""
  const problem = cause.message === "fetch failed" ? unreachable : cause.message
  return `${reason === "" ? problem : `${problem}: ${reason}`}${proxyHint(url)}`
}

const requestError = (operation: string, url: string, cause: unknown): RelayClientError =>
  cause instanceof RelayRequestError || cause instanceof RelayDecodeError
    ? cause
    : new RelayRequestError({ operation, message: connectionProblem(url, cause) })

interface RelayRequestInit extends Omit<RelayRequest, "signal"> {
  readonly token?: string
  readonly pairingToken?: string
}

const fetchBody = <A, Previous = never>(
  operation: string,
  url: string,
  { token, pairingToken, ...init }: RelayRequestInit,
  read: (response: RelayResponse) => Promise<A>,
  previous?: { readonly etag: string; readonly value: Previous },
): Effect.Effect<A | Previous, RelayClientError> =>
  Effect.tryPromise({
    try: async (signal) => {
      // Fetch includes the header value in some errors. Check credentials before passing them in.
      if (token !== undefined && !fitsAuthorizationHeader(token))
        throw new RelayDecodeError({
          operation,
          message: "Invalid Cohall credential. Check for whitespace or invalid header characters.",
        })
      // Let Node return the previous connection to its pool before the next request.
      await setImmediate()
      const response = await transport.send(url, {
        ...init,
        headers: {
          ...init.headers,
          ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
          ...(previous === undefined ? {} : { "if-none-match": previous.etag }),
        },
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      })
      if (
        response.status >= 300 &&
        response.status < 400 &&
        response.headers.get("location") !== null
      ) {
        throw new RelayRequestError({
          operation,
          status: response.status,
          message: `Relay returned HTTP ${response.status}. Use the final relay address in your Cohall configuration.`,
        })
      }
      if (response.status === 304 && previous && response.headers.get("etag") === previous.etag)
        return previous.value
      if (!response.ok) {
        throw new RelayRequestError({
          operation,
          message: await responseMessage(response, operation, url, token ?? pairingToken),
          status: response.status,
        })
      }
      return read(response)
    },
    catch: (cause) => requestError(operation, url, cause),
  })

const decodeJson = <S extends Schema.Top & { readonly DecodingServices: never }>(
  operation: string,
  schema: S,
  json: unknown,
) =>
  Schema.decodeUnknownEffect(schema)(json).pipe(
    Effect.mapError((cause) => new RelayDecodeError({ operation, message: cause.message })),
  )

const jsonRequest = <S extends Schema.Top & { readonly DecodingServices: never }>(
  operation: string,
  url: string,
  schema: S,
  init: RelayRequestInit,
  maxBytes = maxJsonResponseBytes,
): Effect.Effect<S["Type"], RelayClientError> =>
  fetchBody(operation, url, init, (response) =>
    readJsonResponse(response, operation, maxBytes),
  ).pipe(Effect.flatMap((json) => decodeJson(operation, schema, json)))

const makeClient = <Reply extends typeof Task | typeof TaskSnapshot>(
  options: RelayClientOptions,
  taskResponse: Reply,
) => {
  const baseUrl = normalizeBaseUrl(options.baseUrl)
  // Fetch already trims trailing whitespace, including a final newline from a secret file.
  const token = options.token.trimEnd()
  const forCommands = taskResponse === TaskSnapshot
  const taskView = forCommands ? "?view=status" : ""
  const traceOptions = forCommands ? { bots: "omit" } : undefined
  const request = <S extends Schema.Top & { readonly DecodingServices: never }>(
    operation: string,
    path: string,
    schema: S,
    init?: Omit<RelayRequest, "signal">,
    maxBytes?: number,
  ) => {
    const response = jsonRequest(
      operation,
      baseUrl + path,
      schema,
      {
        ...init,
        token,
        headers: { "content-type": "application/json", ...init?.headers },
      },
      maxBytes,
    )
    if (options.onOutage === undefined && options.onResponse === undefined) return response
    return response.pipe(
      Effect.tap(() => Effect.sync(() => options.onResponse?.())),
      Effect.tapError((cause) =>
        Effect.sync(() => {
          if (isRelayOutage(cause)) options.onOutage?.()
        }),
      ),
    )
  }

  const acknowledge = <A extends typeof completionReceipt.Type>(
    taskId: TaskId,
    schema: Schema.Decoder<A>,
  ) =>
    rideOutOutage(
      request(
        "RelayClient.acknowledgeCompletion",
        `/api/inbox/${encodeURIComponent(taskId)}/ack${schema === completionReceipt ? "?view=receipt" : ""}`,
        schema.check(matchesTask(taskId)),
        { method: "POST" },
      ),
    )

  const taskPage = <S extends typeof TaskInbox | typeof TaskList>(
    operation: string,
    path: string,
    schema: S,
    after: string | undefined,
  ): Result<S["Type"]> => {
    if (after === undefined) return rideOutOutage(request(operation, path, schema))
    if (!Schema.is(TaskCursor)(after))
      return Effect.fail(
        new RelayRequestError({
          operation,
          message: "Invalid page cursor. Copy nextCursor from the previous page.",
        }),
      )
    const separator = path.includes("?") ? "&" : "?"
    return rideOutOutage(
      request(operation, `${path}${separator}after=${encodeURIComponent(after)}`, schema),
    )
  }

  const listDevices = <D extends NamedDevice>(
    view: DeviceView,
    entry: Schema.Decoder<D>,
    options?: {
      readonly bots?: "omit" | "only"
      readonly target?: string
      readonly probe?: boolean
    },
  ) => {
    const pageSize = options?.probe ? maxDevicePageDevices : largeDevicePageSize(view)
    const schema = devicePageSchema(entry, pageSize)
    const devicePage = (after?: DeviceId) => {
      const params = new URLSearchParams()
      if (view !== "full") params.set("view", view)
      if (options?.probe) params.set("limit", "1")
      // Older relays ignore large=1 and default to 16 full profiles without an explicit limit.
      else if (defaultDevicePageSize(view) < maxDevicePageDevices)
        params.set("limit", String(maxDevicePageDevices))
      if (pageSize > maxDevicePageDevices) params.set("large", "1")
      if (options?.bots) params.set("bots", options.bots)
      if (after !== undefined) params.set("after", after)
      return request(
        "RelayClient.devices",
        `/api/devices/page${params.size ? `?${params}` : ""}`,
        schema,
        options?.target === undefined
          ? undefined
          : { headers: { "Cohall-Target": options.target } },
        maxDevicePageResponseBytes,
      )
    }
    return (): Result<ReadonlyArray<D>> => {
      const first = devicePage().pipe(
        Effect.catch((cause) =>
          cause instanceof RelayRequestError && cause.status === 404
            ? request("RelayClient.devices", "/api/devices", Schema.Array(entry))
            : Effect.fail(cause),
        ),
      )
      if (options?.probe)
        return Effect.map(first, (page) => ("devices" in page ? page.devices : page))
      return collectDevices(first, devicePage)
    }
  }

  const RelayCapabilities = Schema.Struct({
    taskIdempotency: Schema.optionalKey(Schema.Boolean),
    taskDeadlines: Schema.optionalKey(Schema.Boolean),
    taskAttachments: Schema.optionalKey(Schema.Boolean),
    taskProgress: Schema.optionalKey(Schema.Boolean),
    taskClarification: Schema.optionalKey(Schema.Boolean),
  })
  type RelayCapability = keyof typeof RelayCapabilities.Type
  const confirmedCapabilities = new Set<RelayCapability>()
  const readCapabilities = (operation: string) =>
    request(operation, "/api/health", RelayCapabilities).pipe(
      Effect.tap((health) =>
        Effect.sync(() => {
          for (const capability of Object.keys(health) as Array<RelayCapability>) {
            if (health[capability] === true) confirmedCapabilities.add(capability)
          }
        }),
      ),
    )

  const updateRunningTask = <S extends typeof TaskProgress | typeof TaskClarification>(update: {
    readonly operation: string
    readonly support: "taskProgress" | "taskClarification"
    readonly unsupported: string
    readonly path: string
    readonly schema: S
    readonly input: TaskProgressInput | RequestTaskInput
  }): Result<S["Type"]> =>
    rideOutOutage(
      Effect.gen(function* () {
        if (!confirmedCapabilities.has(update.support)) {
          const health = yield* readCapabilities(`${update.operation}.support`)
          if (health[update.support] !== true) return undefined
        }
        return yield* request(update.operation, update.path, update.schema, {
          method: "POST",
          body: JSON.stringify(update.input),
        })
      }),
    ).pipe(
      Effect.flatMap((updated) =>
        updated === undefined
          ? Effect.fail(
              new RelayRequestError({ operation: update.operation, message: update.unsupported }),
            )
          : Effect.succeed(updated),
      ),
    )

  // Older relays discard unknown body fields on the fleet route.
  const deviceUpgradePath = (id?: DeviceId) =>
    id === undefined
      ? "/api/operations/upgrades"
      : `/api/operations/devices/${encodeURIComponent(id)}/upgrade`

  const operations = (): Result<ReadonlyArray<DeviceOperation>> =>
    request(
      "RelayClient.operations",
      "/api/operations",
      Schema.Array(DeviceOperation),
      undefined,
      maxOperationListBytes,
    )

  const deviceVersions = listDevices("versions", DeviceVersion)
  const healthPages = listDevices("health", DeviceHealth)

  const deviceOverview = (mode?: "watch"): Result<ReadonlyArray<DeviceOverview>> => {
    const operation = "RelayClient.deviceOverview"
    // The terminal repeats this effect. Independent reads always start with a fresh list.
    let previous: { etag: string; value: ReadonlyArray<DeviceOverview> } | undefined
    return Effect.gen(function* () {
      const response = yield* fetchBody(
        operation,
        baseUrl + overviewPath + (mode === "watch" ? "&watch=1" : ""),
        { token, headers: { "content-type": "application/json" } },
        async (res) => ({
          etag: res.headers.get("etag"),
          json: await readJsonResponse(res, operation),
        }),
        previous,
      )
      if (!("json" in response)) return response
      // Older relays ignore the view and return the complete array.
      const first = yield* decodeJson(operation, overviewResponse, response.json)
      const devices = yield* collectDevices(Effect.succeed(first), (after) =>
        request(operation, `${overviewPath}&after=${after}`, overviewPage),
      )
      previous =
        mode === "watch" &&
        response.etag &&
        "devices" in first &&
        (!first.nextCursor || response.etag.startsWith(pagedOverviewTagPrefix))
          ? { etag: response.etag, value: devices }
          : undefined
      return devices
    }).pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          previous = undefined
        }),
      ),
      Effect.mapError((cause) =>
        cause instanceof RelayRequestError && cause.status === 404
          ? new RelayRequestError({
              ...cause,
              message: "This relay does not support the live device view; upgrade the relay first",
            })
          : cause,
      ),
    )
  }

  return {
    deviceOverview,
    verifyClientCredential: () =>
      listDevices("versions", DeviceVersion, { probe: true })().pipe(Effect.asVoid),
    verifyDeviceCredential: () =>
      request(
        "RelayClient.verifyDeviceCredential",
        "/api/device/credential",
        Schema.Struct({
          ok: Schema.Literal(true),
          deviceId: Schema.optionalKey(DeviceId),
          device: Schema.optionalKey(Schema.NullOr(DeviceConnection)),
        }),
      ).pipe(
        Effect.map((result) => ({ ...result, deviceId: result.device?.id ?? result.deviceId })),
      ),
    devices: listDevices("full", Device),
    devicesWithoutBots: listDevices("full", DeviceWithoutBots, { bots: "omit" }),
    deviceHealth: () =>
      healthPages().pipe(
        Effect.catchIf(
          (cause) =>
            cause instanceof RelayRequestError &&
            cause.status === 400 &&
            cause.message === "Unknown device view",
          () => listDevices("full", DeviceHealth)(),
        ),
      ),
    deviceVersions,
    deviceTargets: (target?: string) => {
      const hint = Schema.encodeUnknownOption(DeviceTargetHint)(target)
      return listDevices(
        "targets",
        DeviceTarget,
        hint._tag === "Some" ? { target: hint.value } : undefined,
      )()
    },
    botHosts: listDevices("bots", BotHost, forCommands ? { bots: "only" } : undefined),
    forgetDevice: (deviceId: DeviceId): Result<Device> =>
      request(
        "RelayClient.forgetDevice",
        `/api/devices/${encodeURIComponent(deviceId)}/forget`,
        Device,
        { method: "POST" },
      ),
    /** Waits out a brief relay outage without creating the task twice. */
    createTask: (input: CreateTaskInput): Result<Reply["Type"]> =>
      Effect.gen(function* () {
        const support = readCapabilities("RelayClient.taskSupport").pipe(Effect.retry(outageRetry))
        const needed: ReadonlyArray<readonly [RelayCapability, string]> = [
          ...(input.requestId === undefined
            ? []
            : ([
                ["taskIdempotency", "Upgrade the Cohall relay before using task request IDs"],
              ] as const)),
          ...(input.expiresAt === undefined
            ? []
            : ([
                ["taskDeadlines", "Upgrade the Cohall relay before using task deadlines"],
              ] as const)),
          ...((input.attachments?.length ?? 0) === 0
            ? []
            : ([
                ["taskAttachments", "Upgrade the Cohall relay before sending file attachments"],
              ] as const)),
        ]
        if (needed.some(([capability]) => !confirmedCapabilities.has(capability))) {
          const health = yield* support
          for (const [capability, message] of needed) {
            if (health[capability] !== true) {
              return yield* new RelayRequestError({ operation: "RelayClient.createTask", message })
            }
          }
        }
        const requestId = input.requestId ?? makeTaskRequestId()
        let mayHaveArrived = false
        const schema =
          input.threadId === undefined
            ? taskResponse
            : taskResponse.check(matchesThread(input.threadId))
        const submit = request("RelayClient.createTask", `/api/tasks${taskView}`, schema, {
          method: "POST",
          body: JSON.stringify({ ...input, requestId }),
        }).pipe(
          Effect.tapError((cause) =>
            Effect.sync(() => {
              // A later rejection cannot rule out an earlier accepted submission.
              mayHaveArrived ||=
                cause instanceof RelayDecodeError
                  ? fitsAuthorizationHeader(token) // Invalid credentials fail before the POST.
                  : cause.status === 500 || (isRelayOutage(cause) && !turnedAway(cause))
            }),
          ),
        )
        return yield* submit.pipe(
          Effect.catchIf(isRelayOutage, (cause) =>
            (confirmedCapabilities.has("taskIdempotency")
              ? Effect.succeed(true)
              : support.pipe(
                  Effect.map((health) => health.taskIdempotency === true),
                  Effect.mapError(() => cause),
                )
            ).pipe(
              // The relay may have accepted the task already; an older one would create it again.
              Effect.flatMap((idempotent) =>
                idempotent ? submit.pipe(Effect.retry(outageRetry)) : Effect.fail(cause),
              ),
            ),
          ),
          Effect.mapError((cause) => {
            if (!mayHaveArrived) return cause
            const message = `${cause.message.replace(/\.$/, "")}. The relay may have accepted this task. Check cohall tasks or the list_tasks tool before sending it again.`
            return cause instanceof RelayRequestError
              ? new RelayRequestError({ ...cause, message })
              : new RelayDecodeError({ ...cause, message })
          }),
        )
      }),
    requestTaskInput: (taskId: TaskId, input: RequestTaskInput): Result<TaskClarification> =>
      updateRunningTask({
        operation: "RelayClient.requestTaskInput",
        support: "taskClarification",
        unsupported: "Upgrade the Cohall relay before requesting clarification",
        path: `/api/tasks/${encodeURIComponent(taskId)}/input`,
        schema: TaskClarification,
        input,
      }),
    answerTaskInput: (taskId: TaskId, input: AnswerTaskInput): Result<Reply["Type"]> =>
      rideOutOutage(
        request(
          "RelayClient.answerTaskInput",
          `/api/tasks/${encodeURIComponent(taskId)}/answer${taskView}`,
          taskResponse.check(matchesTask(taskId)),
          { method: "POST", body: JSON.stringify(input) },
        ),
      ),
    /** With `waitSeconds`, the relay answers once the task settles or that time passes. */
    getTask: (taskId: TaskId, waitSeconds?: number): Result<Task> =>
      request(
        "RelayClient.getTask",
        `/api/tasks/${encodeURIComponent(taskId)}${waitSeconds === undefined ? "" : `?wait=${waitSeconds}`}`,
        Task.check(matchesTask(taskId)),
      ),
    getTaskTurn: (taskId: TaskId): Result<TaskTurn> =>
      rideOutOutage(
        request(
          "RelayClient.getTaskTurn",
          `/api/tasks/${encodeURIComponent(taskId)}?view=turn`,
          TaskTurn.check(matchesTask(taskId)),
        ),
      ),
    getTaskStatus: (taskId: TaskId, waitSeconds?: number): Result<TaskSnapshot> =>
      request(
        "RelayClient.getTaskStatus",
        `/api/tasks/${encodeURIComponent(taskId)}?view=status${waitSeconds === undefined ? "" : `&wait=${waitSeconds}`}`,
        TaskSnapshot.check(matchesTask(taskId)),
      ),
    reportTaskProgress: (taskId: TaskId, input: TaskProgressInput): Result<TaskProgress> =>
      updateRunningTask({
        operation: "RelayClient.reportTaskProgress",
        support: "taskProgress",
        unsupported: "Upgrade the Cohall relay before reporting task progress",
        path: `/api/tasks/${encodeURIComponent(taskId)}/progress`,
        schema: TaskProgress,
        input,
      }),
    listAttachments: (taskId: TaskId): Result<ReadonlyArray<TaskAttachment>> =>
      rideOutOutage(
        request(
          "RelayClient.listAttachments",
          `/api/tasks/${encodeURIComponent(taskId)}/attachments`,
          Schema.Array(TaskAttachment),
        ),
      ),
    readAttachment: (
      taskId: TaskId,
      name: AttachmentNameType,
      direction?: AttachmentDirection,
    ): Result<Uint8Array> =>
      fetchBody(
        "RelayClient.readAttachment",
        `${baseUrl}/api/tasks/${encodeURIComponent(taskId)}/attachments/${encodeURIComponent(name)}${direction === undefined ? "" : `?direction=${direction}`}`,
        { token },
        (response) =>
          responseBytes(
            response,
            "RelayClient.readAttachment",
            maxAttachmentBytes,
            "Relay returned an empty attachment response",
            "Attachment exceeded 256 KiB",
          ),
      ),
    inbox: (after?: string): Result<TaskInbox> =>
      taskPage("RelayClient.inbox", "/api/inbox", TaskInbox, after),
    listTasks: (options: {
      readonly active: boolean
      readonly after?: string | undefined
    }): Result<TaskList> =>
      taskPage(
        "RelayClient.listTasks",
        `/api/tasks${options.active ? "?active=1" : ""}`,
        TaskList,
        options.after,
      ).pipe(upgradeRelay("Upgrade the relay to list tasks. Use the inbox for finished work.")),
    // Do not retry: after a lost reply, it could clear a result that arrived in between.
    clearInbox: (): Result<ClearedInbox> =>
      request("RelayClient.clearInbox", "/api/inbox/ack", ClearedInbox, { method: "POST" }).pipe(
        upgradeRelay("Upgrade the relay to clear the inbox in one command."),
      ),
    acknowledgeCompletion: (taskId: TaskId): Result<TaskInboxItem> =>
      acknowledge(taskId, TaskInboxItem),
    // Older relays return the full inbox item, which also contains the receipt fields.
    markCompletionSeen: (taskId: TaskId): Result<void> =>
      acknowledge(taskId, completionReceipt).pipe(Effect.asVoid),
    traceTask: (
      taskId: TaskId,
      follow?: { readonly waitSeconds: number; readonly after?: string },
    ): Result<TaskTrace> => {
      const params = new URLSearchParams(traceOptions)
      if (follow !== undefined) {
        params.set("wait", String(follow.waitSeconds))
        if (follow.after !== undefined) params.set("after", follow.after)
      }
      return rideOutOutage(
        request(
          "RelayClient.traceTask",
          `/api/tasks/${encodeURIComponent(taskId)}/trace${params.size === 0 ? "" : `?${params}`}`,
          TaskTrace.check(matchesTask(taskId)),
          undefined,
          maxTraceResponseBytes,
        ),
      )
    },
    waitForTraceChange: (
      taskId: TaskId,
      after: string,
      waitSeconds: number,
    ): Result<TaskTrace | null> => {
      const params = new URLSearchParams({
        ...traceOptions,
        wait: String(waitSeconds),
        after,
        view: "changes",
      })
      return request(
        "RelayClient.waitForTraceChange",
        `/api/tasks/${encodeURIComponent(taskId)}/trace?${params}`,
        Schema.NullOr(TaskTrace.check(matchesTask(taskId))),
        undefined,
        maxTraceResponseBytes,
      )
    },
    cancelTask: (taskId: TaskId): Result<Reply["Type"]> =>
      rideOutOutage(
        request(
          "RelayClient.cancelTask",
          `/api/tasks/${encodeURIComponent(taskId)}/cancel${taskView}`,
          taskResponse.check(matchesTask(taskId)),
          { method: "POST" },
        ),
      ),
    threadHistory: (
      threadId: ThreadId,
      results: "full" | "preview" = "full",
    ): Result<ThreadHistory> =>
      rideOutOutage(
        request(
          "RelayClient.threadHistory",
          `/api/threads/${encodeURIComponent(threadId)}?view=history${results === "preview" ? "&results=preview" : ""}`,
          ThreadHistory.check(matchesThread(threadId)),
        ),
      ),
    threadContext: (threadId: ThreadId, view: "full" | "target" = "full"): Result<ThreadContext> =>
      request(
        "RelayClient.threadContext",
        `/api/threads/${encodeURIComponent(threadId)}${view === "target" ? "?view=target" : ""}`,
        ThreadContext.check(matchesThread(threadId)),
      ),
    createPairing: (input: CreatePairingInput): Result<PairingCredential> => {
      // Old relays discard unknown fields. A separate route makes them refuse restricted tokens.
      const path =
        input.scope === undefined ? "/api/auth/pairings" : "/api/auth/pairings/restricted"
      return request("RelayClient.createPairing", path, PairingCredential, {
        method: "POST",
        body: JSON.stringify(input),
      }).pipe(
        Effect.mapError((cause) =>
          input.scope !== undefined && cause instanceof RelayRequestError && cause.status === 404
            ? new RelayRequestError({
                operation: cause.operation,
                status: 404,
                message: "Upgrade the relay before creating a restricted pairing",
              })
            : cause,
        ),
      )
    },
    authSessions: (): Result<ReadonlyArray<AuthSession>> =>
      request(
        "RelayClient.authSessions",
        "/api/auth/sessions",
        AuthSessionList,
        undefined,
        maxSessionListBytes,
      ),
    revokeAuthSession: (sessionId: AuthSessionId): Result<AuthSession> =>
      request(
        "RelayClient.revokeAuthSession",
        `/api/auth/sessions/${encodeURIComponent(sessionId)}/revoke`,
        AuthSession,
        { method: "POST" },
      ),
    usage: (): Result<UsageSummary> =>
      Effect.gen(function* () {
        const operation = "RelayClient.usage"
        const path = "/api/usage?view=page"
        const first = yield* request(operation, path, usageResponse)
        // Earlier relays ignore the view and count the entire report themselves.
        if ("retainedTasks" in first) return first
        const devices = yield* collectDevices(Effect.succeed(first), (after) =>
          request(operation, `${path}&after=${after}`, UsagePage),
        )
        return summarizeUsage(devices)
      }),
    previewDeviceUpgrade: (id?: DeviceId): Result<ReadonlyArray<DeviceVersion>> => {
      const preview = request(
        "RelayClient.previewDeviceUpgrade",
        deviceUpgradePath(id),
        Schema.Array(DeviceVersion),
      )
      return id === undefined ? preview.pipe(Effect.catchIf(routeMissing, deviceVersions)) : preview
    },
    createUpgradeOperations: (
      input: CreateUpgradeOperationsInput,
      deviceId?: DeviceId,
    ): Result<ReadonlyArray<DeviceOperation>> =>
      request(
        "RelayClient.createUpgradeOperations",
        deviceUpgradePath(deviceId),
        Schema.Array(DeviceOperation),
        { method: "POST", body: JSON.stringify(input) },
      ),
    operations,
    getOperation: (id: OperationId): Result<DeviceOperation> =>
      request(
        "RelayClient.getOperation",
        `/api/operations/${encodeURIComponent(id)}`,
        DeviceOperation,
      ).pipe(
        Effect.catchIf(routeMissing, () =>
          Effect.gen(function* () {
            const match = (yield* operations()).find((item) => item.id === id)
            if (match) return match
            return yield* new RelayRequestError({
              operation: "RelayClient.getOperation",
              status: 404,
              message:
                "Request missing from the recent list. Upgrade the relay to look up older requests.",
            })
          }),
        ),
      ),
    abandonOperation: (operationId: OperationId): Result<DeviceOperation> =>
      request(
        "RelayClient.abandonOperation",
        `/api/operations/${encodeURIComponent(operationId)}/abandon`,
        DeviceOperation,
        { method: "POST" },
      ),
  } as const
}

export const make = (options: RelayClientOptions) => makeClient(options, Task)
export const makeForCommands = (options: RelayClientOptions) => makeClient(options, TaskSnapshot)
export type CommandClient = ReturnType<typeof makeForCommands>
export interface Interface extends ReturnType<typeof make> {}
export class Service extends Context.Service<Service, Interface>()("@cohall/RelayClient") {}

export const exchangePairing = (
  baseUrl: string,
  input: ExchangePairingInput,
): Effect.Effect<PairingResult, RelayClientError> =>
  jsonRequest(
    "RelayClient.exchangePairing",
    `${normalizeBaseUrl(baseUrl)}/api/auth/pair`,
    PairingResult,
    {
      pairingToken: input.token,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
  )

export const layer = (options: RelayClientOptions) => Layer.succeed(Service, make(options))
export * as RelayClient from "./index.ts"
