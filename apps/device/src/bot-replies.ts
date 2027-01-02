import {
  BotId,
  maxWorkerErrorLength,
  TaskId,
  TaskRunId,
  RequestTaskInput,
  ThreadId,
  type Task,
} from "@cohall/protocol"
import { Schema } from "effect"
import { createHash, randomUUID } from "node:crypto"
import { watch } from "node:fs"
import { chmod, link, mkdir, open, readdir, stat, unlink } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { platform } from "node:os"
import { readBoundedFile } from "./bounded-file.ts"
import { configurationPath } from "./config.ts"

const replyLifetimeMs = 6 * 60 * 60 * 1_000
// An unsettled reply may be waiting for a relay that is offline for days.
const abandonedAfterMs = 7 * 24 * 60 * 60 * 1_000
const taskRecord = /\.(?:pending|reply|dispatch|accepted|delivered)\.json(?:\.[0-9a-f-]{36}\.tmp)?$/
const Pending = Schema.Struct({
  taskId: TaskId,
  botId: BotId,
  threadId: ThreadId,
  nonce: Schema.optionalKey(Schema.NonEmptyString),
  deadline: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
const Dispatch = Schema.Struct({ taskId: TaskId })
const Reply = Schema.Union([
  Schema.Struct({
    result: Schema.String.check(Schema.isMaxLength(131_072)),
    error: Schema.optionalKey(Schema.Never),
    question: Schema.optionalKey(Schema.Never),
  }),
  Schema.Struct({
    error: Schema.NonEmptyString.check(Schema.isMaxLength(maxWorkerErrorLength)),
    result: Schema.optionalKey(Schema.Never),
    question: Schema.optionalKey(Schema.Never),
  }),
  Schema.Struct({
    question: RequestTaskInput.fields.question,
    result: Schema.optionalKey(Schema.Never),
    error: Schema.optionalKey(Schema.Never),
  }),
])
export type BotReply = typeof Reply.Type
const Receipt = Schema.Struct({
  taskId: TaskId,
  submittedAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  reply: Reply,
})
// A settled task keeps its reply's digest so a Bot that repeats the same callback still succeeds.
const Delivered = Schema.Struct({
  taskId: TaskId,
  digest: Schema.String,
  settledAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
const replyDigest = (reply: BotReply) =>
  createHash("sha256").update(JSON.stringify(reply)).digest("hex")

const isMissing = (cause: unknown) =>
  cause instanceof Error && "code" in cause && cause.code === "ENOENT"
const alreadyExists = (cause: unknown) =>
  cause instanceof Error && "code" in cause && cause.code === "EEXIST"

const removeRecord = (path: string) =>
  unlink(path).catch((cause: unknown) => {
    if (!isMissing(cause)) throw cause
  })

const replyDirectory = () => join(dirname(configurationPath()), "bot-replies")

const paths = (taskId: TaskId, runId?: TaskRunId) => {
  const id = Schema.decodeUnknownSync(TaskId)(taskId)
  const directory = replyDirectory()
  const key = runId === undefined ? id : `${id}.${Schema.decodeUnknownSync(TaskRunId)(runId)}`
  return {
    directory,
    pending: join(directory, `${key}.pending.json`),
    receipt: join(directory, `${key}.reply.json`),
    dispatch: join(directory, `${key}.dispatch.json`),
    accepted: join(directory, `${key}.accepted.json`),
    delivered: join(directory, `${key}.delivered.json`),
  }
}

const readJson = async (path: string, limit: number): Promise<unknown | undefined> => {
  const file = await open(path, "r").catch((cause: unknown) => {
    if (isMissing(cause)) return undefined
    throw cause
  })
  if (file === undefined) return undefined
  try {
    const buffer = await readBoundedFile(file, limit)
    if (buffer.length > limit) throw new Error("Bot reply record exceeds its size limit")
    return JSON.parse(buffer.toString("utf8"))
  } catch {
    throw new Error("Invalid local bot reply record")
  } finally {
    await file.close()
  }
}

const readDelivery = async (path: string) => {
  const decoded = Schema.decodeUnknownOption(Delivered)(await readJson(path, 4096))
  if (decoded._tag === "None") return undefined
  return { ...decoded.value, expired: Date.now() - decoded.value.settledAt >= replyLifetimeMs }
}

const pendingReply = async (taskId: TaskId, runId?: TaskRunId) => {
  const value = await readJson(paths(taskId, runId).pending, 4096)
  if (value === undefined) return undefined
  const decoded = Schema.decodeUnknownResult(Pending)(value)
  if (decoded._tag === "Failure" || decoded.success.taskId !== taskId) {
    throw new Error("Invalid local bot reply manifest")
  }
  return decoded.success
}

const publish = async (path: string, value: object): Promise<boolean> => {
  const temporary = `${path}.${randomUUID()}.tmp`
  const file = await open(temporary, "wx", 0o600)
  try {
    try {
      await file.writeFile(`${JSON.stringify(value)}\n`, "utf8")
      await file.sync()
    } finally {
      await file.close()
    }
    await link(temporary, path)
    if (platform() !== "win32") {
      const directory = await open(dirname(path), "r")
      try {
        await directory.sync()
      } finally {
        await directory.close()
      }
    }
    return true
  } catch (cause) {
    if (alreadyExists(cause)) return false
    throw cause
  } finally {
    await unlink(temporary)
  }
}

export const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`

export const prepareBotReply = async (
  task: Task,
): Promise<{
  deadline: number
  nonce: string
  command: string
  dispatched: boolean
  accepted: boolean
}> => {
  if (task.provider !== "grok-bot" || task.botId === undefined) {
    throw new Error("Only a named Grok Bot task can receive a bot reply")
  }
  const files = paths(task.id, task.runId)
  await mkdir(files.directory, { recursive: true, mode: 0o700 })
  await chmod(files.directory, 0o700)
  const localDeadline = Date.now() + replyLifetimeMs
  const record = Pending.make({
    taskId: task.id,
    botId: task.botId,
    threadId: task.threadId,
    nonce: randomUUID(),
    deadline:
      task.expiresAt === undefined
        ? localDeadline
        : Math.min(localDeadline, Date.parse(task.expiresAt)),
  })
  // A relay restored from a backup can assign the same settled run again.
  // Neither its answer nor its nonce may be reused, or the bot would ignore the new attempt.
  if (await publish(files.pending, record)) await removeRecord(files.delivered)
  const pending = await pendingReply(task.id, task.runId)
  if (pending === undefined || pending.botId !== task.botId || pending.threadId !== task.threadId) {
    throw new Error("Bot reply manifest does not match this task")
  }
  const dispatch = await readJson(files.dispatch, 4096)
  if (dispatch !== undefined) {
    const decoded = Schema.decodeUnknownResult(Dispatch)(dispatch)
    if (decoded._tag === "Failure" || decoded.success.taskId !== task.id) {
      throw new Error("Invalid local bot dispatch record")
    }
  }
  return {
    deadline: pending.deadline,
    nonce: pending.nonce ?? task.runId ?? task.id,
    command: `COHALL_CONFIG=${shellQuote(configurationPath())} cohall`,
    dispatched: dispatch !== undefined,
    accepted: (await readJson(files.accepted, 4096)) !== undefined,
  }
}

export const claimBotDispatch = async (taskId: TaskId, runId?: TaskRunId): Promise<boolean> => {
  const pending = await pendingReply(taskId, runId)
  if (pending === undefined) throw new Error("No pending bot reply for this task")
  if (Date.now() >= pending.deadline) throw new Error("Bot reply deadline has expired")
  return publish(paths(taskId, runId).dispatch, { taskId })
}

/** Remembers that the bot has the prompt, in case its gateway later forgets the task. */
export const recordBotAcceptance = async (taskId: TaskId, runId?: TaskRunId): Promise<void> => {
  await publish(paths(taskId, runId).accepted, { taskId })
}

// The receipt is published by hard link, so watch its directory before the file exists.
export const watchBotReply = (task: Task, notify: () => void, onError?: () => void) => {
  const { directory, receipt } = paths(task.id, task.runId)
  const filename = basename(receipt)
  try {
    const watcher = watch(directory, (_, name) => {
      if (name === null || name === filename) notify()
    })
    watcher.on("error", () => {
      watcher.close()
      onError?.()
    })
    return watcher
  } catch {
    // Polling also covers filesystems without notifications and exhausted watch limits.
    return undefined
  }
}

export const readBotReply = async (
  taskId: TaskId,
  runId?: TaskRunId,
): Promise<BotReply | undefined> => {
  // Most polls have no receipt. Recheck the saved deadline only when one arrives.
  const value = await readJson(paths(taskId, runId).receipt, 1024 * 1024)
  if (value === undefined) return undefined
  const pending = await pendingReply(taskId, runId)
  if (pending === undefined) return undefined
  const decoded = Schema.decodeUnknownResult(Receipt)(value)
  if (decoded._tag === "Failure" || decoded.success.taskId !== taskId) {
    throw new Error("Invalid local bot reply receipt")
  }
  if (decoded.success.submittedAt >= pending.deadline) {
    throw new Error("Bot reply was submitted after its deadline")
  }
  return decoded.success.reply
}

export const writeBotReply = async (
  taskId: TaskId,
  reply: BotReply,
  runId?: TaskRunId,
): Promise<void> => {
  const decoded = Schema.decodeUnknownResult(Reply)(reply)
  if (decoded._tag === "Failure") {
    throw new Error(
      "Provide a result of at most 131072 characters, a nonempty error of at most 16384 characters, or a clarification question of at most 4096 UTF-8 bytes",
    )
  }
  const files = paths(taskId, runId)
  const checkDelivery = async () => {
    const delivered = await readDelivery(files.delivered)
    if (delivered?.taskId === taskId && !delivered.expired) {
      if (delivered.digest === replyDigest(decoded.success)) return
      throw new Error("This task already finished with a different reply")
    }
    throw new Error("No pending bot reply for this task")
  }
  const pending = await pendingReply(taskId, runId)
  if (pending === undefined) return checkDelivery()
  let winner = await readBotReply(taskId, runId)
  if (winner === undefined) {
    const submittedAt = Date.now()
    if (submittedAt >= pending.deadline) throw new Error("Bot reply deadline has expired")
    if (await publish(files.receipt, { taskId, submittedAt, reply: decoded.success })) {
      // The worker removes the manifest before the receipt. If cleanup finished
      // while we were writing, only this caller can remove the late plaintext.
      if ((await pendingReply(taskId, runId)) !== undefined) return
      await removeRecord(files.receipt)
      return checkDelivery()
    }
    winner = await readBotReply(taskId, runId)
    if (winner === undefined) return checkDelivery()
  }
  if (JSON.stringify(winner) !== JSON.stringify(decoded.success)) {
    throw new Error("A different reply has already been submitted for this task")
  }
}

export const cleanupBotReply = async (
  taskId: TaskId,
  runId?: TaskRunId,
  outcome: "delivered" | "cancelled" = "delivered",
): Promise<void> => {
  const files = paths(taskId, runId)
  if (outcome === "delivered") {
    const reply = await readBotReply(taskId, runId).catch(() => undefined)
    if (reply !== undefined) {
      await publish(files.delivered, { taskId, digest: replyDigest(reply), settledAt: Date.now() })
    }
  }
  for (const path of [files.pending, files.receipt, files.dispatch, files.accepted])
    await removeRecord(path)
}

export const cleanupExpiredBotReplies = async (signal?: AbortSignal): Promise<void> => {
  const directory = replyDirectory()
  const names = await readdir(directory).catch((cause: unknown) => {
    if (!isMissing(cause)) console.error("Could not list local bot replies", cause)
    return []
  })
  for (const name of names) {
    if (signal?.aborted) return
    if (!taskRecord.test(name)) continue
    const path = join(directory, name)
    try {
      const expired = name.endsWith(".delivered.json")
        ? (await readDelivery(path))?.expired
        : Date.now() - (await stat(path)).mtimeMs >= abandonedAfterMs
      if (expired) await unlink(path)
    } catch (cause) {
      if (!isMissing(cause)) console.error("Could not check or remove an expired bot reply", cause)
    }
  }
}
