import {
  isRelayOutage,
  make,
  outageRetry,
  RelayDecodeError,
  RelayRequestError,
  type CommandClient,
} from "@cohall/client"
import {
  BotId,
  DeviceId,
  Provider,
  TaskId,
  TaskStatus,
  TaskProgress,
  TaskProgressInput,
  TaskClarification,
  TaskRunId,
  TaskDeadline,
  type Timestamp,
  TaskRequestId,
  type RequestTaskInput,
  ThreadId,
  terminalTaskStatuses,
  isSettledTask,
  isTerminalTask,
  noVisibleDevicesError,
  type BotHost,
  type DeviceTarget,
  type CreateTaskInput,
  type InputAttachment,
  type Provider as ProviderName,
  type TaskSnapshot,
  type TaskTrace,
  type ThreadId as ThreadIdType,
} from "@cohall/protocol"
import { Clock, Effect, Schedule, Schema } from "effect"
import type { ClientConfiguration, TaskUpdateConfiguration } from "./config.ts"

export class DeviceSelectionError extends Schema.TaggedError<DeviceSelectionError>()(
  "Cohall.DeviceSelectionError",
  { message: Schema.String, devices: Schema.Array(Schema.String) },
) {}

export class TaskWaitTimeoutError extends Schema.TaggedError<TaskWaitTimeoutError>()(
  "Cohall.TaskWaitTimeoutError",
  { message: Schema.String, taskId: TaskId, status: Schema.optionalKey(TaskStatus) },
) {}

export interface DelegateOptions {
  readonly requestId?: TaskRequestId
  readonly prompt: string
  readonly target?: string
  readonly context?: string
  readonly threadId?: ThreadIdType
  readonly workspace?: string
  readonly provider?: ProviderName
  readonly parentTaskId?: TaskId
  readonly attachments?: ReadonlyArray<InputAttachment>
  readonly expiresAt?: Timestamp
}

export const TaskResult = Schema.Struct({
  task_id: TaskId,
  thread_id: ThreadId,
  status: TaskStatus,
  provider: Provider,
  target_device_id: DeviceId,
  bot_id: Schema.optionalKey(BotId),
  result: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
  inbox_warning: Schema.optionalKey(Schema.String),
  progress: Schema.optionalKey(TaskProgress),
  input_request: Schema.optionalKey(TaskClarification),
  expires_at: Schema.optionalKey(TaskDeadline),
})
export interface TaskResult extends Schema.Schema.Type<typeof TaskResult> {}

export const listBots = (devices: ReadonlyArray<BotHost>) =>
  devices.flatMap((device) =>
    (device.bots ?? []).map((bot) => ({
      id: bot.id,
      name: bot.name,
      ...(bot.description === undefined ? {} : { description: bot.description }),
      device_id: device.id,
      device_name: device.name,
      status: device.status,
      ...(device.botsUnavailable ? { gateway_unavailable: true } : {}),
      target: `@${device.id}/${bot.id}`,
    })),
  )

export const gatewayWarning = (device: DeviceTarget) =>
  device.botsUnavailable
    ? `Grok Bot gateway unavailable on ${device.name}. Listed bots may be out of date. Run cohall doctor on that computer before sending`
    : undefined

export const gatewayWarnings = (devices: ReadonlyArray<DeviceTarget>): ReadonlyArray<string> =>
  devices.map(gatewayWarning).filter((warning) => warning !== undefined)

const matchingBots = (devices: ReadonlyArray<DeviceTarget>, name: string) => {
  const normalized = name.toLowerCase()
  return devices.flatMap((device) => {
    const bots = device.bots ?? []
    // Workers choose their bots' IDs, so an ID only outranks names on its own computer.
    const byId = bots.filter((bot) => bot.id === name)
    const matches =
      byId.length > 0 ? byId : bots.filter((bot) => bot.name.toLowerCase() === normalized)
    return matches.map((bot) => ({ device, bot }))
  })
}

const selectTarget = Effect.fn("Cohall.selectTarget")(function* (
  client: CommandClient,
  target: string,
) {
  const value = target.replace(/^@/, "")
  const separator = value.indexOf("/")
  const deviceId = separator < 0 ? value : value.slice(0, separator)
  if (Schema.is(DeviceId)(deviceId)) {
    const botId = separator < 0 ? undefined : value.slice(separator + 1)
    if (botId !== undefined && !Schema.is(BotId)(botId))
      return yield* new DeviceSelectionError({
        message: "Invalid bot ID after the device UUID. Copy a target from cohall bots.",
        devices: [],
      })
    return { deviceId, botId }
  }

  const devices = yield* client.deviceTargets(value).pipe(Effect.retry(outageRetry))
  if (devices.length === 0)
    return yield* new DeviceSelectionError({ message: noVisibleDevicesError, devices: [] })

  const normalized = value.toLowerCase()
  const deviceMatches = []
  const hosts = new Map<string, DeviceTarget[]>()
  let longestHost = 0
  for (const device of devices) {
    const name = device.name.toLowerCase()
    const hostname = device.hostname.toLowerCase()
    if (name === normalized || hostname === normalized) deviceMatches.push(device)
    if (separator < 0) continue
    for (const alias of name === hostname ? [name] : [name, hostname]) {
      if (!normalized.startsWith(alias + "/")) continue
      longestHost = Math.max(longestHost, alias.length)
      const group = hosts.get(alias)
      if (group) group.push(device)
      else hosts.set(alias, [device])
    }
  }

  // A slash can belong to either name. Keep each distinct destination only once.
  const candidates = new Map<string, ReturnType<typeof matchingBots>[number]>()
  const collect = (devices: ReadonlyArray<DeviceTarget>, name: string) => {
    for (const match of matchingBots(devices, name))
      candidates.set(`@${match.device.id}/${match.bot.id}`, match)
  }
  for (let i = separator; i >= 0 && i <= longestHost; i = value.indexOf("/", i + 1)) {
    const group = hosts.get(value.slice(0, i).toLowerCase())
    if (group) collect(group, value.slice(i + 1))
  }
  collect(devices, value)
  const botMatches = [...candidates.values()]
  const matches = [
    ...deviceMatches.map((device) => ({ deviceId: device.id, botId: undefined })),
    ...botMatches.map(({ device, bot }) => ({ deviceId: device.id, botId: bot.id })),
  ]
  const selected = matches[0]
  if (matches.length === 1 && selected !== undefined) return selected
  return yield* new DeviceSelectionError({
    message:
      matches.length === 0
        ? [
            `No Cohall device or bot matches ${target}; use cohall devices or cohall bots`,
            ...gatewayWarnings(devices),
          ].join(". ")
        : [
            `${target} is ambiguous; use a device ID from cohall devices or a bot target from cohall bots`,
            ...(candidates.size > 0 && matches.length <= 5
              ? [`Matching bot targets: ${[...candidates.keys()].join(", ")}`]
              : []),
            ...(deviceMatches.length > 1
              ? [
                  "If one is an old pairing of the same computer, the relay owner can remove it with cohall forget <device-id>",
                ]
              : []),
          ].join(". "),
    devices: [
      ...deviceMatches.map((device) => `${device.name} (@${device.id})`),
      ...botMatches.map(
        ({ device, bot }) => `${bot.name} on ${device.name} (@${device.id}/${bot.id})`,
      ),
    ],
  })
})

/** Stops a target typed without @ from becoming part of a prompt that another computer runs. */
export const rejectUnmarkedTarget = Effect.fn("Cohall.rejectUnmarkedTarget")(function* (
  client: CommandClient,
  word: string,
) {
  const named = yield* selectTarget(client, word).pipe(
    Effect.as(true),
    Effect.catchTag("Cohall.DeviceSelectionError", ({ devices }) =>
      Effect.succeed(devices.length > 0),
    ),
  )
  if (named)
    return yield* new DeviceSelectionError({
      message: `${word} is the name of a device or bot. To send the task there, write "@${word}". If it is part of the prompt, put the whole prompt in quotes.`,
      devices: [],
    })
})

export const taskResult = (task: TaskSnapshot): TaskResult => {
  const question = task.clarifications?.at(-1)
  return TaskResult.make({
    task_id: task.id,
    thread_id: task.threadId,
    status: task.status,
    provider: task.provider,
    target_device_id: task.targetDeviceId,
    ...(task.botId === undefined ? {} : { bot_id: task.botId }),
    ...(task.result === undefined ? {} : { result: task.result }),
    ...(task.error === undefined ? {} : { error: task.error }),
    ...(task.expiresAt === undefined ? {} : { expires_at: task.expiresAt }),
    ...(task.progress === undefined ? {} : { progress: task.progress }),
    ...(task.status === "needs_input" && question !== undefined ? { input_request: question } : {}),
  })
}

export const markResultSeen = async (
  client: CommandClient,
  task: TaskSnapshot,
  signal?: AbortSignal,
): Promise<string | undefined> => {
  signal?.throwIfAborted()
  // Older relays omit inboxPending and still need the receipt.
  if (!isTerminalTask(task) || task.inboxPending === false) return
  // Allow a brief retry without holding a finished answer through a full relay outage.
  const warning = await Effect.runPromise(
    client.markCompletionSeen(task.id).pipe(Effect.timeoutOption("2 seconds")),
    { signal },
  )
    .then((ack) => (ack._tag === "None" ? "The inbox update timed out." : undefined))
    .catch((cause: unknown) => {
      signal?.throwIfAborted()
      // A legacy relay may have no inbox route or no entry for this caller.
      if (
        task.inboxPending === undefined &&
        cause instanceof RelayRequestError &&
        cause.status === 404
      )
        return undefined
      return `The inbox update failed (${cause instanceof Error ? cause.message : String(cause)}).`
    })
  if (warning === undefined) return
  return `Result received. ${warning} Check cohall inbox or the completion_inbox MCP tool.`
}

export const acknowledgedTaskResult = async (
  client: CommandClient,
  task: TaskSnapshot,
  signal?: AbortSignal,
): Promise<TaskResult> => {
  const result = taskResult(task)
  const warning = await markResultSeen(client, task, signal)
  return warning === undefined ? result : TaskResult.make({ ...result, inbox_warning: warning })
}

// A client-only pairing can replace the client session without changing the worker;
// a device-only worker has no client credential at all.
const taskUpdateToken = (configuration: TaskUpdateConfiguration): string =>
  "token" in configuration
    ? (configuration.deviceToken ?? configuration.token)
    : configuration.deviceToken

const workerClient = (configuration: TaskUpdateConfiguration) =>
  make({ baseUrl: configuration.relayUrl, token: taskUpdateToken(configuration) })

// Agents may update their task without approval, so a delegated agent must stay on its own.
const taskToUpdate = (
  { mcpTaskId, mcpTaskRunId }: TaskUpdateConfiguration,
  requested: string | undefined,
): { readonly id: TaskId; readonly runId: TaskRunId | undefined } => {
  const id = requested ?? mcpTaskId
  if (id === undefined) throw new Error("Task id is required outside delegated work")
  if (mcpTaskId !== undefined && id !== mcpTaskId)
    throw new Error(`This agent is working on task ${mcpTaskId} and can't update another task`)
  return {
    id: Schema.decodeUnknownSync(TaskId)(id),
    runId: mcpTaskId === undefined ? undefined : mcpTaskRunId,
  }
}

export const reportProgress = (
  configuration: TaskUpdateConfiguration,
  note: string,
  taskId?: string,
) => {
  const { id, runId } = taskToUpdate(configuration, taskId)
  return workerClient(configuration).reportTaskProgress(
    id,
    Schema.decodeUnknownSync(TaskProgressInput)({
      note,
      ...(runId === undefined ? {} : { runId }),
    }),
  )
}

export const requestInput = Effect.fn("Cohall.requestInput")(function* (
  configuration: TaskUpdateConfiguration,
  question: RequestTaskInput["question"],
  taskId?: TaskId,
  runId?: TaskRunId,
) {
  const { id, runId: inheritedRun } = yield* Effect.try({
    try: () => taskToUpdate(configuration, taskId),
    catch: (cause) =>
      new RelayRequestError({
        operation: "Cohall.requestInput",
        message: cause instanceof Error ? cause.message : String(cause),
      }),
  })
  let turn = runId ?? inheritedRun
  if (turn === undefined) {
    if (!("token" in configuration))
      return yield* new RelayRequestError({
        operation: "Cohall.requestInput",
        message: "No client credential to look up the current turn. Pass --run-id or MCP run_id.",
      })
    const client = make({ baseUrl: configuration.relayUrl, token: configuration.token })
    turn = (yield* client.getTaskTurn(id)).runId
  }
  if (turn === undefined)
    return yield* new RelayRequestError({
      operation: "Cohall.requestInput",
      message: "Task has no current worker turn; upgrade the relay and worker",
    })
  return yield* workerClient(configuration).requestTaskInput(id, { runId: turn, question })
})

export const createDelegation = Effect.fn("Cohall.createDelegation")(function* (
  client: CommandClient,
  configuration: ClientConfiguration,
  options: DelegateOptions,
) {
  if (
    options.requestId !== undefined &&
    options.threadId !== undefined &&
    options.target === undefined &&
    options.provider === undefined &&
    options.parentTaskId === undefined &&
    configuration.mcpTaskId === undefined
  )
    return yield* new DeviceSelectionError({
      message: "With a request ID, select a target or provider explicitly for thread follow-ups",
      devices: [],
    })
  let target =
    options.target === undefined ? undefined : yield* selectTarget(client, options.target)
  if (
    target === undefined &&
    options.requestId === undefined &&
    options.threadId !== undefined &&
    options.provider === undefined &&
    options.parentTaskId === undefined &&
    configuration.mcpTaskId === undefined
  ) {
    const context = yield* client
      .threadContext(options.threadId, "target")
      .pipe(Effect.retry(outageRetry))
    const previous =
      context.latestRootTask ?? context.tasks.findLast((task) => task.parentTaskId === undefined)
    if (previous === undefined) {
      return yield* new DeviceSelectionError({
        message:
          "Earlier thread targets are no longer in the retained context; specify --target or --provider",
        devices: [],
      })
    }
    if (previous.provider === "grok-bot" && previous.botId !== undefined) {
      // A saved Bot ID identifies a conversation. A different Bot may now have that name.
      target = { deviceId: previous.targetDeviceId, botId: previous.botId }
    }
  }
  const botId = target?.botId
  if (botId !== undefined && options.provider !== undefined && options.provider !== "grok-bot") {
    return yield* new DeviceSelectionError({
      message: `A bot target requires provider grok-bot, not ${options.provider}`,
      devices: [],
    })
  }
  if (botId === undefined && options.provider === "grok-bot") {
    return yield* new DeviceSelectionError({
      message: "Select a bot with --target; use cohall bots to list available bots",
      devices: [],
    })
  }
  const provider = botId === undefined ? options.provider : "grok-bot"
  const inheritedThread = configuration.mcpThreadId
  const parentTaskId =
    options.parentTaskId ??
    (configuration.mcpTaskId === undefined
      ? undefined
      : yield* Schema.decodeUnknownEffect(TaskId)(configuration.mcpTaskId))
  const input: CreateTaskInput = {
    prompt: options.prompt,
    ...(options.requestId === undefined ? {} : { requestId: options.requestId }),
    ...(target === undefined ? {} : { targetDeviceId: target.deviceId }),
    ...(botId === undefined ? {} : { botId }),
    ...(options.threadId !== undefined
      ? { threadId: options.threadId }
      : inheritedThread === undefined
        ? {}
        : { threadId: Schema.decodeUnknownSync(ThreadId)(inheritedThread) }),
    ...(options.context === undefined ? {} : { context: options.context }),
    ...(options.workspace === undefined ? {} : { workspace: options.workspace }),
    ...(provider === undefined ? {} : { provider }),
    ...(parentTaskId === undefined ? {} : { parentTaskId }),
    ...(options.attachments === undefined ? {} : { attachments: options.attachments }),
    ...(options.expiresAt === undefined ? {} : { expiresAt: options.expiresAt }),
  }
  return yield* client.createTask(input)
})

const continues =
  "Only the wait ended; the task continues. Wait for this task again or cancel it; sending the work again could run it twice."

// Below the client's 30-second request limit and common proxy idle limits.
const heldPollSeconds = 20

export const waitForTask = Effect.fn("Cohall.waitForTask")(function* (
  client: CommandClient,
  initial: TaskSnapshot | TaskId,
  timeoutSeconds: number,
) {
  const id = typeof initial === "string" ? initial : initial.id
  let task = typeof initial === "string" ? undefined : initial
  let unreachableSince: string | undefined
  const deadline = (yield* Clock.currentTimeMillis) + timeoutSeconds * 1_000
  // Known tasks survive relay restarts and proxy outages, so polls keep their last state.
  return yield* Effect.gen(function* () {
    if (task === undefined) {
      task = yield* client
        .getTaskStatus(id)
        .pipe(Effect.retry({ while: isRelayOutage, schedule: Schedule.spaced("1 second") }))
    }
    while (!isSettledTask(task)) {
      const known: TaskSnapshot = task
      const askedAt = yield* Clock.currentTimeMillis
      // The last answers must arrive before the timeout, or it would report an outdated status.
      const remainingSeconds = Math.floor((deadline - askedAt) / 1_000) - 1
      const heldSeconds = Math.max(1, Math.min(heldPollSeconds, remainingSeconds))
      // The wait timeout bounds polling through an outage.
      task = yield* client.getTaskStatus(id, heldSeconds).pipe(
        // A proxy can end a held request early although the relay is up, so ask once without holding.
        Effect.catchIf(isRelayOutage, () => client.getTaskStatus(id)),
        Effect.tap(() => Effect.sync(() => (unreachableSince = undefined))),
        Effect.catchIf(isRelayOutage, () =>
          Effect.sync(() => {
            unreachableSince ??= new Date().toISOString()
            return known
          }),
        ),
      )
      if (isSettledTask(task)) break
      // An older or unreachable relay answers at once instead of holding the request.
      const elapsed = (yield* Clock.currentTimeMillis) - askedAt
      // The clock can step back during a held request, so never pause for more than a second.
      yield* Effect.sleep(Math.min(1_000, Math.max(0, 1_000 - elapsed)))
    }
    return task
  }).pipe(
    Effect.mapError((cause) => {
      if (typeof initial === "string") return cause
      const message = `${cause.message}\nCohall accepted the task. Resume with cohall wait ${id} or the wait_task tool.`
      return cause instanceof RelayRequestError
        ? new RelayRequestError({ ...cause, message })
        : new RelayDecodeError({ ...cause, message })
    }),
    Effect.timeoutOrElse({
      duration: timeoutSeconds * 1_000,
      orElse: () =>
        new TaskWaitTimeoutError({
          message:
            task === undefined
              ? `Task ${id} did not return its status after ${timeoutSeconds} seconds because the relay did not answer. Run cohall doctor to check the connection, then wait for this task again.`
              : unreachableSince === undefined
                ? `Task ${id} is still ${task.status} after ${timeoutSeconds} seconds. ${continues}`
                : `Stopped waiting for task ${id} after ${timeoutSeconds} seconds: the relay has been unreachable since ${unreachableSince}, and the task was last ${task.status}. ${continues}`,
          taskId: id,
          ...(task === undefined ? {} : { status: task.status }),
        }),
    }),
  )
})

export const followTaskTrace = Effect.fn("Cohall.followTaskTrace")(function* (
  client: CommandClient,
  taskId: TaskId,
  onTrace: (trace: TaskTrace) => Promise<void>,
) {
  const snapshot = client.traceTask(taskId, { waitSeconds: heldPollSeconds })
  let current: TaskTrace | null = yield* snapshot
  const reconnect = snapshot.pipe(
    Effect.retry({ while: isRelayOutage, schedule: Schedule.spaced("1 second") }),
  )
  let shown: string | undefined
  let revision: string | undefined
  while (true) {
    if (current !== null) {
      const { revision: cursor, ...trace }: TaskTrace = current
      revision = cursor
      const key = JSON.stringify([trace.status, trace.events, trace.progress, trace.clarifications])
      if (key !== shown) yield* Effect.promise(() => onTrace(trace))
      if (terminalTaskStatuses.has(trace.status)) return trace
      shown = key
    }
    // Older relays ignore the wait and return a snapshot without a revision.
    if (revision === undefined) {
      yield* Effect.sleep("1 second")
      current = yield* reconnect
      continue
    }
    const started = yield* Clock.currentTimeMillis
    current = yield* client
      .waitForTraceChange(taskId, revision, heldPollSeconds)
      .pipe(Effect.catchIf(isRelayOutage, () => reconnect))
    if (current === null || current.revision === revision) {
      const elapsed = (yield* Clock.currentTimeMillis) - started
      if (elapsed < 1_000) yield* Effect.sleep(Math.min(1_000, 1_000 - elapsed))
    }
  }
})
