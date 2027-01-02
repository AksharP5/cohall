import { Provider, shortenWorkerError, type Provider as ProviderName } from "@cohall/protocol"
import { Effect, Schema } from "effect"
import { execa } from "execa"
import { accessSync, constants, statSync } from "node:fs"
import { readdir, readFile, realpath } from "node:fs/promises"
import { homedir, platform } from "node:os"
import { delimiter, dirname, extname, isAbsolute, join, resolve } from "node:path"
import { execFile, type ChildProcess } from "node:child_process"
import { finished } from "node:stream/promises"
import {
  captureTail,
  claudeResult,
  decodeProviderText,
  failureMessage,
  maxResultBytes,
  maxStderrBytes,
  MissingProviderResult,
  missingSession,
  openCodeDiagnostics,
  parseProviderJson,
  ProviderRunError,
  readOutput,
  record,
  type CapturedText,
  type RunResult,
} from "./output.ts"
export { ProviderRunError, type RunResult } from "./output.ts"

export class ProviderUnavailableError extends Schema.TaggedError<ProviderUnavailableError>()(
  "CohallProvider.Unavailable",
  { provider: Provider, message: Schema.String },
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
  /** What the prompt tells the agent to run when its shell cannot find cohall. */
  readonly cohallCommand?: string
  /** Revalidate the workspace before each provider subprocess starts. */
  readonly beforeSpawn?: () => Promise<void>
  readonly sessionId?: string
  readonly model?: string
  readonly sandbox?: "read-only" | "workspace-write" | "danger-full-access"
}

const executables = {
  codex: "codex",
  "claude-code": "claude",
  opencode: "opencode",
} as const satisfies Record<CliProvider, string>

const providerEnvironment = (): NodeJS.ProcessEnv => ({
  // macOS services start without a language, and tools such as Ruby then reject non-English text.
  ...(platform() === "darwin" && { LANG: "en_US.UTF-8" }),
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
          join(home, ".opencode", "bin"),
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
  const candidates = executableCandidates(command)
  for (const directory of paths) {
    for (const candidate of candidates) {
      const path = resolve(directory, candidate)
      try {
        if (!statSync(path, { throwIfNoEntry: false })?.isFile()) continue
        accessSync(path, platform() === "win32" ? constants.F_OK : constants.X_OK)
        return path
      } catch {
        continue
      }
    }
  }
  return undefined
}

export const providerDirectories = (): ReadonlyArray<string> =>
  Object.values(executables)
    .map(findExecutable)
    .filter((path) => path !== undefined)
    .map((path) => dirname(path))

export const availableProviders = (): ReadonlyArray<CliProvider> =>
  Provider.literals.filter(
    (provider): provider is CliProvider =>
      provider !== "grok-bot" && findExecutable(executables[provider]) !== undefined,
  )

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
    ? ["exec", ...common, "-"]
    : ["exec", "resume", ...common, options.sessionId, "-"]
}

// In a Claude Code rule, /tmp/files is //tmp/files and C:\files is //c/files.
const claudeWriteRule = (directory: string): string => {
  const path = directory
    .replace(/^[A-Z]:/i, (drive) => `/${drive.charAt(0).toLowerCase()}`)
    .replaceAll("\\", "/")
  return `Edit(/${path}/**)`
}

// Claude Code compares a rule with the command as typed, and an agent may drop needless quotes.
const claudeTaskUpdates = (cohallCommand: string | undefined): ReadonlyArray<string> => [
  ...[
    "cohall",
    ...(cohallCommand === undefined ? [] : [cohallCommand, cohallCommand.replaceAll("'", "")]),
  ].flatMap((cohall) => [`Bash(${cohall} progress *)`, `Bash(${cohall} request-input *)`]),
  "mcp__cohall__task_progress",
  "mcp__cohall__task_request_input",
]

const claudeCommand = (options: RunOptions): ReadonlyArray<string> => [
  "-p",
  "--output-format",
  "json",
  "--settings",
  JSON.stringify({
    // A user's or workspace's verbose setting turns the result object into a transcript array.
    verbose: false,
    // Nobody is there to approve what Cohall asks of every task. The user's deny rules still win.
    permissions: {
      allow: [
        ...claudeTaskUpdates(options.cohallCommand),
        ...(options.filesDirectory === undefined ? [] : [claudeWriteRule(options.filesDirectory)]),
      ],
    },
  }),
  ...(options.filesDirectory === undefined ? [] : ["--add-dir", options.filesDirectory]),
  ...(options.model === undefined ? [] : ["--model", options.model]),
  ...(options.sessionId === undefined ? [] : ["--resume", options.sessionId]),
]

const opencodeCommand = (options: RunOptions): ReadonlyArray<string> => [
  "run",
  "--format",
  "json",
  ...(options.model === undefined ? [] : ["--model", options.model]),
  ...(options.sessionId === undefined ? [] : ["--session", options.sessionId]),
]

const prepareCommand = (
  options: RunOptions,
): { readonly args: ReadonlyArray<string>; readonly env?: NodeJS.ProcessEnv } => {
  if (options.provider === "codex") return { args: codexCommand(options) }
  if (options.provider === "claude-code") return { args: claudeCommand(options) }
  return {
    args: opencodeCommand(options),
    env: {
      // OpenCode only logs why it is waiting to retry a model request.
      OPENCODE_PRINT_LOGS: "1",
      // OpenCode otherwise ends the turn when it refuses an action nobody is there to approve.
      ...(process.env.OPENCODE_CONFIG_CONTENT === undefined && {
        OPENCODE_CONFIG_CONTENT: JSON.stringify({ experimental: { continue_loop_on_deny: true } }),
      }),
      // OpenCode rejects paths outside the workspace in non-interactive runs without approval.
      ...(options.filesDirectory !== undefined &&
        process.env.OPENCODE_PERMISSION === undefined && {
          OPENCODE_PERMISSION: JSON.stringify({
            external_directory: { [join(options.filesDirectory, "*")]: "allow" },
          }),
        }),
    },
  }
}

// A group the worker cannot signal, such as a command `sudo` runs as root in its own session,
// cannot be stopped or waited for, and must not keep the other groups from being stopped.
const signalGroup = (pid: number, signal: NodeJS.Signals | 0): boolean => {
  try {
    return process.kill(-pid, signal)
  } catch (cause) {
    if (
      typeof cause === "object" &&
      cause !== null &&
      "code" in cause &&
      (cause.code === "ESRCH" || cause.code === "EPERM")
    ) {
      return false
    }
    throw cause
  }
}

const waitForProcessGroups = async (
  groups: ReadonlyArray<number>,
  timeoutMs: number,
): Promise<boolean> => {
  const deadline = AbortSignal.timeout(timeoutMs)
  while (groups.some((group) => signalGroup(group, 0))) {
    if (deadline.aborted) {
      return false
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return true
}

interface ProcessEntry {
  readonly pid: number
  readonly parent: number
  readonly group: number
}

// Slim containers and NixOS have no /bin/ps.
const linuxProcesses = async (): Promise<ReadonlyArray<ProcessEntry>> => {
  const pids = (await readdir("/proc")).filter((name) => /^\d+$/.test(name))
  const entries = await Promise.all(
    pids.map(async (pid) => {
      const stat = await readFile(`/proc/${pid}/stat`, "utf8").catch(() => "")
      // The command name comes first in parentheses and can itself contain spaces and parentheses.
      const [, parent, group] = stat.slice(stat.lastIndexOf(")") + 2).split(" ")
      return { pid: Number(pid), parent: Number(parent), group: Number(group) }
    }),
  )
  return entries.filter(({ parent }) => !Number.isNaN(parent))
}

const listedProcesses = (): Promise<ReadonlyArray<ProcessEntry>> =>
  new Promise((resolve) => {
    execFile("/bin/ps", ["-A", "-o", "pid=,ppid=,pgid="], (error, stdout) => {
      const lines = error === null ? stdout.split("\n") : []
      resolve(
        lines.flatMap((line) => {
          const [pid, parent, group] = line.trim().split(/\s+/).map(Number)
          return pid === undefined || parent === undefined || group === undefined
            ? []
            : [{ pid, parent, group }]
        }),
      )
    })
  })

// Provider tools such as OpenCode's shell start commands in their own sessions, outside the
// provider's process group. Find their groups while they are still descendants of the provider.
const processGroups = async (pid: number): Promise<ReadonlyArray<number>> => {
  const processes = await (platform() === "linux"
    ? linuxProcesses().catch(() => [])
    : listedProcesses())
  const children = Map.groupBy(processes, ({ parent }) => parent)
  const groups = new Set([pid])
  const pending = [pid]
  for (let parent = pending.pop(); parent !== undefined; parent = pending.pop()) {
    for (const child of children.get(parent) ?? []) {
      if (child.group > 1) groups.add(child.group)
      pending.push(child.pid)
    }
  }
  return [...groups]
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
  for (const group of groups) signalGroup(group, "SIGTERM")
  if (await waitForProcessGroups(groups, 5_000)) {
    return
  }
  for (const group of groups) signalGroup(group, "SIGKILL")
  await waitForProcessGroups(groups, 1_000)
}

const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause)

const settlePromise = <A>(promise: Promise<A>, onError?: (error: unknown) => void) =>
  promise.then(
    (value) => ({ _tag: "Success", value }) as const,
    (error: unknown) => {
      onError?.(error)
      return { _tag: "Failure", error } as const
    },
  )

const outputDrainMs = 2_000

const endPipe = (pipe: ChildProcess["stdout"]): void => {
  if (pipe === null || pipe.readableEnded || pipe.destroyed) return
  pipe.once("end", () => pipe.destroy())
  pipe.push(null)
}

const monitorProcess = (
  child: Pick<ChildProcess, "pid" | "stdin" | "stdout" | "stderr"> & {
    readonly nodeChildProcess: Pick<ChildProcess, "once">
  },
  signal: AbortSignal,
) => {
  let termination: Promise<void> | undefined
  let drainTimer: ReturnType<typeof setTimeout> | undefined
  // A helper the provider left behind can hold these pipes open long after the answer.
  child.nodeChildProcess.once("exit", () => {
    drainTimer = setTimeout(() => {
      endPipe(child.stdout)
      endPipe(child.stderr)
    }, outputDrainMs)
  })
  const terminate = (): void => {
    if (child.pid === undefined || termination !== undefined) {
      return
    }
    // After the launcher exits a detached helper can still hold its pipes, even
    // though the process tree no longer identifies it. Bound the drain as well.
    const cleanup = [terminateProcessTree(child.pid)]
    const deadline = AbortSignal.timeout(5_000)
    for (const pipe of [child.stdout, child.stderr]) {
      if (pipe) cleanup.push(finished(pipe, { signal: deadline, cleanup: true }))
    }
    termination = Promise.allSettled(cleanup).then(() => {
      child.stdin?.destroy()
      child.stdout?.destroy()
      child.stderr?.destroy()
    })
  }
  signal.addEventListener("abort", terminate, { once: true })
  if (signal.aborted) {
    terminate()
  }
  return {
    terminate,
    dispose: async () => {
      signal.removeEventListener("abort", terminate)
      clearTimeout(drainTimer)
      await termination
    },
  }
}

const maxSessionIdBytes = 4_096

const completeRun = <A>(
  provider: CliProvider,
  running: Promise<A>,
  resume: (effect: Effect.Effect<A, ProviderError>) => void,
) => {
  void running.then(
    (result) => resume(Effect.succeed(result)),
    (cause: unknown) =>
      resume(
        Effect.fail(
          cause instanceof ProviderUnavailableError || cause instanceof ProviderRunError
            ? cause
            : new ProviderRunError({
                provider,
                message: shortenWorkerError(messageOf(cause)),
              }),
        ),
      ),
  )
  // Keep the device's task slot occupied until interruption has finished cleanup.
  return Effect.promise(() => running.catch(() => undefined))
}

const runOnce = (
  options: RunOptions,
  onSession?: (sessionId: string) => void,
): Effect.Effect<RunResult, ProviderError> =>
  Effect.callback((resume, signal) => {
    const running = (async () => {
      const executable = findExecutable(executables[options.provider])
      if (executable === undefined) {
        throw new ProviderUnavailableError({
          provider: options.provider,
          message: `${executables[options.provider]} is not available on this device`,
        })
      }
      const { args, env } = prepareCommand(options)
      await options.beforeSpawn?.()
      signal.throwIfAborted()
      const child = execa(executable, args, {
        cwd: options.cwd,
        env: {
          ...providerEnvironment(),
          ...env,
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
      let stdinGrace: ReturnType<typeof setTimeout> | undefined
      const clearStdinGrace = () => {
        if (stdinGrace === undefined) return
        clearTimeout(stdinGrace)
        stdinGrace = undefined
      }
      const exited = child.then(
        ({ exitCode, failed, originalMessage, shortMessage, signal: exitSignal }) => {
          finished = true
          clearStdinGrace()
          if (failed && exitCode === undefined) {
            if (exitSignal)
              throw new Error(`${executables[options.provider]} terminated by ${exitSignal}`)
            throw new Error(originalMessage ?? shortMessage ?? "Provider failed to start")
          }
          return exitCode ?? 1
        },
      )
      const { terminate, dispose } = monitorProcess(child, signal)
      try {
        const written = new Promise<void>((resolve, reject) => {
          child.stdin.once("error", reject)
          child.stdin.once("close", resolve)
          child.stdin.end(options.prompt, (cause?: Error | null) =>
            cause === undefined || cause === null ? resolve() : reject(cause),
          )
        })
        const completion = Promise.all([
          settlePromise(exited),
          settlePromise(
            captureTail(
              options.provider === "opencode" ? openCodeDiagnostics(child.stderr) : child.stderr,
              maxStderrBytes,
            ),
            (error) => {
              if (error instanceof ProviderRunError) terminate()
            },
          ),
        ])
        const isClosedPipeError = (cause: unknown): boolean =>
          cause instanceof Error &&
          "code" in cause &&
          (cause.code === "EPIPE" ||
            cause.code === "ECONNRESET" ||
            cause.code === "ERR_STREAM_DESTROYED" ||
            cause.code === "EOF")
        const [output, input] = await Promise.all([
          settlePromise(
            readOutput(options.provider, child.stdout, options.sessionId, onSession),
            terminate,
          ),
          settlePromise(written, (cause) => {
            if (!isClosedPipeError(cause)) {
              terminate()
              return
            }
            // Give an exiting provider a brief grace period to flush stderr before terminating a hung child.
            if (!finished && stdinGrace === undefined) {
              stdinGrace = setTimeout(terminate, 500)
              stdinGrace.unref()
            }
          }),
        ])
        // A helper can inherit stderr. Once the prompt and answer are complete, only a
        // failed exit needs diagnostics. The launcher can exit before or after stdout ends.
        if (input._tag === "Success" && output._tag === "Success" && output.value !== undefined) {
          const onExit = (code: number | null) => {
            if (code === 0 && !signal.aborted) endPipe(child.stderr)
          }
          const launcher = child.nodeChildProcess
          if (launcher.exitCode === null) launcher.once("exit", onExit)
          else onExit(launcher.exitCode)
        }
        const [exit, stderrResult] = await completion
        if (stderrResult._tag === "Failure" && stderrResult.error instanceof ProviderRunError)
          throw stderrResult.error
        const stderr: CapturedText =
          stderrResult._tag === "Success" ? stderrResult.value : { text: "", truncated: false }
        if (output._tag === "Failure" && output.error instanceof ProviderRunError)
          throw output.error
        if (
          exit._tag === "Failure" &&
          (child.pid === undefined ||
            (output._tag === "Success" && input._tag === "Success") ||
            (output._tag === "Failure" &&
              output.error instanceof MissingProviderResult &&
              !stderr.text.trim()))
        ) {
          throw exit.error
        }
        const exitCode = exit._tag === "Success" ? exit.value : undefined
        const value = output._tag === "Success" ? output.value : undefined
        const recovered =
          exitCode === 1 &&
          value !== undefined &&
          "recovered" in value &&
          (value.recovered === "finished" ||
            (value.recovered === "text" && stderr.text.trim() === ""))
        if ((exitCode !== 0 && !recovered) || input._tag === "Failure") {
          // Claude Code's JSON explains the failure; its stderr holds an internal error code.
          const claudeMessage =
            value !== undefined && "claude" in value ? value.claude.message : undefined
          let diagnostic: CapturedText = stderr
          const io = output._tag === "Failure" ? output : input
          if (!diagnostic.text.trim() && io._tag === "Failure") {
            diagnostic = { text: messageOf(io.error), truncated: false }
          }
          // A missing Codex session fails before any events. Later errors can quote the
          // same diagnostic after tools have already run.
          const sessionMissing =
            options.sessionId !== undefined &&
            exitCode !== undefined &&
            exitCode !== 0 &&
            (options.provider !== "codex" || !child.stdout.readableDidRead) &&
            (claudeMessage !== undefined || !diagnostic.truncated) &&
            missingSession(options.provider, claudeMessage ?? diagnostic.text, options.sessionId)
          throw new ProviderRunError({
            provider: options.provider,
            message: shortenWorkerError(
              claudeMessage ?? failureMessage(executables[options.provider], diagnostic, exitCode),
            ),
            ...(exitCode === undefined ? {} : { exitCode }),
            ...(sessionMissing ? { sessionMissing } : {}),
          })
        }
        if (output._tag === "Failure") throw output.error
        // Wait for exit and stderr before reporting an incomplete Codex stream.
        if (value === undefined)
          throw new MissingProviderResult(
            "Codex did not confirm completion. Check the workspace before retrying.",
          )
        const result = "claude" in value ? claudeResult(value.claude, options.sessionId) : value
        const refusedTools =
          "claude" in value && !value.claude.invalid ? value.claude.refusedTools : []
        if (Buffer.byteLength(result.result) > maxResultBytes) {
          throw new ProviderRunError({
            provider: options.provider,
            message: "Provider result exceeded 128 KiB",
          })
        }
        if (
          result.sessionId !== undefined &&
          Buffer.byteLength(result.sessionId) > maxSessionIdBytes
        ) {
          throw new ProviderRunError({
            provider: options.provider,
            message: "Provider session ID exceeded 4 KiB",
          })
        }
        return {
          result: withRefusalNote(result.result, refusedTools),
          ...(result.sessionId === undefined ? {} : { sessionId: result.sessionId }),
        }
      } finally {
        clearStdinGrace()
        if (!finished) {
          terminate()
          await exited.catch(() => undefined)
        }
        await dispose()
      }
    })()
    return completeRun(options.provider, running, resume)
  })

// OpenCode resumes a session in the directory that created it, not the task's workspace: it
// never exits when the two differ and fails when that directory is gone. Its list holds the
// workspace project's 100 most recently updated sessions, so an older one also starts over.
const openCodeSessionIn = (
  { cwd, beforeSpawn }: Pick<RunOptions, "cwd" | "beforeSpawn">,
  sessionId: string,
): Effect.Effect<boolean, ProviderError> =>
  Effect.callback((resume, signal) => {
    const running = (async () => {
      const executable = findExecutable(executables.opencode)
      // Let the turn itself report a missing CLI.
      if (executable === undefined) return true
      const directory = await realpath(cwd)
      await beforeSpawn?.()
      signal.throwIfAborted()
      const child = execa(executable, ["session", "list", "--format", "json"], {
        cwd,
        env: providerEnvironment(),
        extendEnv: false,
        stdin: "ignore",
        encoding: "buffer",
        reject: false,
        detached: platform() !== "win32",
        cleanup: false,
      })
      const { dispose } = monitorProcess(child, signal)
      const lookup = await child.finally(dispose)
      if (lookup.failed) {
        // The default subprocess error includes stdout, which can list unrelated sessions.
        const command = "opencode session list"
        const { stderr, exitCode, code, signal } = lookup
        let reason: string | undefined
        if (lookup.isMaxBuffer) reason = `${command} exceeded its output limit`
        else if (signal) reason = `${command} terminated by ${signal}`
        else if (code) reason = `${command} failed (${code})`
        const diagnostic = {
          text: new TextDecoder().decode(stderr.subarray(-maxStderrBytes)),
          truncated: stderr.length > maxStderrBytes,
        }
        throw new Error(failureMessage(command, diagnostic, exitCode, reason))
      }
      // OpenCode prints nothing when the project has no sessions.
      if (!lookup.stdout.length) return false
      const sessions = parseProviderJson(decodeProviderText(lookup.stdout))
      if (!Array.isArray(sessions)) throw new Error("OpenCode returned an invalid session list")
      return sessions.some((session: unknown) => {
        const value = record(session)
        return value?.id === sessionId && value.directory === directory
      })
    })()
    return completeRun("opencode", running, resume)
  })

const sessionNotice = (command: string): string =>
  `\n\n[Started a new ${command} session: this thread's previous session is not available for this workspace on this device, so this turn did not see earlier turns.]`

const withNotice = (result: string, notice: string): string => {
  const budget = maxResultBytes - Buffer.byteLength(notice)
  if (Buffer.byteLength(result) <= budget) return result + notice
  // Buffer.write stops before the first character that would not fit.
  const prefix = Buffer.allocUnsafe(budget)
  const written = prefix.write(result)
  return prefix.toString("utf8", 0, written) + notice
}

const maxRefusedToolsListed = 5

const withRefusalNote = (result: string, tools: ReadonlyArray<string>): string => {
  if (tools.length === 0) return result
  const listed = tools.slice(0, maxRefusedToolsListed).map((tool) => tool.slice(0, 80))
  const others = tools.length - listed.length
  const names = [...listed, ...(others > 0 ? [`${others} more`] : [])].join(", ")
  return withNotice(
    result,
    `\n\n[Claude Code's permission settings on this worker refused some actions: ${names}. Nobody can approve them during a task. To allow them, add them to permissions.allow in Claude Code's settings there, usually ~/.claude/settings.json.]`,
  )
}

export const withSessionNotice = (result: string, provider: CliProvider): string =>
  withNotice(result, sessionNotice(executables[provider]))

export const withOmittedFilesNote = (result: string, reason: string): string => {
  // The worker can discover a file problem after the provider has already reported a restart.
  const restart =
    Object.values(executables)
      .map(sessionNotice)
      .find((note) => result.endsWith(note)) ?? ""
  return withNotice(
    result.slice(0, result.length - restart.length),
    `${restart}\n\n[Output files omitted: ${reason}]`,
  )
}

const startSession = ({
  sessionId: previous,
  ...options
}: RunOptions): Effect.Effect<RunResult, ProviderError> =>
  Effect.suspend(() => {
    const fresh =
      previous === undefined
        ? options
        : {
            ...options,
            prompt: `Earlier turns of this thread are no longer available on this device. If this task depends on them, say so or request input instead of guessing.\n\n${options.prompt}`,
          }
    let sessionId: string | undefined
    return runOnce(fresh, (id) => {
      sessionId = id
    }).pipe(
      Effect.mapBoth({
        onFailure: (error) => {
          if (
            error._tag !== "CohallProvider.RunError" ||
            sessionId === undefined ||
            Buffer.byteLength(sessionId) > maxSessionIdBytes
          )
            return error
          return new ProviderRunError({
            provider: error.provider,
            message:
              previous === undefined
                ? error.message
                : shortenWorkerError(error.message + sessionNotice(executables[options.provider])),
            ...(error.exitCode === undefined ? {} : { exitCode: error.exitCode }),
            sessionId,
          })
        },
        onSuccess: (turn) =>
          previous === undefined
            ? turn
            : {
                ...turn,
                result: withSessionNotice(turn.result, options.provider),
              },
      }),
    )
  })

/**
 * Runs one provider turn, resuming `sessionId` when given. Providers prune old sessions, a worker
 * can move to another machine or account, and an OpenCode session belongs to one directory, so a
 * turn that cannot resume its session starts a new one and says so in its result rather than
 * failing every later turn of the thread.
 */
export const run = (options: RunOptions): Effect.Effect<RunResult, ProviderError> => {
  const { sessionId } = options
  if (sessionId === undefined) return startSession(options)
  const resumable =
    options.provider === "opencode" ? openCodeSessionIn(options, sessionId) : Effect.succeed(true)
  return resumable.pipe(
    Effect.flatMap((resume) =>
      resume
        ? runOnce(options).pipe(
            Effect.catchIf(
              (error) => error._tag === "CohallProvider.RunError" && error.sessionMissing === true,
              () => startSession(options),
            ),
          )
        : startSession(options),
    ),
  )
}
