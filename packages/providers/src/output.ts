import { Provider, shortenWorkerError } from "@cohall/protocol"
import { Schema } from "effect"
import { isUtf8 } from "node:buffer"
import type { Readable } from "node:stream"
import { stripVTControlCharacters } from "node:util"
import type { CliProvider } from "./index.ts"

export class ProviderRunError extends Schema.TaggedError<ProviderRunError>()(
  "CohallProvider.RunError",
  {
    provider: Provider,
    message: Schema.String,
    exitCode: Schema.optionalKey(Schema.Number),
    sessionMissing: Schema.optionalKey(Schema.Literal(true)),
    /** A new session that holds the work done before the failure. */
    sessionId: Schema.optionalKey(Schema.String),
  },
) {}

export class MissingProviderResult extends Error {}

export interface RunResult {
  readonly result: string
  readonly sessionId?: string
}

export interface ProviderOutput extends RunResult {
  /** OpenCode answered after compacting a full context, which still makes it exit with status 1. */
  readonly recovered?: "finished" | "text"
}

type OnSession = (sessionId: string) => void

type JsonRecord = Readonly<Record<string, unknown>>
export const maxResultBytes = 131_072
// A task keeps 16,384 characters of its error. Leave room for the notes around the output.
export const maxStderrBytes = 16_000
const maxJsonBytes = 1024 * 1024
// Claude Code prints one JSON document that repeats the full input of every denied tool call.
const maxClaudeDocumentBytes = 32 * 1024 * 1024

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value)
export const record = (value: unknown): JsonRecord | undefined =>
  isRecord(value) ? value : undefined
const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined)

const providerDecoder = () => {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
  return (bytes?: Uint8Array, stream = false): string => {
    try {
      return decoder.decode(bytes, { stream })
    } catch {
      throw new Error("Provider returned invalid UTF-8. Check the CLI on the worker.")
    }
  }
}

export const decodeProviderText = providerDecoder()

const tryProviderJson = (value: string): unknown => {
  try {
    return JSON.parse(value) as unknown
  } catch {
    // A JSON.parse error can quote private stdout in the task's error message.
    return undefined
  }
}

const invalidProviderJson = "Provider returned invalid JSON. Check the CLI on the worker."

export const parseProviderJson = (value: string): unknown => {
  const parsed = tryProviderJson(value)
  if (parsed === undefined) throw new Error(invalidProviderJson)
  return parsed
}

export interface CapturedText {
  readonly text: string
  readonly truncated: boolean
}

export const captureClaudeOutput = async (
  stream: Readable,
  limit = maxClaudeDocumentBytes,
): Promise<string> => {
  const decode = providerDecoder()
  let document = ""
  let captured = 0
  for await (const chunk of stream) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    captured += bytes.length
    if (captured > limit)
      throw new ProviderRunError({
        provider: "claude-code",
        message: `Claude Code output exceeded ${limit / 1024 / 1024} MiB including tool records`,
      })
    document += decode(bytes, true)
  }
  return document + decode()
}

/** Keeps the end, because a CLI prints the reason it failed last. */
export const captureTail = async (
  stream: AsyncIterable<unknown>,
  limit: number,
): Promise<CapturedText> => {
  let chunks: Buffer[] = []
  let captured = 0
  let truncated = false
  for await (const chunk of stream) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    chunks.push(bytes)
    captured += bytes.length
    if (captured <= limit * 2) continue
    chunks = [Buffer.concat(chunks, captured).subarray(-limit)]
    captured = limit
    truncated = true
  }
  const bytes = Buffer.concat(chunks, captured)
  return {
    text: bytes.subarray(-limit).toString("utf8"),
    truncated: truncated || captured > limit,
  }
}

const exitStatus = (command: string, exitCode: number): string =>
  `${command} exited with status ${exitCode}`

export const failureMessage = (
  command: string,
  stderr: CapturedText,
  exitCode: number | undefined,
  reason?: string,
): string => {
  const status = reason ?? (exitCode === undefined ? undefined : exitStatus(command, exitCode))
  const diagnostic = stderr.text.trim()
  if (diagnostic.length === 0) return status ?? `${command} failed`
  // A launcher such as mise can fill stderr with its own output, so always say how the CLI ended.
  return [
    ...(stderr.truncated ? ["[Earlier error output left out]"] : []),
    diagnostic,
    ...(status === undefined ? [] : [status]),
  ].join("\n")
}

const forEachJsonEvent = async (
  stdout: Readable,
  onEvent: (event: JsonRecord) => void,
  onOversized: () => void,
): Promise<void> => {
  let chunks: Array<Buffer> = []
  let size = 0
  const append = (chunk: Buffer): void => {
    if (!chunk.length || size > maxJsonBytes) return
    size += chunk.length
    if (size <= maxJsonBytes) chunks.push(chunk)
    else chunks = []
  }
  const parseLine = (line: string): void => {
    if (line.trim().length === 0) return
    const event = record(parseProviderJson(line))
    if (event !== undefined) onEvent(event)
  }
  const finishLine = (): void => {
    if (size > maxJsonBytes) {
      size = 0
      onOversized()
      return
    }
    parseLine(decodeProviderText(Buffer.concat(chunks, size)))
    chunks = []
    size = 0
  }

  for await (const chunk of stdout) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    // A pipe read can split a character. Only reject invalid bytes in a complete event.
    const validUtf8 = isUtf8(bytes)
    let start = 0
    for (let newline = bytes.indexOf(0x0a, start); newline !== -1;) {
      if (size === 0 && newline - start <= maxJsonBytes) {
        parseLine(
          validUtf8
            ? bytes.toString("utf8", start, newline)
            : decodeProviderText(bytes.subarray(start, newline)),
        )
      } else {
        append(bytes.subarray(start, newline))
        finishLine()
      }
      start = newline + 1
      newline = bytes.indexOf(0x0a, start)
    }
    if (start < bytes.length) append(bytes.subarray(start))
  }
  if (size > 0) {
    finishLine()
  }
}

const parseCodex = async (
  stdout: Readable,
  existingSession?: string,
  onSession?: OnSession,
): Promise<RunResult | undefined> => {
  let result = ""
  let sessionId = existingSession
  let discardedEvent = false
  let turn: "started" | "completed" | undefined
  await forEachJsonEvent(
    stdout,
    (event) => {
      if (event.type === "turn.failed") {
        const message = text(record(event.error)?.message) || "Codex turn failed"
        const hint = /\b401\b/.test(message)
          ? "\nCodex may be signed out. Run codex login on the device that ran this task."
          : ""
        throw new ProviderRunError({
          provider: "codex",
          message: shortenWorkerError(message + hint),
        })
      }
      if (event.type === "thread.started") {
        sessionId = text(event.thread_id) || sessionId
        if (sessionId !== undefined) onSession?.(sessionId)
      }
      if (event.type === "turn.started") {
        turn = "started"
        result = ""
      }
      if (event.type === "turn.completed") turn = "completed"
      if (event.type !== "item.completed") {
        return
      }
      const item = record(event.item)
      if (item?.type === "agent_message") {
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
  // Some streams only send the answer. Once a turn starts, a message can be just a progress note.
  if (turn === "started" || (turn === undefined && !result)) return undefined
  return {
    result: result || "Codex completed the task without a text response.",
    ...(sessionId === undefined ? {} : { sessionId }),
  }
}

// Claude can report a failed exit after closing stdout. Keep only the answer,
// diagnostic and session until we know which one to use.
export const parseClaude = (stdout: string, onSession?: OnSession) => {
  const parsed = tryProviderJson(stdout)
  if (parsed === undefined) return { invalid: true } as const
  const value = record(parsed)
  const sessionId = text(value?.session_id) || text(value?.sessionId)
  if (sessionId) onSession?.(sessionId)
  const result = text(value?.result) ?? text(value?.content)
  let message = result
  if (!message?.trim()) {
    const errors = value?.errors
    const detail = Array.isArray(errors)
      ? errors.filter((error) => typeof error === "string").join("\n")
      : text(errors)
    message = detail?.trim() ? detail : undefined
  }
  // Claude Code names a command that only works inside its own interactive session.
  if (value?.is_error === true && message?.endsWith("· Please run /login"))
    message += "\nRun claude auth login on the device that ran this task."
  const denials = Array.isArray(value?.permission_denials) ? value.permission_denials : []
  const refusedTools = new Set(denials.flatMap((denial) => text(record(denial)?.tool_name) ?? []))
  return {
    result,
    sessionId,
    message,
    failed: value?.is_error === true,
    refusedTools: [...refusedTools],
  }
}

type ClaudeOutput = ReturnType<typeof parseClaude>

export const claudeResult = (output: ClaudeOutput, existingSession?: string): RunResult => {
  if (output.invalid) throw new Error(invalidProviderJson)
  if (output.failed) {
    throw new ProviderRunError({
      provider: "claude-code",
      message: shortenWorkerError(output.message ?? "Claude Code reported an error"),
    })
  }
  if (output.result === undefined) throw new Error("Claude Code returned JSON without a result")
  const sessionId = output.sessionId || existingSession
  return {
    result: output.result.trim()
      ? output.result
      : "Claude Code completed the task without a text response.",
    ...(sessionId === undefined ? {} : { sessionId }),
  }
}

const textFromPart = (part: JsonRecord | undefined): string | undefined =>
  text(part?.text) ?? text(part?.content) ?? text(record(part?.part)?.text)

const openCodeError = (event: JsonRecord): string | undefined => {
  if (event.type !== "error") {
    return undefined
  }
  const error = record(event.error)
  const name = text(error?.name)
  const message =
    text(record(error?.data)?.message) ??
    text(error?.message) ??
    text(event.message) ??
    text(event.error)
  if (message === undefined) return "OpenCode reported an error"
  const label = name === undefined ? "OpenCode" : `OpenCode ${name}`
  return shortenWorkerError(`${label}: ${message.trim()}`)
}

const openCodeLog = /^timestamp=\S+ level=/

const openCodeUsageLimit = (log: string): string | undefined => {
  // Small requests only write titles, and OpenCode carries on without them.
  if (!log.includes(' message="stream error" ') || !log.includes(" small=false ")) return undefined
  const error = /\berror\.error=("(?:[^"\\]|\\.)*")/.exec(log)?.[1]
  const message = error === undefined ? undefined : text(tryProviderJson(error))
  return message !== undefined && /\busage limit\b/i.test(message)
    ? message.replace(/^AI_\w+: /, "")
    : undefined
}

/**
 * Leaves OpenCode's log out of its stderr. When an account reaches its usage limit, OpenCode says
 * so only in the log and waits for the limit to reset, which can take days, so fail the turn.
 */
export async function* openCodeDiagnostics(stderr: Readable): AsyncGenerator<string> {
  const decoder = new TextDecoder()
  let pending = ""
  for await (const chunk of stderr) {
    pending += decoder.decode(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)), {
      stream: true,
    })
    const lines = pending.split("\n")
    pending = lines.pop() ?? ""
    for (const line of lines) {
      if (!openCodeLog.test(line)) {
        yield `${line}\n`
        continue
      }
      const message = openCodeUsageLimit(line)
      if (message !== undefined)
        throw new ProviderRunError({
          provider: "opencode",
          message: shortenWorkerError(`OpenCode: ${message}`),
        })
    }
    if (pending.length <= maxJsonBytes) continue
    // Keep the start of a log line, which identifies it, and the end of anything else.
    pending = openCodeLog.test(pending)
      ? pending.slice(0, maxStderrBytes)
      : pending.slice(-maxStderrBytes)
  }
  pending += decoder.decode()
  if (!openCodeLog.test(pending)) yield pending
}

const parseOpenCode = async (
  stdout: Readable,
  existingSession?: string,
  onSession?: OnSession,
): Promise<ProviderOutput> => {
  let result = ""
  let sessionId = existingSession
  let discardedEvent = false
  let messageId: string | undefined
  // The latest message whose start is visible and which has lost no event since.
  let intactMessageId: string | undefined
  let startedMessageId: string | undefined
  const parts = new Map<string, string>()
  let partBytes = 0
  let oversizedMessage = false
  // OpenCode reports a full context as an error, then compacts the session and carries on.
  let overflow:
    | {
        readonly message: string
        readonly messageId: string | undefined
        summaryId?: string
      }
    | undefined
  let recovered = false
  // Older streams omit step_finish entirely. Once present it must close the last step.
  let step: "finished" | "unfinished" | "length" | "tool-calls" | undefined
  let toolFailure: string | undefined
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
      sessionId =
        text(event.sessionID) ||
        text(event.sessionId) ||
        text(event.session_id) ||
        text(record(event.info)?.sessionID) ||
        sessionId
      if (sessionId !== undefined) onSession?.(sessionId)
      const failure = openCodeError(event)
      if (failure !== undefined) {
        if (text(record(event.error)?.name) !== "ContextOverflowError")
          throw new ProviderRunError({ provider: "opencode", message: failure })
        overflow = { message: failure, messageId: startedMessageId }
        recovered = false
        return
      }
      const part = record(event.part)
      const nextMessageId = text(part?.messageID)
      if (event.type === "step_finish") {
        if (overflow && nextMessageId && nextMessageId !== overflow.messageId)
          overflow.summaryId ??= nextMessageId
        const reason = part?.reason
        if (reason === undefined || reason === "stop") step = "finished"
        else if (reason === "tool-calls") step = "tool-calls"
        else {
          // An empty final step must never fall back to a cut-off answer.
          selectMessage(undefined)
          step = reason === "length" ? "length" : "unfinished"
        }
        return
      }
      if (event.type === "tool_use") {
        const failure = text(record(part?.state)?.error)
        if (failure) toolFailure = `${text(part?.tool) ?? "tool"}: ${failure}`
        return
      }
      if (event.type === "step_start") {
        if (step !== undefined) step = "unfinished"
        toolFailure = undefined
        if (nextMessageId !== startedMessageId && nextMessageId !== messageId) {
          intactMessageId = nextMessageId
        }
        startedMessageId = nextMessageId
        return
      }
      if (event.type !== "text" || part?.synthetic === true) return
      const content = textFromPart(part) ?? textFromPart(event) ?? text(event.result)
      if (content === undefined) return
      if (step !== undefined) step = "unfinished"
      if (overflow !== undefined) {
        // OpenCode can flush the interrupted message, then prints a summary before resuming.
        if (!content || !nextMessageId || nextMessageId === overflow.messageId) return
        overflow.summaryId ??= nextMessageId
        if (nextMessageId === overflow.summaryId) return
        overflow = undefined
        recovered = true
      }
      const partId = text(part?.id)
      if (nextMessageId !== undefined && partId !== undefined) {
        const previous = nextMessageId === messageId ? parts.get(partId) : undefined
        // A last step without text must not replace the answer of an earlier message.
        if (content.length === 0 && previous === undefined) return
        if (nextMessageId !== messageId) {
          selectMessage(nextMessageId)
          // After a discarded event, only a visible message start proves its parts are complete.
          if (nextMessageId === intactMessageId) discardedEvent = false
        }
        if (oversizedMessage) return
        partBytes +=
          Buffer.byteLength(content) -
          Buffer.byteLength(previous ?? "") +
          (previous === undefined ? Buffer.byteLength(partId) : 0)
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
      intactMessageId = undefined
    },
  )
  if (
    overflow?.summaryId !== undefined ||
    (recovered && (step === undefined ? startedMessageId !== messageId : step !== "finished"))
  ) {
    throw new MissingProviderResult("OpenCode stopped after compaction without an answer")
  }
  if (overflow !== undefined)
    throw new ProviderRunError({ provider: "opencode", message: overflow.message })
  if (step === "length")
    throw new MissingProviderResult(
      "OpenCode reached the model's output limit before finishing the task",
    )
  if (step === "tool-calls" || step === "unfinished") {
    const detail = step === "tool-calls" && toolFailure ? `. ${toolFailure}` : ""
    throw new MissingProviderResult(`OpenCode stopped before finishing the task${detail}`)
  }
  if (discardedEvent) {
    throw new Error("Provider JSON event exceeded 1 MiB without a later text response")
  }
  if (oversizedMessage) throw new Error("OpenCode message exceeded 1 MiB")
  if (parts.size > 0)
    result = [...parts.values()].filter((content) => content.length > 0).join("\n")
  if (result.length === 0) {
    throw new MissingProviderResult(
      "OpenCode produced no result; verify its authentication and use a supported project workspace",
    )
  }
  return {
    result,
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(recovered ? { recovered: step === "finished" ? "finished" : "text" } : {}),
  }
}

export const readOutput = (
  provider: CliProvider,
  stdout: Readable,
  sessionId?: string,
  onSession?: OnSession,
): Promise<ProviderOutput | { readonly claude: ClaudeOutput } | undefined> => {
  switch (provider) {
    case "codex":
      return parseCodex(stdout, sessionId, onSession)
    case "claude-code":
      return captureClaudeOutput(stdout).then((document) => ({
        claude: parseClaude(document, onSession),
      }))
    case "opencode":
      return parseOpenCode(stdout, sessionId, onSession)
  }
}

// What each CLI prints, before doing any work, when asked to resume a session it no longer has.
// OpenCode's message names no session, so it must be the whole error rather than part of one.
export const missingSession = (provider: CliProvider, diagnostic: string, id: string): boolean => {
  const message = stripVTControlCharacters(diagnostic).trim()
  // Codex and Claude Code can print startup warnings first.
  const reason = message.split("\n").at(-1)
  switch (provider) {
    case "codex": {
      const missing = `no rollout found for thread id ${id}`
      return (
        reason === missing ||
        reason === `Error: ${missing}` ||
        reason === `Error: thread/resume: thread/resume failed: ${missing} (code -32600)`
      )
    }
    case "claude-code":
      return reason === `No conversation found with session ID: ${id}`
    case "opencode":
      return message === "Session not found" || message === "Error: Session not found"
  }
}
