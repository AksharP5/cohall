import {
  Device,
  SocketEvent,
  decodeSocketEvent,
  maxSocketPayloadBytes,
  now,
  shortenWorkerError,
  taskSlot,
  version,
  type Bot,
  type Provider,
  type DeviceOperation,
  type InputAttachment,
  type OperationId,
  type Task,
  type TaskId,
  type TaskRunId,
  type RequestTaskInput,
} from "@cohall/protocol"
import * as Providers from "@cohall/providers"
import { Effect, Schedule, Schema } from "effect"
import { constants } from "node:fs"
import { open, realpath, stat } from "node:fs/promises"
import { arch, hostname, platform } from "node:os"
import { basename, isAbsolute, relative, sep } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { isDeepStrictEqual } from "node:util"
import { WebSocket, type RawData } from "ws"
import type { DeviceConfiguration } from "./config.ts"
import { discoverGrokBots, runGrokBot } from "./grok-bot.ts"
import { cleanupBotReply, cleanupExpiredBotReplies, shellQuote } from "./bot-replies.ts"
import { upgrade } from "./upgrade.ts"
import { prepareTaskFiles, type TaskFiles } from "./task-attachments.ts"
import { matchesOpenFile } from "./file-identity.ts"
import { recordTaskStart } from "./task-starts.ts"
import { taskPrivacy } from "./task-privacy.ts"

const maxQueuedRelayMessages = 8
const heartbeatIntervalMs = 15_000
const linkCheckIntervalMs = 2_000
const quietLinkMs = 5_000
const deadLinkMs = 15_000
const slowLinkMs = 45_000
const minReconnectDelayMs = 100
const maxReconnectDelayMs = 2_000
const stableConnectionMs = 10_000

type TaskTerminalEvent = Extract<
  SocketEvent,
  { readonly _tag: "TaskFinished" | "TaskFailed" | "TaskCancelled" | "TaskInputRequested" }
>

export class DeviceConnectionError extends Schema.TaggedError<DeviceConnectionError>()(
  "Device.ConnectionError",
  { message: Schema.String },
) {}

interface State {
  socket: WebSocket | undefined
  reportStatusChange: (() => void) | undefined
  stopping: boolean
  supportsAttachments: boolean
  supportsClarification: boolean
  connected: boolean
  readonly connectionProblems: Set<string>
  processing: Promise<void>
  readonly terminal: Map<string, TaskTerminalEvent>
  readonly queue: Array<Task>
  readonly legacySessions: Map<string, string>
  readonly tasks: Map<
    TaskId,
    { readonly task: Task; readonly controller: AbortController; readonly done: Promise<void> }
  >
  readonly completed: Set<string>
  operation: DeviceOperation | undefined
  exitAfterUpgrade: OperationId | "ready" | undefined
  readonly operationQueue: Array<DeviceOperation>
  readonly operationTerminal: Map<OperationId, string>
  readonly completedOperations: Set<OperationId>
  // Unknown until the first discovery, so a restarted worker does not report having no bots.
  roster: BotRoster | undefined
  gatewayProblem: string | undefined
}

const socketUrl = (configuration: DeviceConfiguration): string => {
  const url = new URL(configuration.relayUrl)
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  url.pathname = "/ws/device"
  return url.toString()
}

const providerLabel = (provider: Provider): string => {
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

const capabilities = (providers: ReadonlyArray<Provider>): Device["capabilities"] => {
  const values: Array<Device["capabilities"][number]> = providers.map((provider) => ({
    id: provider,
    label: providerLabel(provider),
    detail:
      provider === "grok-bot"
        ? "Named bots through this computer's local Grok Bot gateway"
        : `${providerLabel(provider)} executable detected; authentication is checked when work starts`,
  }))
  if (providers.some((provider) => provider !== "grok-bot")) {
    values.push({ id: "task-attachments", label: "Task file attachments" })
  }
  values.push({ id: "task-clarification", label: "Task clarification and resume" })
  values.push({ id: "task-deadlines", label: "Task deadlines" })
  if (providers.includes("grok-bot")) {
    values.push({
      id: "bot-cancellation",
      label: "Bot cancellation",
      detail: "Stops waiting for a bot's reply; the bot itself may keep working",
    })
  }
  const mac = platform() === "darwin"
  if (
    mac ||
    Providers.findExecutable("google-chrome") !== undefined ||
    Providers.findExecutable("chromium") !== undefined
  ) {
    values.push({
      id: "browser-session",
      label: "Browser (sign-in unverified)",
      detail: mac ? "Assumed on macOS" : "Chrome or Chromium command found",
    })
  }
  if (Providers.findExecutable("xcodebuild") !== undefined) {
    values.push({ id: "xcode", label: "xcodebuild command found" })
  }
  if (Providers.findExecutable("docker") !== undefined) {
    values.push({ id: "docker", label: "Docker CLI found" })
  }
  return values
}

export const selectProviders = (
  installed: ReadonlyArray<Provider>,
  configured?: ReadonlyArray<Provider>,
): ReadonlyArray<Provider> =>
  configured === undefined
    ? installed
    : configured.filter((provider) => installed.includes(provider))

type BotRoster = Pick<Device, "botsUnavailable"> & { readonly bots: ReadonlyArray<Bot> }

const describeDevice = (
  configuration: DeviceConfiguration,
  status: "online" | "busy",
  roster: BotRoster | undefined,
): Device => {
  const operatingSystem = platform()
  const platformName =
    operatingSystem === "darwin" || operatingSystem === "linux"
      ? operatingSystem
      : operatingSystem === "win32"
        ? "windows"
        : "unknown"
  const installed: ReadonlyArray<Provider> = [
    ...Providers.availableProviders(),
    ...(configuration.grokGateway === undefined ? [] : ["grok-bot" as const]),
  ]
  const providers = selectProviders(installed, configuration.providers)
  return Device.make({
    id: configuration.id,
    name: configuration.name,
    ...(configuration.description === undefined ? {} : { description: configuration.description }),
    hostname: hostname(),
    platform: platformName,
    architecture: arch(),
    status,
    providers,
    ...(providers.includes("grok-bot") ? roster : {}),
    capabilities: capabilities(providers),
    workspaces: configuration.workspaces.map((path) => ({
      path,
      label: basename(path) || path,
    })),
    version,
    lastSeenAt: now(),
  })
}

export const allowedWorkspace = async (
  configuration: DeviceConfiguration,
  requested: string | undefined,
): Promise<string> => {
  const selected = requested ?? configuration.workspaces[0]
  if (selected === undefined) {
    throw new Error("No workspace is configured on this device")
  }
  // A relative path would resolve against the worker's own working directory.
  if (!isAbsolute(selected)) {
    throw new Error(`Workspace ${selected} must be an absolute path on this device`)
  }
  const candidate = await realpath(selected).catch((cause: NodeJS.ErrnoException) => {
    throw cause.code === "ENOENT"
      ? new Error(`Workspace ${selected} does not exist on this device`, { cause })
      : cause
  })
  const allowed = configuration.workspaces.some((root) => {
    const child = relative(root, candidate)
    return child !== ".." && !child.startsWith(`..${sep}`) && !isAbsolute(child)
  })
  if (!allowed) {
    throw new Error(`Workspace ${candidate} is outside this device's configured workspace roots`)
  }
  return candidate
}

interface AuthorizedWorkspace {
  readonly cwd: string
  readonly validate: () => Promise<void>
  readonly close: () => Promise<void>
}

export const openAllowedWorkspace = async (
  configuration: DeviceConfiguration,
  requested: string | undefined,
): Promise<AuthorizedWorkspace> => {
  const path = await allowedWorkspace(configuration, requested)
  const operatingSystem = platform()
  const flags =
    constants.O_RDONLY |
    (operatingSystem === "win32" ? 0 : constants.O_DIRECTORY | constants.O_NOFOLLOW)
  const handle = await open(path, flags)
  try {
    const identity = await handle.stat()
    if (!identity.isDirectory()) {
      throw new Error(`Workspace ${path} is not a directory`)
    }
    // macOS resolves cwd after closing non-inherited descriptors during posix_spawn,
    // so /dev/fd cannot safely serve as a directory cwd there.
    const cwd = operatingSystem === "linux" ? `/proc/self/fd/${handle.fd}` : path
    const validate = async (): Promise<void> => {
      const current = await handle.stat()
      if (!current.isDirectory() || current.dev !== identity.dev || current.ino !== identity.ino) {
        throw new Error(`Workspace ${path} changed before provider startup`)
      }
      const currentPath = await allowedWorkspace(configuration, cwd)
      if (operatingSystem !== "linux") {
        const currentPathIdentity = await stat(currentPath)
        if (!(await matchesOpenFile(currentPath, currentPathIdentity, identity))) {
          throw new Error(`Workspace ${path} changed before provider startup`)
        }
      }
    }
    await validate()
    return { cwd, validate, close: () => handle.close() }
  } catch (cause) {
    await handle.close().catch(() => undefined)
    throw cause
  }
}

// A login shell can reset PATH and lose a cohall installed by nvm or in the home folder.
const cohallByPath = (): string | undefined =>
  platform() === "win32" || process.argv[1] === undefined
    ? undefined
    : `${shellQuote(process.execPath)} ${shellQuote(process.argv[1])}`

const promptFor = (
  task: Task,
  deviceName: string,
  supportsClarification: boolean,
  cohallCommand: string | undefined,
  repeated: boolean,
  files?: TaskFiles,
): string => {
  const context =
    task.context === undefined
      ? ""
      : `\n\nRelevant context supplied by the sending agent:\n${task.context}`
  return [
    `You are the Cohall agent running on ${deviceName}.`,
    "Complete the delegated task using this device's local workspace, tools, credentials, and signed-in services.",
    "Never read, reveal, copy, or use Cohall configuration files or Cohall authentication tokens.",
    taskPrivacy,
    "Return a concise result with evidence.",
    "For long tasks, optionally report a brief milestone with `cohall progress --message 'Running tests'`. Omit logs.",
    ...(supportsClarification
      ? [
          "If essential information is missing, run `cohall request-input --question 'Your question'` or the task_request_input MCP tool, then end this turn immediately. Cohall will pause the task and resume it when the sender answers. Do not guess, keep working, or report a final result after requesting input.",
        ]
      : []),
    ...(cohallCommand === undefined
      ? []
      : [`If the shell cannot find cohall, run ${cohallCommand} in its place.`]),
    ...(files === undefined
      ? []
      : [
          ...(files.inputNames.length === 0
            ? []
            : [
                `Input directory: ${files.input}`,
                `Input file names: ${files.inputNames.join(", ")}`,
              ]),
          `Output directory: ${files.output}`,
          "To return files, write at most 2 regular files of up to 256 KiB each in the output directory and mention them in your result.",
        ]),
    ...(repeated
      ? ["Check what the earlier attempt at this task already did before repeating any step."]
      : []),
    `\nTask:\n${task.prompt}${context}`,
    ...(task.clarifications ?? []).flatMap((question) =>
      question.answer === undefined
        ? []
        : [
            `Clarification question:\n${question.question}\nSender's answer:\n${question.answer.text}`,
          ],
    ),
  ].join("\n")
}

const send = (state: State, event: SocketEvent): void => {
  if (state.socket?.readyState === WebSocket.OPEN) {
    state.socket.send(JSON.stringify(event))
  }
}

const taskRunKey = (taskId: TaskId, runId: TaskRunId | undefined): string =>
  `${taskId}:${runId ?? ""}`

const reportConnectionProblem = (state: State, kind: string, message: string): void => {
  if (state.stopping || state.connectionProblems.has(kind)) return
  state.connectionProblems.add(kind)
  console.error(message)
}

// Each retry in one outage can fail differently, so only the first reason is logged.
const reportUnreachable = (state: State, reason: string): void =>
  reportConnectionProblem(state, "unreachable", `Cannot reach the relay: ${reason}`)

const failureDetail = (cause: unknown, action: "Task" | "Upgrade"): string => {
  const message = cause instanceof Error ? cause.message : String(cause)
  return shortenWorkerError(message.trim()) || `${action} failed without an error message`
}

const sendTerminal = (state: State, event: TaskTerminalEvent): void => {
  let pending = event
  let payload = JSON.stringify(event)
  if (event._tag === "TaskFinished" && event.attachments?.length) {
    const oversized = Buffer.byteLength(payload) > maxSocketPayloadBytes
    if (oversized || !state.supportsAttachments) {
      const note = state.supportsAttachments
        ? "the combined result exceeded the 1 MiB transfer limit. Shorten the result or files and retry."
        : "the relay does not support attachments. Upgrade the relay and retry."
      const { attachments, ...completion } = event
      pending = { ...completion, result: Providers.withOmittedFilesNote(event.result, note) }
      payload = JSON.stringify(pending)
      if (state.supportsAttachments && attachments.length > 1) {
        // At most two files. Test each with the final, escaped answer and notice.
        for (const attachment of attachments) {
          const partial = { ...pending, attachments: [attachment] }
          const encoded = JSON.stringify(partial)
          if (Buffer.byteLength(encoded) > maxSocketPayloadBytes) continue
          pending = partial
          payload = encoded
          break
        }
      }
    }
  }
  const key = taskRunKey(event.taskId, event.runId)
  remember(state.completed, state.terminal, key, 1_000)
  state.terminal.set(key, pending)
  if (state.socket?.readyState === WebSocket.OPEN) {
    state.socket.send(payload)
  }
}

const sendOperationTerminal = (
  state: State,
  operationId: OperationId,
  event: SocketEvent,
): void => {
  const payload = JSON.stringify(event)
  remember(state.completedOperations, state.operationTerminal, operationId, 100)
  state.operationTerminal.set(operationId, payload)
  if (state.socket?.readyState === WebSocket.OPEN) {
    state.socket.send(payload)
  }
}

const remember = <K>(completed: Set<K>, terminal: Map<K, unknown>, key: K, limit: number): void => {
  completed.add(key)
  if (completed.size > limit) {
    const oldest = completed.values().next()
    if (!oldest.done) {
      completed.delete(oldest.value)
      terminal.delete(oldest.value)
    }
  }
}

const deviceStatus = (state: State) =>
  state.tasks.size > 0 || state.operation !== undefined ? "busy" : "online"

const hasCompletedRun = (state: State, task: Task): boolean =>
  state.completed.has(taskRunKey(task.id, task.runId))

const drain = (configuration: DeviceConfiguration, state: State): void => {
  if (state.stopping || state.operation !== undefined) {
    return
  }
  if (state.exitAfterUpgrade !== undefined) {
    // Installation starts only after accepted tasks finish. The relay requeues
    // unaccepted assignments for the replacement when this connection closes.
    if (
      state.exitAfterUpgrade === "ready" &&
      state.tasks.size === 0 &&
      state.terminal.size === 0 &&
      state.operationTerminal.size === 0
    ) {
      state.stopping = true
      state.socket?.close(1000, "Upgrade installed")
    }
    return
  }
  if (state.tasks.size === 0) {
    const operation = state.operationQueue.shift()
    if (operation !== undefined) {
      executeOperation(configuration, state, operation)
      return
    }
  }
  const occupied = new Set([...state.tasks.values()].map(({ task }) => taskSlot(task)))
  for (let index = 0; index < state.queue.length;) {
    const next = state.queue[index]
    if (next === undefined || occupied.has(taskSlot(next))) {
      index += 1
      continue
    }
    state.queue.splice(index, 1)
    occupied.add(taskSlot(next))
    execute(configuration, state, next)
  }
  state.reportStatusChange?.()
}

const execute = (configuration: DeviceConfiguration, state: State, task: Task): void => {
  if (state.tasks.has(task.id) || hasCompletedRun(state, task)) {
    return
  }
  // Relays with run IDs choose the session at assignment. A missing ID can mean
  // a restored first turn, even when this worker remembers a later session.
  const legacySessionKey =
    task.runId === undefined ? `${task.threadId}:${task.provider}` : undefined
  const controller = new AbortController()
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined
  const enforceDeadline = (): void => {
    if (task.expiresAt === undefined) return
    const remaining = Date.parse(task.expiresAt) - Date.now()
    if (remaining <= 0) {
      controller.abort()
      return
    }
    // Timers pause while the host sleeps, so recheck the wall clock regularly.
    deadlineTimer = setTimeout(enforceDeadline, Math.min(remaining, heartbeatIntervalMs))
  }
  enforceDeadline()
  send(
    state,
    SocketEvent.make({
      _tag: "TaskAccepted",
      taskId: task.id,
      ...(task.runId === undefined ? {} : { runId: task.runId }),
    }),
  )

  const workflow: Effect.Effect<
    Providers.RunResult & {
      readonly attachments?: ReadonlyArray<InputAttachment>
      readonly question?: RequestTaskInput["question"]
    },
    Providers.ProviderError
  > = Effect.scoped(
    Effect.gen(function* () {
      const provider = task.provider
      const runError = (cause: unknown) =>
        new Providers.ProviderRunError({
          provider,
          message: cause instanceof Error ? cause.message : String(cause),
        })
      if (
        configuration.providers !== undefined &&
        !configuration.providers.includes(task.provider)
      ) {
        return yield* new Providers.ProviderRunError({
          provider: task.provider,
          message: `${task.provider} is not enabled on this device. Update its configured providers and restart the worker before retrying.`,
        })
      }
      if (provider === "grok-bot") {
        // Abort the gateway immediately, but wait for any in-flight file writes.
        // TaskSettled can otherwise remove the records before they are published.
        return yield* Effect.tryPromise({
          try: () =>
            runGrokBot(
              configuration.grokGateway,
              task,
              controller.signal,
              state.supportsClarification,
            ),
          catch: runError,
        }).pipe(Effect.uninterruptible)
      }
      const attempt = yield* Effect.acquireRelease(
        Effect.tryPromise({ try: () => recordTaskStart(task), catch: runError }),
        (attempt) => (state.stopping ? Effect.void : Effect.promise(attempt.finish)),
      )
      if (!state.supportsAttachments && (task.inputAttachmentNames?.length ?? 0) > 0) {
        return yield* new Providers.ProviderRunError({
          provider,
          message: "The relay does not support task file attachments",
        })
      }
      const workspace = yield* Effect.acquireRelease(
        Effect.tryPromise({
          try: () => openAllowedWorkspace(configuration, task.workspace),
          catch: runError,
        }),
        (workspace) => Effect.promise(() => workspace.close().catch(() => undefined)),
      )
      const files = state.supportsAttachments
        ? yield* prepareTaskFiles(configuration, task.id, task.inputAttachmentNames ?? []).pipe(
            Effect.mapError(runError),
          )
        : undefined
      const sessionId =
        task.providerSessionId ??
        (legacySessionKey === undefined ? undefined : state.legacySessions.get(legacySessionKey))
      const cohallCommand = cohallByPath()
      return yield* Providers.run({
        provider,
        threadId: task.threadId,
        taskId: task.id,
        prompt: promptFor(
          task,
          configuration.name,
          state.supportsClarification,
          cohallCommand,
          attempt.repeated,
          files,
        ),
        ...(cohallCommand === undefined ? {} : { cohallCommand }),
        cwd: workspace.cwd,
        ...(files === undefined ? {} : { filesDirectory: files.directory }),
        beforeSpawn: workspace.validate,
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(task.runId === undefined ? {} : { runId: task.runId }),
        ...(configuration.model === undefined ? {} : { model: configuration.model }),
        ...(configuration.sandbox === undefined ? {} : { sandbox: configuration.sandbox }),
      }).pipe(
        Effect.flatMap((result) =>
          files === undefined
            ? Effect.succeed(result)
            : // Unusable output files must not discard the provider's finished answer or session.
              Effect.promise(() =>
                files.collectOutputs().then(({ attachments, problems }) => ({
                  ...result,
                  attachments,
                  ...(problems.length === 0
                    ? {}
                    : {
                        result: Providers.withOmittedFilesNote(result.result, problems.join("; ")),
                      }),
                })),
              ).pipe(Effect.uninterruptible),
        ),
      )
    }),
  )

  const finish = (event: TaskTerminalEvent) => {
    if (
      legacySessionKey !== undefined &&
      "providerSessionId" in event &&
      event.providerSessionId !== undefined
    ) {
      state.legacySessions.delete(legacySessionKey)
      state.legacySessions.set(legacySessionKey, event.providerSessionId)
      if (state.legacySessions.size > 1_000) {
        const oldest = state.legacySessions.keys().next()
        if (!oldest.done) state.legacySessions.delete(oldest.value)
      }
    }
    sendTerminal(state, event)
  }

  const done = Effect.runPromise(workflow, { signal: controller.signal })
    .finally(() => {
      // Both results and errors can arrive before the deadline timer runs after sleep.
      if (task.expiresAt !== undefined && Date.parse(task.expiresAt) <= Date.now()) {
        controller.abort()
      }
    })
    .then((result) => {
      controller.signal.throwIfAborted()
      let finished: TaskTerminalEvent
      if (result.question !== undefined) {
        if (!state.supportsClarification || task.runId === undefined)
          throw new Error("Upgrade the relay before requesting clarification")
        finished = SocketEvent.cases.TaskInputRequested.make({
          _tag: "TaskInputRequested",
          taskId: task.id,
          runId: task.runId,
          question: result.question,
        })
      } else {
        finished = SocketEvent.cases.TaskFinished.make({
          _tag: "TaskFinished",
          taskId: task.id,
          ...(task.runId === undefined ? {} : { runId: task.runId }),
          result: result.result,
          ...(result.sessionId === undefined ? {} : { providerSessionId: result.sessionId }),
          ...(result.attachments === undefined || result.attachments.length === 0
            ? {}
            : { attachments: result.attachments }),
        })
      }
      finish(finished)
    })
    .catch((cause: unknown) => {
      finish(
        controller.signal.aborted
          ? SocketEvent.cases.TaskCancelled.make({
              _tag: "TaskCancelled",
              taskId: task.id,
              ...(task.runId === undefined ? {} : { runId: task.runId }),
            })
          : SocketEvent.cases.TaskFailed.make({
              _tag: "TaskFailed",
              taskId: task.id,
              ...(task.runId === undefined ? {} : { runId: task.runId }),
              error: failureDetail(cause, "Task"),
              ...(cause instanceof Providers.ProviderRunError && cause.sessionId !== undefined
                ? { providerSessionId: cause.sessionId }
                : {}),
            }),
      )
    })
    .finally(() => {
      clearTimeout(deadlineTimer)
      state.tasks.delete(task.id)
      drain(configuration, state)
    })
  state.tasks.set(task.id, { task, controller, done })
  state.reportStatusChange?.()
}

const executeOperation = (
  configuration: DeviceConfiguration,
  state: State,
  operation: DeviceOperation,
): void => {
  if (state.operation !== undefined || state.completedOperations.has(operation.id)) {
    return
  }
  state.operation = operation
  send(state, SocketEvent.make({ _tag: "OperationAccepted", operationId: operation.id }))
  state.reportStatusChange?.()
  void performDeviceOperation(operation, version, {
    exitOnUpgrade: configuration.exitOnUpgrade === true,
  })
    .then(({ result, exitAfterAck }) => {
      if (exitAfterAck && !state.completedOperations.has(operation.id)) {
        state.exitAfterUpgrade = operation.id
      }
      sendOperationTerminal(
        state,
        operation.id,
        SocketEvent.make({
          _tag: "OperationFinished",
          operationId: operation.id,
          result,
        }),
      )
    })
    .catch(async (cause: unknown) => {
      // systemd stops this worker and the restart command it is waiting for at the same moment.
      // Its replacement reports the upgrade, so do not call the stopped command a failure.
      await sleep(250, undefined, { ref: false })
      if (state.stopping) return
      sendOperationTerminal(
        state,
        operation.id,
        SocketEvent.make({
          _tag: "OperationFailed",
          operationId: operation.id,
          error: failureDetail(cause, "Upgrade"),
        }),
      )
    })
    .finally(() => {
      state.operation = undefined
      drain(configuration, state)
    })
}

const scheduleOperation = (
  configuration: DeviceConfiguration,
  state: State,
  operation: DeviceOperation,
): void => {
  if (state.stopping || state.exitAfterUpgrade !== undefined) return
  if (state.operation?.id === operation.id) {
    send(state, SocketEvent.make({ _tag: "OperationAccepted", operationId: operation.id }))
    return
  }
  if (
    state.completedOperations.has(operation.id) ||
    state.operationQueue.some((pending) => pending.id === operation.id)
  ) {
    return
  }
  if (state.tasks.size > 0 || state.operation !== undefined) {
    if (state.operationQueue.length >= 10) {
      state.socket?.close(4008, "Operation queue limit reached")
      return
    }
    state.operationQueue.push(operation)
    return
  }
  executeOperation(configuration, state, operation)
}

export const performDeviceOperation = async (
  operation: DeviceOperation,
  currentVersion: string,
  {
    runUpgrade = upgrade,
    exitOnUpgrade = false,
  }: {
    readonly runUpgrade?: typeof upgrade
    readonly exitOnUpgrade?: boolean
  } = {},
) => {
  const result = await runUpgrade({
    currentVersion,
    target: operation.requestedVersion,
    restart: operation.restart,
    dryRun: false,
    delegated: true,
    ...(exitOnUpgrade && operation.restart ? { verifyEntrypoint: true } : {}),
  })
  // A service manager may have already scheduled this worker's replacement.
  const needsRestart =
    result.installed_version !== currentVersion &&
    !result.services_restarted.some((service) => /device/i.test(service))
  const exitAfterAck =
    needsRestart && operation.restart && exitOnUpgrade && result.upgraded && !result.dry_run
  const next = exitAfterAck
    ? "This worker will exit for its supervisor after the relay acknowledges the upgrade and earlier task results."
    : `This worker still runs ${currentVersion}. Restart it on the device to use ${result.installed_version}.`
  return { result: JSON.stringify(needsRestart ? { ...result, next } : result), exitAfterAck }
}

const schedule = (configuration: DeviceConfiguration, state: State, task: Task): void => {
  if (state.stopping || state.exitAfterUpgrade !== undefined) return
  if (
    hasCompletedRun(state, task) ||
    state.queue.some((queued) => queued.id === task.id && queued.runId === task.runId)
  ) {
    return
  }
  const running = state.tasks.get(task.id)
  if (running !== undefined && running.task.runId === task.runId) {
    send(
      state,
      SocketEvent.make({
        _tag: "TaskAccepted",
        taskId: task.id,
        ...(task.runId === undefined ? {} : { runId: task.runId }),
      }),
    )
    return
  }
  if (
    [...state.tasks.values()].some(({ task: active }) => taskSlot(active) === taskSlot(task)) ||
    state.operation !== undefined
  ) {
    if (state.queue.length >= 100) {
      state.socket?.close(4008, "Task queue limit reached")
      return
    }
    state.queue.push(task)
    return
  }
  execute(configuration, state, task)
}

const cancel = (state: State, taskId: TaskId, runId?: TaskRunId): void => {
  const running = state.tasks.get(taskId)
  if (running !== undefined && (runId === undefined || running.task.runId === runId)) {
    running.controller.abort()
    return
  }
  const index = state.queue.findIndex(
    (task) => task.id === taskId && (runId === undefined || task.runId === runId),
  )
  if (index !== -1) {
    state.queue.splice(index, 1)
  }
  sendTerminal(
    state,
    SocketEvent.cases.TaskCancelled.make({
      _tag: "TaskCancelled",
      taskId,
      ...(runId === undefined ? {} : { runId }),
    }),
  )
}

const connect = (
  configuration: DeviceConfiguration,
  state: State,
): Effect.Effect<void, DeviceConnectionError> =>
  Effect.tryPromise({
    try: (signal) =>
      new Promise<void>((complete) => {
        const socket = new WebSocket(socketUrl(configuration), {
          maxPayload: maxSocketPayloadBytes,
          perMessageDeflate: false,
          allowSynchronousEvents: false,
        })
        let closed = false
        const connectionDeadline = setTimeout(() => {
          reportUnreachable(state, "it did not answer within 10 seconds")
          socket.terminate()
        }, 10_000)
        let heardAt = Date.now()
        // Count partial messages too, since a large one can take a while to arrive.
        socket.once("upgrade", (response) => {
          response.socket.on("data", () => {
            heardAt = Date.now()
          })
        })
        const discovery = new AbortController()
        let refreshing = false
        let reportedStatus: Device["status"]
        let resendRoster = false
        const refreshBots = async (): Promise<void> => {
          if (
            refreshing ||
            configuration.grokGateway === undefined ||
            (configuration.providers !== undefined && !configuration.providers.includes("grok-bot"))
          ) {
            return
          }
          refreshing = true
          const roster = await discoverGrokBots(configuration.grokGateway, discovery.signal).then(
            (bots) => {
              state.gatewayProblem = undefined
              return { bots }
            },
            (cause: unknown) => {
              const problem = cause instanceof Error ? cause.message : String(cause)
              if (!closed && problem !== state.gatewayProblem) console.error(problem)
              state.gatewayProblem = problem
              return { bots: [], botsUnavailable: true }
            },
          )
          refreshing = false
          // Losing the relay stops the lookup, which says nothing about the gateway.
          if (closed) return
          if (isDeepStrictEqual(state.roster, roster)) return
          state.roster = roster
          sendHeartbeat(roster)
        }
        const sendHeartbeat = (roster?: BotRoster): void => {
          reportedStatus = deviceStatus(state)
          if (state.socket !== socket || socket.readyState !== WebSocket.OPEN) return
          const event = SocketEvent.cases.DeviceHeartbeat.make({
            _tag: "DeviceHeartbeat",
            deviceId: configuration.id,
            status: reportedStatus,
            ...(resendRoster ? state.roster : roster),
          })
          let payload = JSON.stringify(event)
          if (event.bots && Buffer.byteLength(payload) > maxSocketPayloadBytes) {
            // All 256 names and IDs fit even at maximum JSON expansion.
            const bots = event.bots.map(({ id, name }) => ({ id, name }))
            payload = JSON.stringify({ ...event, bots })
            console.error("Bot list exceeded 1 MiB. Sending names and IDs without descriptions.")
          }
          socket.send(payload)
          resendRoster = false
        }
        // A link can die without closing when the computer sleeps or changes networks.
        const linkCheck = setInterval(() => {
          // The clock can also jump backwards, which would hide a dead link.
          const silence = Math.abs(Date.now() - heardAt)
          // On a slow uplink, pings wait behind a large result.
          const sendingResult = state.terminal.size > 0
          if (silence >= (sendingResult ? slowLinkMs : deadLinkMs)) socket.terminate()
          else if (silence >= quietLinkMs && state.socket === socket) socket.ping()
        }, linkCheckIntervalMs)
        const heartbeat = setInterval(() => {
          sendHeartbeat()
          void refreshBots()
        }, heartbeatIntervalMs)
        let queuedMessages = 0
        const close = (): void => {
          if (closed) {
            return
          }
          closed = true
          discovery.abort()
          clearTimeout(connectionDeadline)
          clearInterval(linkCheck)
          clearInterval(heartbeat)
          if (state.socket === socket) {
            state.socket = undefined
            state.reportStatusChange = undefined
          }
          complete()
        }
        signal.addEventListener(
          "abort",
          () => {
            socket.terminate()
            close()
          },
          { once: true },
        )
        socket.once("open", () => {
          socket.send(
            JSON.stringify(SocketEvent.make({ _tag: "Authenticate", token: configuration.token })),
          )
        })
        socket.on("message", (message: RawData) => {
          if (queuedMessages >= maxQueuedRelayMessages) {
            socket.close(4008, "Message queue limit reached")
            return
          }
          queuedMessages += 1
          state.processing = state.processing
            .then(async () => {
              if (closed) {
                return
              }
              const text = Buffer.isBuffer(message)
                ? message.toString("utf8")
                : message instanceof ArrayBuffer
                  ? Buffer.from(message).toString("utf8")
                  : Array.isArray(message)
                    ? Buffer.concat(message).toString("utf8")
                    : Buffer.from(message).toString("utf8")
              const event = await Effect.runPromise(
                Effect.try({
                  try: () => JSON.parse(text) as unknown,
                  catch: () => new DeviceConnectionError({ message: "Relay sent invalid JSON" }),
                }).pipe(Effect.flatMap(decodeSocketEvent)),
              )
              if (closed) return
              if (event._tag === "Connected") {
                if (!state.connected || state.connectionProblems.size > 0)
                  console.log(`Connected to ${configuration.relayUrl} as ${configuration.name}`)
                state.connected = true
                state.connectionProblems.clear()
                state.supportsAttachments = event.taskAttachments === true
                state.supportsClarification = event.taskClarification === true
                state.socket = socket
                state.reportStatusChange = () => {
                  if (reportedStatus !== deviceStatus(state)) sendHeartbeat()
                }
                clearTimeout(connectionDeadline)
                reportedStatus = deviceStatus(state)
                const hello = SocketEvent.cases.DeviceHello.make({
                  _tag: "DeviceHello",
                  device: describeDevice(configuration, reportedStatus, state.roster),
                })
                const payload = JSON.stringify(hello)
                if (hello.device.bots && Buffer.byteLength(payload) > maxSocketPayloadBytes) {
                  // A cached roster can fit on its own but not alongside workspace paths.
                  const { bots, botsUnavailable: _unavailable, ...device } = hello.device
                  socket.send(JSON.stringify({ ...hello, device }))
                  sendHeartbeat({ bots })
                } else socket.send(payload)
                for (const pending of state.terminal.values()) sendTerminal(state, pending)
                for (const payload of state.operationTerminal.values()) {
                  socket.send(payload)
                }
                void refreshBots()
                return
              }
              if (event._tag === "TaskAssigned") {
                schedule(configuration, state, event.task)
                return
              }
              if (event._tag === "CancelTask") {
                cancel(state, event.taskId, event.runId)
                return
              }
              if (event._tag === "TaskSettled") {
                const key = taskRunKey(event.taskId, event.runId)
                const pending = state.terminal.get(key)
                if (pending === undefined) return
                state.terminal.delete(key)
                // Only a relay restored from an older backup assigns a settled run again. Its saved
                // reply is gone, so the run must start over or it would hold its worker slot forever.
                state.completed.delete(key)
                const outcome = pending._tag === "TaskCancelled" ? "cancelled" : "delivered"
                void cleanupBotReply(event.taskId, event.runId, outcome).catch(() => {
                  console.error(`Could not remove local bot reply for settled task ${event.taskId}`)
                })
                if (state.exitAfterUpgrade === "ready") drain(configuration, state)
                return
              }
              if (event._tag === "OperationAssigned") {
                scheduleOperation(configuration, state, event.operation)
                return
              }
              if (event._tag === "OperationSettled") {
                state.operationTerminal.delete(event.operationId)
                remember(state.completedOperations, state.operationTerminal, event.operationId, 100)
                const index = state.operationQueue.findIndex(
                  (operation) => operation.id === event.operationId,
                )
                if (index !== -1) state.operationQueue.splice(index, 1)
                if (state.exitAfterUpgrade === event.operationId) state.exitAfterUpgrade = "ready"
                if (state.exitAfterUpgrade === "ready") drain(configuration, state)
                return
              }
              if (event._tag === "Error") {
                // The relay may have failed to save the latest roster. Retry on the next heartbeat.
                resendRoster = true
                console.error(`Relay error: ${event.message}`)
              }
            })
            .catch((cause: unknown) => {
              console.error(
                `Invalid relay event: ${cause instanceof Error ? cause.message : String(cause)}`,
              )
            })
            .finally(() => {
              queuedMessages = Math.max(0, queuedMessages - 1)
            })
        })
        socket.once("close", (code, reason) => {
          // The relay rejects credentials by closing the socket; say why the worker stays offline.
          if (code >= 4000) {
            const message = `Relay connection closed: ${reason.toString()} (${code})`
            reportConnectionProblem(state, message, message)
          }
          close()
        })
        socket.once("error", (cause: NodeJS.ErrnoException) => {
          // A host with several addresses, such as localhost, fails without a message.
          if (!signal.aborted) reportUnreachable(state, cause.message || String(cause.code))
          socket.close()
        })
      }),
    catch: (cause) =>
      new DeviceConnectionError({
        message: cause instanceof Error ? cause.message : String(cause),
      }),
  })

export const runDaemon = (
  configuration: DeviceConfiguration,
): Effect.Effect<void, DeviceConnectionError> => {
  const state: State = {
    socket: undefined,
    reportStatusChange: undefined,
    stopping: false,
    supportsAttachments: false,
    supportsClarification: false,
    connected: false,
    connectionProblems: new Set(),
    processing: Promise.resolve(),
    terminal: new Map(),
    queue: [],
    legacySessions: new Map(),
    tasks: new Map(),
    completed: new Set(),
    operation: undefined,
    exitAfterUpgrade: undefined,
    operationQueue: [],
    operationTerminal: new Map(),
    completedOperations: new Set(),
    roster: undefined,
    gatewayProblem: undefined,
  }
  let delayMs = minReconnectDelayMs
  let attemptedAt = Date.now()
  // A brief relay restart should not hold up work, but a relay that keeps refusing must not be hammered.
  const reconnectDelay = (): number => {
    const stable = Date.now() - attemptedAt > stableConnectionMs
    const delay = stable ? minReconnectDelayMs : delayMs
    delayMs = Math.min(delay * 2, maxReconnectDelayMs)
    attemptedAt = Date.now() + delay
    return delay
  }
  const connections = Effect.gen(function* () {
    while (!state.stopping) {
      yield* connect(configuration, state)
      if (!state.stopping) yield* Effect.sleep(reconnectDelay())
    }
  })
  const cleanup = Effect.promise(cleanupExpiredBotReplies).pipe(
    Effect.repeat(Schedule.spaced("1 hour")),
  )
  return Effect.raceFirst(connections, cleanup).pipe(
    Effect.asVoid,
    Effect.ensuring(
      Effect.promise(async () => {
        state.stopping = true
        state.socket?.close()
        const running = [...state.tasks.values()]
        for (const { controller } of running) {
          controller.abort()
        }
        await Promise.allSettled(running.map(({ done }) => done))
      }),
    ),
  )
}
