import { Provider, type Provider as ProviderName } from "@cohall/protocol"
import { Effect, Schema } from "effect"
import { execa } from "execa"
import { accessSync, constants, statSync } from "node:fs"
import { chmod, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { homedir, platform, tmpdir } from "node:os"
import { delimiter, extname, isAbsolute, join, resolve } from "node:path"
import { execFile } from "node:child_process"
import type { Readable } from "node:stream"

export class ProviderUnavailableError extends Schema.TaggedErrorClass<ProviderUnavailableError>()(
  "CohallProvider.Unavailable",
  { provider: Provider, message: Schema.String },
) {}

export class ProviderRunError extends Schema.TaggedErrorClass<ProviderRunError>()(
  "CohallProvider.RunError",
  {
    provider: Provider,
    message: Schema.String,
    exitCode: Schema.optionalKey(Schema.Number),
  },
) {}

export type ProviderError = ProviderUnavailableError | ProviderRunError
export type CliProvider = Exclude<ProviderName, "grok-bot">

export interface RunOptions {
  readonly provider: CliProvider
  readonly threadId: string
  readonly taskId?: string
  readonly runId?: string
  readonly prompt: string
  readonly cwd: string
  /** Task file directory outside cwd that the provider must be able to read and write. */
  readonly filesDirectory?: string
  readonly beforeSpawn?: () => Promise<void>
  readonly sessionId?: string
  readonly model?: string
  readonly sandbox?: "read-only" | "workspace-write" | "danger-full-access"
}

export interface RunResult {
  readonly result: string
  readonly sessionId?: string
}

type JsonRecord = Readonly<Record<string, unknown>>
const maxResultBytes = 131_072
const maxJsonBytes = 1024 * 1024
// Claude Code prints one JSON document that repeats the full input of every denied tool call.
const maxClaudeDocumentBytes = 32 * 1024 * 1024

const executables = {
  codex: "codex",
  "claude-code": "claude",
  opencode: "opencode",
} as const satisfies Record<CliProvider, string>

const providerEnvironment = (): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(([name]) => {
      const key = platform() === "win32" ? name.toUpperCase() : name
      // OpenCode works in $PWD over its real working directory, so the worker's own would send
      // it outside the task workspace.
      if (key === "PWD") return false
      return !key.startsWith("COHALL_") || key === "COHALL_CONFIG"
    }),
  ),
  ...(process.env.COHALL_CONFIG === undefined
    ? {}
    : { COHALL_CONFIG: resolve(process.env.COHALL_CONFIG) }),
  PATH: executableDirectories().join(delimiter),
})

const record = (value: unknown): JsonRecord | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : undefined
const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined)

const executableCandidates = (command: string): ReadonlyArray<string> => {
  if (platform() !== "win32" || extname(command).length > 0) {
    return [command]
  }
  return (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD")
    .split(";")
    .filter((extension) => extension.length > 0)
    .map((extension) => `${command}${extension.toLowerCase()}`)
}

const executableDirectories = (): ReadonlyArray<string> => {
  const home = homedir()
  const configured = (process.env.PATH ?? "").split(delimiter).filter(Boolean)
  const common =
    platform() === "win32"
      ? [
          process.env.APPDATA === undefined ? undefined : join(process.env.APPDATA, "npm"),
          process.env.LOCALAPPDATA === undefined
            ? undefined
            : join(process.env.LOCALAPPDATA, "pnpm"),
          join(home, ".bun", "bin"),
        ]
      : [
          join(home, ".local", "bin"),
          join(home, ".npm-global", "bin"),
          join(home, ".bun", "bin"),
          join(home, ".local", "share", "pnpm"),
          "/opt/homebrew/bin",
          "/usr/local/bin",
        ]
  return [
    ...new Set(
      [...configured, ...common.filter((path) => path !== undefined)].map((path) => resolve(path)),
    ),
  ]
}

export const findExecutable = (command: string): string | undefined => {
  const paths =
    isAbsolute(command) || command.includes("/") || command.includes("\\")
      ? [""]
      : executableDirectories()
  for (const directory of paths) {
    for (const candidate of executableCandidates(command)) {
      const path = resolve(directory.length === 0 ? candidate : join(directory, candidate))
      try {
        if (!statSync(path).isFile()) continue
        accessSync(path, platform() === "win32" ? constants.F_OK : constants.X_OK)
        return path
      } catch {
        continue
      }
    }
  }
  return undefined
}

export const available = (provider: ProviderName): boolean =>
  provider !== "grok-bot" && findExecutable(executables[provider]) !== undefined
export const availableProviders = (): ReadonlyArray<CliProvider> =>
  Provider.literals
    .filter((provider): provider is CliProvider => provider !== "grok-bot")
    .filter(available)

const boundedText = (stream: Readable, limit: number, onOverflow: () => void): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Array<Buffer> = []
    let size = 0
    const cleanup = (): void => {
      stream.off("data", onData)
      stream.off("end", onEnd)
      stream.off("error", onError)
    }
    const onData = (chunk: Buffer | string): void => {
      const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk
      size += bytes.byteLength
      if (size <= limit) {
        chunks.push(bytes)
        return
      }
      cleanup()
      onOverflow()
      reject(new Error(`Provider output exceeded ${Math.floor(limit / 1024)} KiB`))
    }
    const onEnd = (): void => {
      cleanup()
      resolve(Buffer.concat(chunks, size).toString("utf8"))
    }
    const onError = (cause: Error): void => {
      cleanup()
      reject(cause)
    }
    stream.on("data", onData)
    stream.once("end", onEnd)
    stream.once("error", onError)
  })

interface CapturedText {
  readonly text: string
  readonly truncated: boolean
}

const captureText = (stream: Readable, limit: number): Promise<CapturedText> =>
  new Promise((resolve, reject) => {
    const chunks: Array<Buffer> = []
    let captured = 0
    let truncated = false
    const onData = (chunk: Buffer | string): void => {
      const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk
      const remaining = limit - captured
      if (remaining > 0) {
        const selected = bytes.byteLength <= remaining ? bytes : bytes.subarray(0, remaining)
        chunks.push(selected)
        captured += selected.byteLength
      }
      truncated ||= bytes.byteLength > remaining
    }
    const onEnd = (): void =>
      resolve({ text: Buffer.concat(chunks, captured).toString("utf8"), truncated })
    stream.on("data", onData)
    stream.once("end", onEnd)
    stream.once("error", reject)
  })

const failureMessage = (
  command: string,
  stderr: CapturedText,
  exitCode: number | undefined,
): string => {
  const fallback =
    exitCode === undefined ? `${command} failed` : `${command} exited with status ${exitCode}`
  const suffix = stderr.truncated ? "\n[stderr truncated after 64 KiB]" : ""
  const available = 16_384 - suffix.length
  return `${(stderr.text.trim() || fallback).slice(0, available)}${suffix}`
}

const codexCommand = (options: RunOptions): ReadonlyArray<string> => {
  const common = [
    "--json",
    "--skip-git-repo-check",
    "-c",
    'approval_policy="never"',
    ...(options.model === undefined ? [] : ["--model", options.model]),
    ...(options.sandbox === undefined
      ? []
      : ["-c", `sandbox_mode=${JSON.stringify(options.sandbox)}`]),
  ]
  return options.sessionId === undefined
    ? ["codex", "exec", ...common, "-"]
    : ["codex", "exec", "resume", ...common, options.sessionId, "-"]
}

const claudeCommand = (options: RunOptions): ReadonlyArray<string> => [
  "claude",
  "-p",
  "--output-format",
  "json",
  // A user's or workspace's verbose setting turns the result object into a transcript array.
  "--settings",
  JSON.stringify({ verbose: false }),
  ...(options.filesDirectory === undefined ? [] : ["--add-dir", options.filesDirectory]),
  ...(options.model === undefined ? [] : ["--model", options.model]),
  ...(options.sessionId === undefined ? [] : ["--resume", options.sessionId]),
]

const opencodeCommand = (options: RunOptions, promptPath: string): ReadonlyArray<string> => [
  "opencode",
  "run",
  "--format",
  "json",
  ...(options.model === undefined ? [] : ["--model", options.model]),
  ...(options.sessionId === undefined ? [] : ["--session", options.sessionId]),
  "Complete the task described in the attached Cohall prompt file.",
  `--file=${promptPath}`,
]

interface PreparedCommand {
  readonly command: ReadonlyArray<string>
  readonly input?: string
  readonly env?: NodeJS.ProcessEnv
  readonly cleanup: () => Promise<void>
}

const prepareCommand = async (options: RunOptions): Promise<PreparedCommand> => {
  switch (options.provider) {
    case "codex":
      return {
        command: codexCommand(options),
        input: options.prompt,
        cleanup: () => Promise.resolve(),
      }
    case "claude-code":
      return {
        command: claudeCommand(options),
        input: options.prompt,
        cleanup: () => Promise.resolve(),
      }
    case "opencode": {
      const directory = await mkdtemp(join(tmpdir(), "cohall-opencode-"))
      const promptPath = join(directory, "prompt.md")
      try {
        if (platform() !== "win32") {
          await chmod(directory, 0o700)
        }
        await writeFile(promptPath, options.prompt, { mode: 0o600 })
        return {
          command: opencodeCommand(options, promptPath),
          // Without approval, OpenCode rejects paths outside the workspace in non-interactive runs.
          ...(options.filesDirectory === undefined || process.env.OPENCODE_PERMISSION !== undefined
            ? {}
            : {
                env: {
                  OPENCODE_PERMISSION: JSON.stringify({
                    external_directory: { [join(options.filesDirectory, "*")]: "allow" },
                  }),
                },
              }),
          cleanup: () => rm(directory, { recursive: true, force: true }),
        }
      } catch (cause) {
        await rm(directory, { recursive: true, force: true }).catch(() => undefined)
        throw cause
      }
    }
  }
}

const forEachJsonEvent = async (
  stdout: Readable,
  onEvent: (event: JsonRecord) => void,
  onOversized: () => void,
): Promise<void> => {
  let chunks: Array<Buffer> = []
  let size = 0
  let oversized = false
  const append = (chunk: Buffer): void => {
    if (oversized) {
      return
    }
    if (size + chunk.byteLength > maxJsonBytes) {
      chunks = []
      size = 0
      oversized = true
      return
    }
    if (chunk.byteLength > 0) {
      chunks.push(chunk)
      size += chunk.byteLength
    }
  }
  const emit = (): void => {
    if (oversized) {
      oversized = false
      onOversized()
      return
    }
    const line = Buffer.concat(chunks, size).toString("utf8")
    chunks = []
    size = 0
    if (line.trim().length === 0) {
      return
    }
    const event = record(JSON.parse(line) as unknown)
    if (event !== undefined) {
      onEvent(event)
    }
  }

  for await (const chunk of stdout) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    let start = 0
    for (let newline = bytes.indexOf(0x0a, start); newline !== -1; ) {
      append(bytes.subarray(start, newline))
      emit()
      start = newline + 1
      newline = bytes.indexOf(0x0a, start)
    }
    append(bytes.subarray(start))
  }
  if (size > 0 || oversized) {
    emit()
  }
}

const parseCodex = async (stdout: Readable, existingSession?: string): Promise<RunResult> => {
  let result = ""
  let sessionId = existingSession
  let discardedEvent = false
  await forEachJsonEvent(
    stdout,
    (event) => {
      if (text(event.type) === "turn.failed") {
        throw new ProviderRunError({
          provider: "codex",
          message: (text(record(event.error)?.message) || "Codex turn failed").slice(0, 16_384),
        })
      }
      if (text(event.type) === "thread.started") {
        sessionId = text(event.thread_id) ?? sessionId
      }
      if (text(event.type) !== "item.completed") {
        return
      }
      const item = record(event.item)
      if (text(item?.type) === "agent_message") {
        const content = text(item?.text) ?? text(item?.content)
        if (content !== undefined && content.length > 0) {
          result = content
          discardedEvent = false
        }
      }
    },
    () => {
      discardedEvent = true
    },
  )
  if (discardedEvent) {
    throw new Error("Provider JSON event exceeded 1 MiB without a later text response")
  }
  return {
    result: result || "Codex completed the task without a text response.",
    ...(sessionId === undefined ? {} : { sessionId }),
  }
}

const parseClaude = (stdout: string, existingSession?: string): RunResult => {
  const value = record(JSON.parse(stdout) as unknown)
  if (value?.is_error === true) {
    throw new ProviderRunError({
      provider: "claude-code",
      message: (claudeResultError(value) ?? "Claude Code reported an error").slice(0, 16_384),
    })
  }
  const result = text(value?.result) ?? text(value?.content)
  if (result === undefined) {
    throw new Error("Claude Code returned JSON without a result")
  }
  const sessionId = text(value?.session_id) ?? text(value?.sessionId) ?? existingSession
  return { result, ...(sessionId === undefined ? {} : { sessionId }) }
}

const claudeResultError = (value: JsonRecord | undefined): string | undefined => {
  const result = text(value?.result) ?? text(value?.content)
  if (result?.trim()) return result
  const errors = value?.errors
  const detail = Array.isArray(errors)
    ? errors
        .map(text)
        .filter((error) => error !== undefined)
        .join("\n")
    : text(errors)
  return detail?.trim() ? detail : undefined
}

const claudeFailureMessage = (stdout: string): string | undefined => {
  try {
    return claudeResultError(record(JSON.parse(stdout) as unknown))
  } catch {
    return undefined
  }
}

const textFromPart = (value: unknown): string | undefined => {
  const part = record(value)
  if (part === undefined) {
    return undefined
  }
  return text(part.text) ?? text(part.content) ?? text(record(part.part)?.text)
}

const openCodeError = (event: JsonRecord): string | undefined => {
  if (text(event.type) !== "error") {
    return undefined
  }
  const error = record(event.error)
  const name = text(error?.name)
  const message =
    text(record(error?.data)?.message) ??
    text(error?.message) ??
    text(event.message) ??
    text(event.error)
  if (name !== undefined && message !== undefined) {
    return `OpenCode ${name}: ${message}`
  }
  return message === undefined ? "OpenCode reported an error" : `OpenCode: ${message}`
}

const parseOpenCode = async (stdout: Readable, existingSession?: string): Promise<RunResult> => {
  let result = ""
  let sessionId = existingSession
  let discardedEvent = false
  let messageId: string | undefined
  const parts = new Map<string, string>()
  let partBytes = 0
  let oversizedMessage = false
  const selectMessage = (id: string | undefined): void => {
    messageId = id
    parts.clear()
    partBytes = 0
    oversizedMessage = false
    result = ""
  }
  await forEachJsonEvent(
    stdout,
    (event) => {
      const failure = openCodeError(event)
      if (failure !== undefined) {
        throw new ProviderRunError({ provider: "opencode", message: failure })
      }
      sessionId =
        text(event.sessionID) ??
        text(event.sessionId) ??
        text(event.session_id) ??
        text(record(event.info)?.sessionID) ??
        sessionId
      const part = record(event.part)
      const nextMessageId = text(part?.messageID)
      // After a discarded event, only a visible new-message boundary proves its parts are complete.
      if (
        text(event.type) === "step_start" &&
        nextMessageId !== undefined &&
        nextMessageId !== messageId
      ) {
        selectMessage(nextMessageId)
        discardedEvent = false
        return
      }
      if (text(event.type) !== "text") return
      const content = textFromPart(part) ?? textFromPart(event) ?? text(event.result)
      if (content === undefined) return
      const partId = text(part?.id)
      if (nextMessageId !== undefined && partId !== undefined) {
        if (nextMessageId !== messageId) selectMessage(nextMessageId)
        if (oversizedMessage) return
        const previous = parts.get(partId)
        if (content.length === 0 && previous === undefined) return
        partBytes +=
          byteLength(content) -
          byteLength(previous ?? "") +
          (previous === undefined ? byteLength(partId) : 0)
        if (partBytes > maxJsonBytes) {
          oversizedMessage = true
          parts.clear()
          return
        }
        parts.set(partId, content)
        return
      }
      if (content.length === 0) return
      selectMessage(undefined)
      result = content
      discardedEvent = false
    },
    () => {
      discardedEvent = true
    },
  )
  if (discardedEvent) {
    throw new Error("Provider JSON event exceeded 1 MiB without a later text response")
  }
  if (oversizedMessage) throw new Error("OpenCode message exceeded 1 MiB")
  if (parts.size > 0)
    result = [...parts.values()].filter((content) => content.length > 0).join("\n")
  if (result.length === 0) {
    throw new Error(
      "OpenCode produced no result; verify its authentication and use a supported project workspace",
    )
  }
  return { result, ...(sessionId === undefined ? {} : { sessionId }) }
}

const readOutput = async (
  options: RunOptions,
  stdout: Readable,
  onFailure: () => void,
): Promise<RunResult | string> => {
  try {
    switch (options.provider) {
      case "codex":
        return await parseCodex(stdout, options.sessionId)
      case "claude-code":
        return await boundedText(stdout, maxClaudeDocumentBytes, onFailure)
      case "opencode":
        return await parseOpenCode(stdout, options.sessionId)
    }
  } catch (cause) {
    onFailure()
    throw cause
  }
}

const byteLength = (value: string): number => new TextEncoder().encode(value).byteLength

const processExists = (pid: number): boolean => {
  try {
    process.kill(-pid, 0)
    return true
  } catch (cause) {
    if (typeof cause === "object" && cause !== null && "code" in cause && cause.code === "ESRCH") {
      return false
    }
    throw cause
  }
}

const waitForProcessGroups = async (
  groups: ReadonlyArray<number>,
  timeoutMs: number,
): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs
  while (groups.some(processExists)) {
    if (Date.now() >= deadline) {
      return false
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return true
}

// Provider tools such as OpenCode's shell start commands in their own sessions, outside the
// provider's process group. Find their groups while they are still descendants of the provider.
const processGroups = (pid: number): Promise<ReadonlyArray<number>> =>
  new Promise((resolve) => {
    execFile("/bin/ps", ["-A", "-o", "pid=,ppid=,pgid="], (error, stdout) => {
      const children = new Map<number, Array<{ readonly pid: number; readonly pgid: number }>>()
      for (const line of error === null ? stdout.split("\n") : []) {
        const [child, parent, pgid] = line.trim().split(/\s+/).map(Number)
        if (child === undefined || parent === undefined || pgid === undefined) continue
        children.set(parent, [...(children.get(parent) ?? []), { pid: child, pgid }])
      }
      const groups = new Set([pid])
      const pending = [pid]
      for (let parent = pending.pop(); parent !== undefined; parent = pending.pop()) {
        for (const child of children.get(parent) ?? []) {
          if (child.pgid > 1) groups.add(child.pgid)
          pending.push(child.pid)
        }
      }
      resolve([...groups])
    })
  })

const signalGroups = (groups: ReadonlyArray<number>, signal: NodeJS.Signals): void => {
  for (const group of groups) {
    try {
      process.kill(-group, signal)
    } catch (cause) {
      if (
        typeof cause === "object" &&
        cause !== null &&
        "code" in cause &&
        cause.code === "ESRCH"
      ) {
        continue
      }
      throw cause
    }
  }
}

const terminateWindowsTree = (pid: number): Promise<void> =>
  new Promise((resolve) => {
    const systemRoot = process.env.SystemRoot ?? "C:\\Windows"
    execFile(
      join(systemRoot, "System32", "taskkill.exe"),
      ["/PID", String(pid), "/T", "/F"],
      { windowsHide: true },
      () => resolve(),
    )
  })

const terminateProcessTree = async (pid: number): Promise<void> => {
  if (platform() === "win32") {
    await terminateWindowsTree(pid)
    return
  }
  const groups = await processGroups(pid)
  signalGroups(groups, "SIGTERM")
  if (await waitForProcessGroups(groups, 5_000)) {
    return
  }
  signalGroups(groups, "SIGKILL")
  await waitForProcessGroups(groups, 1_000)
}

const settlePromise = <A>(promise: Promise<A>) =>
  promise.then(
    (value) => ({ _tag: "Success", value }) as const,
    (error: unknown) => ({ _tag: "Failure", error }) as const,
  )

const runOnce = (options: RunOptions): Effect.Effect<RunResult, ProviderError> =>
  Effect.callback((resume, signal) => {
    const running = (async () => {
      const executable = findExecutable(executables[options.provider])
      if (executable === undefined) {
        throw new ProviderUnavailableError({
          provider: options.provider,
          message: `${executables[options.provider]} is not available on this device`,
        })
      }
      const prepared = await prepareCommand(options)
      try {
        await options.beforeSpawn?.()
        signal.throwIfAborted()
        const [, ...arguments_] = prepared.command
        const child = execa(executable, arguments_, {
          cwd: options.cwd,
          env: {
            ...providerEnvironment(),
            ...prepared.env,
            COHALL_PROVIDER: options.provider,
            COHALL_THREAD_ID: options.threadId,
            ...(options.taskId === undefined ? {} : { COHALL_TASK_ID: options.taskId }),
            ...(options.runId === undefined ? {} : { COHALL_TASK_RUN_ID: options.runId }),
          },
          extendEnv: false,
          detached: platform() !== "win32",
          stdin: "pipe",
          stdout: "pipe",
          stderr: "pipe",
          buffer: false,
          reject: false,
          cleanup: false,
        })
        let finished = false
        const exited = child.then(({ exitCode, failed, originalMessage, shortMessage }) => {
          finished = true
          if (failed && exitCode === undefined) {
            throw new Error(originalMessage ?? shortMessage ?? "Provider failed to start")
          }
          return exitCode ?? 1
        })
        let termination: Promise<void> | undefined
        const terminate = (): void => {
          if (child.pid === undefined || termination !== undefined) {
            return
          }
          termination = terminateProcessTree(child.pid).catch(() => undefined)
        }
        signal.addEventListener("abort", terminate, { once: true })
        if (signal.aborted) {
          terminate()
        }
        try {
          const written = new Promise<void>((resolve, reject) => {
            child.stdin.once("error", reject)
            child.stdin.end(prepared.input, (cause?: Error | null) =>
              cause === undefined || cause === null ? resolve() : reject(cause),
            )
          })
          const [output, stderr, exit, input] = await Promise.all([
            settlePromise(readOutput(options, child.stdout, terminate)),
            captureText(child.stderr, 64 * 1024),
            settlePromise(exited),
            settlePromise(
              written.catch((cause: unknown) => {
                terminate()
                throw cause
              }),
            ),
          ])
          if (output._tag === "Failure" && output.error instanceof ProviderRunError)
            throw output.error
          if (
            exit._tag === "Failure" &&
            (child.pid === undefined || (output._tag === "Success" && input._tag === "Success"))
          ) {
            throw exit.error
          }
          const exitCode = exit._tag === "Success" ? exit.value : undefined
          if (exitCode !== 0 || input._tag === "Failure") {
            // Claude Code's JSON explains the failure; its stderr holds an internal error code.
            const claudeMessage =
              output._tag === "Success" && typeof output.value === "string"
                ? claudeFailureMessage(output.value)
                : undefined
            let diagnostic: CapturedText =
              claudeMessage === undefined ? stderr : { text: claudeMessage, truncated: false }
            if (diagnostic.text.trim().length === 0) {
              let message =
                output._tag === "Failure"
                  ? output.error instanceof Error
                    ? output.error.message
                    : String(output.error)
                  : undefined
              if (message === undefined && input._tag === "Failure") {
                message = input.error instanceof Error ? input.error.message : String(input.error)
              }
              if (message !== undefined) diagnostic = { text: message, truncated: false }
            }
            throw new ProviderRunError({
              provider: options.provider,
              message: failureMessage(executables[options.provider], diagnostic, exitCode),
              ...(exitCode === undefined ? {} : { exitCode }),
            })
          }
          if (output._tag === "Failure") throw output.error
          const result =
            typeof output.value === "string"
              ? parseClaude(output.value, options.sessionId)
              : output.value
          if (byteLength(result.result) > maxResultBytes) {
            throw new ProviderRunError({
              provider: options.provider,
              message: "Provider result exceeded 128 KiB",
            })
          }
          if (result.sessionId !== undefined && byteLength(result.sessionId) > 4_096) {
            throw new ProviderRunError({
              provider: options.provider,
              message: "Provider session ID exceeded 4 KiB",
            })
          }
          return result
        } finally {
          signal.removeEventListener("abort", terminate)
          if (!finished) {
            terminate()
            await exited.catch(() => undefined)
          }
          await termination
        }
      } finally {
        await prepared.cleanup()
      }
    })()
    void running.then(
      (result) => resume(Effect.succeed(result)),
      (cause: unknown) =>
        resume(
          Effect.fail(
            cause instanceof ProviderUnavailableError || cause instanceof ProviderRunError
              ? cause
              : new ProviderRunError({
                  provider: options.provider,
                  message: (cause instanceof Error ? cause.message : String(cause)).slice(
                    0,
                    16_384,
                  ),
                }),
          ),
        ),
    )
    // Keep the device's task slot occupied until interruption has finished cleanup.
    return Effect.promise(() =>
      running.then(
        () => undefined,
        () => undefined,
      ),
    )
  })

// What each CLI prints, before doing any work, when asked to resume a session it no longer has.
// OpenCode's message names no session, so it must be the whole error rather than part of one.
const missingSession = {
  codex: (message: string, sessionId: string) =>
    message.includes(`no rollout found for thread id ${sessionId}`),
  "claude-code": (message: string, sessionId: string) =>
    message.includes(`No conversation found with session ID: ${sessionId}`),
  opencode: (message: string) => message.trimEnd().endsWith("Session not found"),
} satisfies Record<CliProvider, (message: string, sessionId: string) => boolean>

// OpenCode resumes a session in the directory that created it, not the task's workspace: it
// never exits when the two differ and fails when that directory is gone. Its list holds the
// workspace project's 100 most recently updated sessions, so an older one also starts over.
const openCodeSessionIn = (cwd: string, sessionId: string): Effect.Effect<boolean, ProviderError> =>
  Effect.tryPromise({
    try: async (signal) => {
      const executable = findExecutable(executables.opencode)
      // Let the turn itself report a missing CLI.
      if (executable === undefined) return true
      const [directory, { stdout }] = await Promise.all([
        realpath(cwd),
        execa(executable, ["session", "list", "--format", "json"], {
          cwd,
          env: providerEnvironment(),
          extendEnv: false,
          stdin: "ignore",
          cancelSignal: signal,
        }),
      ])
      // OpenCode prints nothing when the project has no sessions.
      const sessions: unknown = JSON.parse(stdout || "[]")
      return (
        Array.isArray(sessions) &&
        sessions.some(
          (session) =>
            record(session)?.id === sessionId && record(session)?.directory === directory,
        )
      )
    },
    catch: (cause) =>
      new ProviderRunError({
        provider: "opencode",
        message: (cause instanceof Error ? cause.message : String(cause)).slice(0, 16_384),
      }),
  })

/**
 * Runs one provider turn, resuming `sessionId` when given. Providers prune old sessions, a worker
 * can move to another machine or account, and an OpenCode session belongs to one directory, so a
 * turn that cannot resume its session starts a new one and says so in its result rather than
 * failing every later turn of the thread.
 */
export const run = (options: RunOptions): Effect.Effect<RunResult, ProviderError> => {
  const { sessionId, ...fresh } = options
  if (sessionId === undefined) return runOnce(options)
  const startOver = runOnce({
    ...fresh,
    prompt: `Earlier turns of this thread are no longer available on this device. If this task depends on them, say so or request input instead of guessing.\n\n${options.prompt}`,
  }).pipe(
    Effect.map((turn) => {
      const notice = `\n\n[Started a new ${executables[options.provider]} session: this thread's previous session is not available for this workspace on this device, so this turn did not see earlier turns.]`
      const budget = maxResultBytes - byteLength(notice)
      const bytes = Buffer.from(turn.result)
      // Streaming decode holds back an incomplete UTF-8 character at the cutoff.
      const prefix =
        bytes.length <= budget
          ? turn.result
          : new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes.subarray(0, budget), {
              stream: true,
            })
      return { ...turn, result: prefix + notice }
    }),
  )
  const resumable =
    options.provider === "opencode"
      ? openCodeSessionIn(options.cwd, sessionId)
      : Effect.succeed(true)
  return resumable.pipe(
    Effect.flatMap((resume) =>
      resume
        ? runOnce(options).pipe(
            Effect.catchIf(
              (error) =>
                error._tag === "CohallProvider.RunError" &&
                // A structured turn failure can quote the same text after work has started.
                error.exitCode !== undefined &&
                missingSession[options.provider](error.message, sessionId),
              () => startOver,
            ),
          )
        : startOver,
    ),
  )
}
