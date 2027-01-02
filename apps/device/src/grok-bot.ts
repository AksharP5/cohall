import {
  Bot,
  maxBotDescriptionLength,
  maxBotNameLength,
  type RequestTaskInput,
  type Task,
} from "@cohall/protocol"
import { Effect, Latch, Schedule, Schema } from "effect"
import { constants } from "node:fs"
import { open, stat } from "node:fs/promises"
import type { IncomingMessage } from "node:http"
import { isIP } from "node:net"
import {
  claimBotDispatch,
  prepareBotReply,
  readBotReply,
  recordBotAcceptance,
  watchBotReply,
} from "./bot-replies.ts"
import { readBoundedFile } from "./bounded-file.ts"
import { taskPrivacy } from "./task-privacy.ts"

const maxResponseBytes = 4 * 1024 * 1024
const maxDiscoveryBytes = 64 * 1024
const text = Schema.NonEmptyString
const Discovery = Schema.Struct({
  port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 })),
  host: Schema.optionalKey(text),
  scheme: Schema.optionalKey(Schema.Literals(["http", "https"])),
  token: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(16_384))),
})
const Agent = Schema.Struct({
  id: Bot.fields.id,
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  description: Schema.optionalKey(Schema.String),
  isGroup: Schema.optionalKey(Schema.Boolean),
})
const Roster = Schema.Array(Agent).check(Schema.isMaxLength(1024))
const Acceptance = Schema.Union([
  Schema.Struct({ outcome: Schema.Literals(["not-found", "unknown-durability"]) }),
  Schema.Struct({
    outcome: Schema.Literal("found"),
    record: Schema.Struct({
      status: Schema.Literals(["accepted", "pending", "rejected"]),
    }),
  }),
])
const SendResult = Schema.Struct({ accepted: Schema.Literal(true) })
class GatewayError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
  }
}
class GatewayNetworkError extends GatewayError {}
class DiscoveryError extends GatewayError {}

// A computer that has just started may run this worker before its gateway writes the discovery file.
const discoveryStartupMs = 2 * 60_000
const acceptanceLookupMs = 5_000
// An interrupted request can still reach the gateway late, so one "not-found" proves nothing.
const lookupsToConfirmMissing = 7

const decode = <S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  value: unknown,
  label: string,
): S["Type"] => {
  const result = Schema.decodeUnknownResult(schema)(value)
  if (result._tag === "Failure") throw new GatewayError(`Grok Bot returned an invalid ${label}`)
  return result.success
}

const readConnection = async (path: string) => {
  const value = await (async () => {
    const file = await open(
      path,
      constants.O_RDONLY | (process.platform === "win32" ? 0 : constants.O_NONBLOCK),
    )
    try {
      const metadata = await file.stat()
      if (!metadata.isFile()) throw new Error("Discovery must be a regular file")
      const buffer = await readBoundedFile(file, maxDiscoveryBytes)
      if (buffer.length > maxDiscoveryBytes)
        throw new Error("Discovery file exceeds its size limit")
      return decode(Discovery, JSON.parse(buffer.toString("utf8")), "discovery file")
    } finally {
      await file.close()
    }
  })().catch(async (cause: unknown) => {
    if (cause instanceof Error && "code" in cause && cause.code === "EACCES") {
      const file = await stat(path).catch(() => undefined)
      const access =
        file === undefined
          ? ""
          : `. User ID ${file.uid} owns it, with mode ${(file.mode & 0o777).toString(8).padStart(3, "0")}`
      throw new GatewayError(
        `Cohall's user has no permission to read the Grok Bot gateway discovery file${access}`,
      )
    }
    throw new DiscoveryError(
      "Cannot read Grok Bot gateway discovery; check its configured file and running gateway",
    )
  })
  const host = value.host ?? "127.0.0.1"
  const normalized =
    host === "0.0.0.0" || host === "localhost"
      ? "127.0.0.1"
      : host === "::" || host === "::1" || host === "[::1]"
        ? "::1"
        : host
  if (!(normalized === "::1" || (isIP(normalized) === 4 && normalized.startsWith("127.")))) {
    throw new Error("Grok Bot gateway must use a loopback address on this device")
  }
  return { host: normalized, port: value.port, scheme: value.scheme, token: value.token }
}

type Connection = Awaited<ReturnType<typeof readConnection>>

const rpc = async <S extends Schema.ConstraintDecoder<unknown>>(
  connection: Connection,
  method: string,
  args: object,
  schema: S,
  signal?: AbortSignal,
): Promise<S["Type"]> => {
  const controller = new AbortController()
  const deadline = setTimeout(() => controller.abort(), 20_000)
  const combined =
    signal === undefined ? controller.signal : AbortSignal.any([signal, controller.signal])
  try {
    const { request } = await (connection.scheme === "https"
      ? import("node:https")
      : import("node:http"))
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const call = request(
        {
          // The global agents can proxy even loopback traffic under NODE_USE_ENV_PROXY.
          agent: false,
          host: connection.host,
          port: connection.port,
          path: `/api/${method}`,
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-sand-slim-avatars": "1",
            ...(connection.token === undefined || connection.token.length === 0
              ? {}
              : { authorization: `Bearer ${connection.token}` }),
          },
          signal: combined,
        },
        resolve,
      )
      call.once("error", reject)
      call.end(JSON.stringify(args))
    })
    const status = response.statusCode
    if (status === undefined || status < 200 || status >= 300) {
      response.destroy()
      throw new GatewayError(`Grok Bot ${method} failed (HTTP ${status})`, status)
    }
    const chunks: Array<Buffer> = []
    let size = 0
    for await (const chunk of response) {
      size += chunk.length
      if (size > maxResponseBytes) throw new GatewayError("Grok Bot response exceeded 4 MiB")
      chunks.push(chunk)
    }
    if (size === 0) throw new GatewayError("Grok Bot returned an empty response")
    let json: unknown
    try {
      json = JSON.parse(Buffer.concat(chunks, size).toString("utf8"))
    } catch {
      throw new GatewayError(`Grok Bot ${method} returned invalid JSON`)
    }
    return decode(schema, json, `${method} response`)
  } catch (cause) {
    // Transport errors and decoder failures can contain bearer tokens or private response bodies.
    if (signal?.aborted)
      throw new Error("Stopped waiting for Grok Bot; its run may still be active")
    if (cause instanceof GatewayError) throw cause
    throw new GatewayNetworkError(
      `Grok Bot ${method} failed; check gateway availability and compatibility`,
    )
  } finally {
    clearTimeout(deadline)
  }
}

const shorten = (value: string, maxLength: number) =>
  value.slice(0, maxLength).replace(/\p{Surrogate}$/u, "")

export const discoverGrokBots = async (
  path: string,
  signal?: AbortSignal,
): Promise<ReadonlyArray<Bot>> => {
  const connection = await readConnection(path)
  const roster = await rpc(connection, "listAgents", {}, Roster, signal)
  const bots = roster.filter((agent) => agent.isGroup !== true)
  if (bots.length > 256) throw new Error("Grok Bot discovery exceeds Cohall's limit of 256 bots")
  if (new Set(bots.map((bot) => bot.id)).size !== bots.length) {
    throw new Error("Grok Bot returned duplicate bot identities")
  }
  return bots.map(({ id, name, description }) => ({
    id,
    name: shorten(name?.trim() ? name : id, maxBotNameLength),
    ...(description === undefined
      ? {}
      : { description: shorten(description, maxBotDescriptionLength) }),
  }))
}

const timeoutMessage =
  "Timed out waiting for the bot to reply through Cohall; the bot may still be running."

const requireTime = (deadline: number): void => {
  if (Date.now() >= deadline) throw new Error(timeoutMessage)
}

interface FinishedReply {
  readonly result: string
  readonly question?: RequestTaskInput["question"]
}

const finishReply = (
  reply: NonNullable<Awaited<ReturnType<typeof readBotReply>>>,
): FinishedReply => {
  if (reply.question !== undefined) return { result: "", question: reply.question }
  if (reply.error !== undefined) throw new Error(reply.error)
  if (reply.result === undefined) throw new Error("Grok Bot returned an invalid Cohall reply")
  return { result: reply.result }
}

const taskPrompt = (task: Task, command: string, supportsClarification: boolean): string => {
  const reply = `${command} reply ${task.id}${task.runId === undefined ? "" : ` --run-id ${task.runId}`}`
  return [
    task.prompt,
    task.context === undefined ? "" : `Context:\n${task.context}`,
    `This request came through Cohall. Thread: ${task.threadId}. Task: ${task.id}.`,
    taskPrivacy,
    `You may use your own tools and delegate work to another Cohall device when the request calls for it. Discover devices with: ${command} devices`,
    `Delegation example: ${command} delegate --thread ${task.threadId} --parent ${task.id} --target "@device" --provider codex --prompt 'Concrete task' --context 'Relevant context'`,
    "When finished, hand the final answer back to Cohall so it reaches the requesting device. Write it to a UTF-8 file on this computer, then run:",
    `${reply} --message-file /absolute/path/to/your-answer.txt`,
    `Alternatively pipe your answer into: ${reply} --message -`,
    `If you cannot complete this task, report the reason with: ${reply} --error 'Reason'`,
    ...(supportsClarification && task.runId !== undefined
      ? [
          `If essential information is missing, run ${reply} --question 'Your question' and end this turn. Cohall will pause the task and send a new turn with the answer. Do not send a final reply after asking.`,
          ...(task.clarifications ?? []).flatMap((question) =>
            question.answer === undefined
              ? []
              : [
                  `Clarification question:\n${question.question}\nSender's answer:\n${question.answer.text}`,
                ],
          ),
        ]
      : []),
    "The callback command must succeed. After submitting a final result, send the same answer in this chat. After submitting a question, end the turn. A normal chat message alone does not complete the Cohall task.",
  ]
    .filter(Boolean)
    .join("\n\n")
}

export const runGrokBot = async (
  path: string | undefined,
  task: Task,
  signal: AbortSignal,
  supportsClarification = false,
): Promise<FinishedReply> => {
  const existing = await readBotReply(task.id, task.runId)
  if (existing !== undefined) return finishReply(existing)
  const {
    deadline,
    nonce: clientNonce,
    command,
    dispatched,
    accepted,
  } = await prepareBotReply(task)
  requireTime(deadline)
  const agentId = task.botId
  if (agentId === undefined) throw new Error("Select a Grok Bot for this task")
  const call = async <S extends Schema.ConstraintDecoder<unknown>>(
    method: string,
    args: object,
    schema: S,
    callSignal: AbortSignal,
  ) => {
    if (path === undefined)
      throw new Error("Configure this device's Grok Bot gateway discovery file first")
    return rpc(await readConnection(path), method, args, schema, callSignal)
  }
  const lookup = (lookupSignal: AbortSignal) =>
    call(
      "promptAcceptanceStatus",
      { accountSlot: "host", agentId, clientNonce },
      Acceptance,
      lookupSignal,
    )
  const readReceipt = Effect.tryPromise({
    try: async () => {
      const receipt = await readBotReply(task.id, task.runId)
      if (receipt !== undefined) return finishReply(receipt)
      requireTime(deadline)
      return undefined
    },
    catch: (cause) => cause,
  })
  const receipt = Effect.gen(function* () {
    const changed = yield* Latch.make()
    let watching = false
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const watcher = watchBotReply(
          task,
          () => changed.openUnsafe(),
          () => {
            watching = false
            changed.openUnsafe()
          },
        )
        watching = watcher !== undefined
        return watcher
      }),
      (watcher) => Effect.sync(() => watcher?.close()),
    )
    while (true) {
      // Arm before reading so a notification during the read wakes us too.
      yield* changed.close
      const received = yield* readReceipt
      if (received !== undefined) return received
      const remaining = Math.max(0, deadline - Date.now())
      yield* changed.await.pipe(Effect.timeoutOption(Math.min(remaining, watching ? 5_000 : 250)))
    }
  }).pipe(Effect.scoped)
  const attempt = <A>(run: (attemptSignal: AbortSignal) => Promise<A>) =>
    Effect.tryPromise({ try: run, catch: (cause) => cause })
  const replyOr = (otherwise: Effect.Effect<FinishedReply, unknown>) =>
    readReceipt.pipe(
      Effect.flatMap((received) => (received === undefined ? otherwise : Effect.succeed(received))),
    )
  // Only the local reply completes the task.
  const waitAsAccepted = attempt(() => recordBotAcceptance(task.id, task.runId)).pipe(
    Effect.uninterruptible,
    Effect.ignore,
    Effect.andThen(Effect.never),
  )
  const sendPrompt = attempt((sendSignal) =>
    call(
      "sendPrompt",
      {
        agentId,
        prompt: taskPrompt(task, command, supportsClarification),
        clientNonce,
        directAddressedAcceptance: true,
      },
      SendResult,
      sendSignal,
    ),
  )
  // The gateway accepts each nonce once, so a prompt it never received is safe to send again.
  const confirmDelivery = (canResend: boolean): Effect.Effect<FinishedReply, unknown> =>
    Effect.gen(function* () {
      let missing = 0
      while (missing < lookupsToConfirmMissing) {
        const current = yield* attempt(lookup).pipe(Effect.orElseSucceed(() => undefined))
        if (current?.outcome === "found") {
          if (current.record.status === "rejected")
            return yield* Effect.fail(
              new Error("Grok Bot rejected this task; check its conversation"),
            )
          if (current.record.status === "accepted") return yield* waitAsAccepted
        }
        if (current?.outcome === "not-found") missing += 1
        else if (current !== undefined) missing = 0
        if (missing < lookupsToConfirmMissing) yield* Effect.sleep(acceptanceLookupMs)
      }
      if (canResend) return yield* replyOr(deliver(false))
      return yield* replyOr(
        Effect.fail(
          new Error(
            "Grok Bot did not receive this task after two attempts; check its gateway before sending it again",
          ),
        ),
      )
    })
  const deliver = (canResend: boolean): Effect.Effect<FinishedReply, unknown> =>
    sendPrompt.pipe(
      Effect.matchEffect({
        onSuccess: () => replyOr(waitAsAccepted),
        onFailure: (cause) => {
          // A refusal means the bot never received the prompt. Other failures leave
          // acceptance unknown until the gateway confirms it.
          const refused =
            cause instanceof GatewayError &&
            cause.status !== undefined &&
            cause.status >= 400 &&
            cause.status < 500 &&
            ![408, 409, 429].includes(cause.status)
          return replyOr(
            refused
              ? Effect.fail(
                  new Error(
                    `Grok Bot refused this task (HTTP ${cause.status}); the prompt was not delivered`,
                  ),
                )
              : confirmDelivery(canResend),
          )
        },
      }),
    )
  const waitForReply = (delivery: Effect.Effect<FinishedReply, unknown>) =>
    Effect.runPromise(Effect.raceFirst(receipt, delivery), { signal })
  if (dispatched)
    return waitForReply(accepted || path === undefined ? Effect.never : confirmDelivery(true))
  if (path === undefined)
    throw new Error("Configure this device's Grok Bot gateway discovery file first")
  const startupDeadline = Date.now() + discoveryStartupMs
  const readBeforeDispatch = <A>(read: (readSignal: AbortSignal) => Promise<A>) =>
    Effect.runPromise(
      Effect.tryPromise({
        try: (lookupSignal) => {
          requireTime(deadline)
          return read(lookupSignal)
        },
        catch: (cause) => cause,
      }).pipe(
        Effect.retry({
          schedule: Schedule.min([Schedule.exponential("1 second"), Schedule.spaced("5 seconds")]),
          while: (cause) =>
            cause instanceof GatewayNetworkError ||
            (cause instanceof DiscoveryError && Date.now() < startupDeadline) ||
            (cause instanceof GatewayError &&
              (cause.status === 502 || cause.status === 503 || cause.status === 504)),
        }),
        Effect.timeoutOrElse({
          duration: Math.max(0, deadline - Date.now()),
          orElse: () => Effect.fail(new GatewayError(timeoutMessage)),
        }),
      ),
      { signal },
    ).catch((cause: unknown) => {
      requireTime(deadline)
      throw cause
    })
  let acceptance = await readBeforeDispatch(lookup)
  if (acceptance.outcome === "unknown-durability")
    throw new Error(
      "Grok Bot cannot confirm whether this task was accepted; check its conversation before retrying",
    )
  if (acceptance.outcome === "not-found") {
    const received = await readBotReply(task.id, task.runId)
    if (received !== undefined) return finishReply(received)
    requireTime(deadline)
    const roster = await readBeforeDispatch((readSignal) =>
      call("listAgents", {}, Roster, readSignal),
    )
    if (!roster.some((row) => row.id === agentId && row.isGroup !== true)) {
      throw new Error("The selected Grok Bot no longer exists on this device")
    }
    requireTime(deadline)
    acceptance = await readBeforeDispatch(lookup)
    if (acceptance.outcome === "not-found") {
      await readBeforeDispatch(() => readConnection(path))
      // The gateway may have accepted the prompt even while its HTTP reply is still stalled.
      return waitForReply(
        (await claimBotDispatch(task.id, task.runId)) ? deliver(true) : confirmDelivery(true),
      )
    }
  }
  if (acceptance.outcome === "unknown-durability")
    throw new Error("Grok Bot cannot confirm task acceptance; the prompt was not resent")
  if (acceptance.outcome === "found" && acceptance.record.status === "rejected")
    throw new Error("Grok Bot rejected this task; check its conversation")
  return waitForReply(
    acceptance.outcome === "found" && acceptance.record.status === "pending"
      ? confirmDelivery(true)
      : waitAsAccepted,
  )
}
