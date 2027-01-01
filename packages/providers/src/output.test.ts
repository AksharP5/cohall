import * as FastCheck from "fast-check"
import { Readable } from "node:stream"
import { expect, it } from "vitest"
import {
  captureClaudeOutput,
  captureTail,
  claudeResult,
  missingSession,
  parseClaude,
  readOutput,
} from "./output.ts"

const answer = FastCheck.string({ minLength: 1, unit: "binary" })
const chunkWidth = FastCheck.integer({ min: 1, max: 127 })

function chunks(bytes: Buffer, width: number) {
  function* split() {
    for (let start = 0; start < bytes.length; start += width) {
      yield bytes.subarray(start, start + width)
    }
  }
  return Readable.from(split())
}

const events = (values: readonly unknown[], width: number) =>
  chunks(Buffer.from(values.map((value) => JSON.stringify(value)).join("\n")), width)

it.each([
  ["codex", '{"type":"item.completed","item":{"type":"agent_message","text":"?"}}\n', 128],
  ["opencode", '{"type":"text","part":{"text":"?"}}', 4],
  ["claude-code", '{"result":"?"}', 4],
] as const)(
  "rejects invalid UTF-8 in %s output instead of changing it",
  async (provider, answer, width) => {
    const bytes = Buffer.from(answer)
    bytes[bytes.indexOf("?")] = 0xff
    await expect(readOutput(provider, chunks(bytes, width))).rejects.toThrow(/invalid UTF-8/)
  },
)

it("rejects an incomplete UTF-8 sequence at the end of Claude output", async () => {
  const bytes = Buffer.concat([Buffer.from('{"result":"Done"}'), Buffer.from([0xe2, 0x82])])
  await expect(readOutput("claude-code", chunks(bytes, 1))).rejects.toThrow(/invalid UTF-8/)
})

it("ignores empty provider session IDs without losing answers or resumable sessions", async () => {
  const codex = events(
    [
      { type: "thread.started", thread_id: "" },
      { type: "item.completed", item: { type: "agent_message", text: "Done" } },
    ],
    32,
  )
  await expect(readOutput("codex", codex)).resolves.toEqual({ result: "Done" })
  expect(claudeResult(parseClaude('{"session_id":"","result":"Done"}'), "previous")).toEqual({
    result: "Done",
    sessionId: "previous",
  })
  expect(claudeResult(parseClaude('{"session_id":"s","result":" \\n"}'))).toEqual({
    result: "Claude Code completed the task without a text response.",
    sessionId: "s",
  })
  const openCode = events(
    [
      { type: "text", sessionID: "ses_valid", part: { text: "Done" } },
      { type: "step_finish", sessionID: "" },
    ],
    32,
  )
  await expect(readOutput("opencode", openCode)).resolves.toEqual({
    result: "Done",
    sessionId: "ses_valid",
  })
})

it("Codex preserves the last answer across empty messages, retries, and UTF-8 pipe boundaries", () =>
  FastCheck.assert(
    FastCheck.asyncProperty(
      FastCheck.array(answer, { minLength: 1 }),
      chunkWidth,
      FastCheck.uuid(),
      async (answers, width, id) => {
        const response = (text: string) => ({
          type: "item.completed",
          item: { type: "agent_message", text },
        })
        const transcript = [
          { type: "thread.started", thread_id: id },
          ...answers.flatMap((text) => [
            response(text),
            { type: "error", message: "Reconnecting..." },
            response(""),
          ]),
          { type: "turn.completed" },
        ]
        await expect(readOutput("codex", events(transcript, width))).resolves.toEqual({
          result: answers.at(-1),
          sessionId: id,
        })
        const failed = [...transcript, { type: "turn.failed", error: { message: "Limit reached" } }]
        await expect(readOutput("codex", events(failed, width))).rejects.toMatchObject({
          message: "Limit reached",
        })
      },
    ),
    { seed: 374 },
  ))

it("does not mistake Codex progress or a previous answer for a finished turn", async () => {
  const start = { type: "turn.started" }
  const done = { type: "turn.completed" }
  const message = { type: "item.completed", item: { type: "agent_message", text: "Checking" } }
  const command = { type: "item.completed", item: { type: "command_execution" } }
  await expect(readOutput("codex", events([start, message, command], 23))).resolves.toBeUndefined()
  await expect(
    readOutput("codex", events([start, message, done, start, command, done], 23)),
  ).resolves.toEqual({ result: "Codex completed the task without a text response." })
})

it("OpenCode replaces part updates without reordering the surviving answer", () =>
  FastCheck.assert(
    FastCheck.asyncProperty(
      FastCheck.array(
        FastCheck.record({
          initial: answer,
          final: FastCheck.oneof(answer, FastCheck.constant("")),
        }),
        { minLength: 1 },
      ),
      chunkWidth,
      async (parts, width) => {
        const part = (id: number, text: string) => ({
          type: "text",
          part: { messageID: "final", id: String(id), text },
        })
        const transcript = [
          { type: "text", part: { messageID: "previous", id: "0", text: "Earlier message" } },
          ...parts.map(({ initial }, i) => part(i, initial)),
          ...parts.map(({ final }, i) => part(i, final)).reverse(),
        ]
        const expected = parts
          .map(({ final }) => final)
          .filter(Boolean)
          .join("\n")
        const result = readOutput("opencode", events(transcript, width))
        if (expected) await expect(result).resolves.toEqual({ result: expected })
        else await expect(result).rejects.toThrow(/no result/)
      },
    ),
    { seed: 161 },
  ))

it("Claude reports the same explanation for structured failures across output fields", () =>
  FastCheck.assert(
    FastCheck.property(
      answer.filter((text) => !!text.trim()),
      FastCheck.constantFrom("result", "content", "errors"),
      (message, field) => {
        const document = JSON.stringify({
          is_error: true,
          [field]: field === "errors" ? [message] : message,
        })
        expect(() => claudeResult(parseClaude(document))).toThrow(
          expect.objectContaining({ message }),
        )
      },
    ),
    { seed: 322 },
  ))

it("keeps the reason and sign-in hint in a long Codex error without splitting characters", async () => {
  const message = "401 Unauthorized\n" + "𐐷".repeat(12_000) + "\nSession expired"
  const output = events([{ type: "turn.failed", error: { message } }], 4096)
  const failure = await readOutput("codex", output).catch((cause: unknown) => cause)
  if (!(failure instanceof Error)) throw new Error("Expected a failed turn")
  expect(failure.message).toMatch(
    /^401 Unauthorized[\s\S]+Session expired\nCodex may be signed out/,
  )
  expect(failure.message).toContain("codex login")
  expect(failure.message.isWellFormed()).toBe(true)
  expect(failure.message.length).toBeLessThanOrEqual(16_384)
})

it("stdout and stderr enforce byte budgets independently of the size of each read", () =>
  FastCheck.assert(
    FastCheck.asyncProperty(
      answer,
      chunkWidth,
      FastCheck.integer({ min: 1, max: 64 }),
      async (value, width, limit) => {
        const bytes = Buffer.from(value)
        await expect(captureTail(chunks(bytes, width), limit)).resolves.toEqual({
          text: bytes.subarray(Math.max(0, bytes.length - limit)).toString("utf8"),
          truncated: bytes.length > limit,
        })
        const bounded = captureClaudeOutput(chunks(bytes, width), limit)
        if (bytes.length > limit) await expect(bounded).rejects.toThrow(/exceeded/)
        else await expect(bounded).resolves.toBe(value)
      },
    ),
    { seed: 320 },
  ))

it("only a provider diagnostic for the requested session authorizes replay", () =>
  FastCheck.assert(
    FastCheck.property(FastCheck.uuid(), FastCheck.uuid(), (id, suffix) => {
      const diagnostics = {
        codex: `Error: thread/resume: thread/resume failed: no rollout found for thread id ${id} (code -32600)`,
        "claude-code": `No conversation found with session ID: ${id}`,
        opencode: "\u001b[91mError: \u001b[0mSession not found",
      }
      for (const provider of ["codex", "claude-code", "opencode"] as const) {
        const message = diagnostics[provider]
        expect(missingSession(provider, message, id)).toBe(true)
        expect(missingSession(provider, `Tool failed: ${message}`, id)).toBe(false)
        if (provider !== "opencode") {
          expect(missingSession(provider, message.replace(id, id + suffix), id)).toBe(false)
        }
      }
    }),
    { seed: 292 },
  ))

it("rejects an oversized event even when the entire line arrives in a single read", async () => {
  const stream = events(
    [
      { type: "text", part: { text: "Earlier answer" } },
      { type: "tool_use", output: "x".repeat(1_048_576) },
      { type: "step_finish" },
    ],
    2 * 1_048_576,
  )
  await expect(readOutput("opencode", stream)).rejects.toThrow(/exceeded 1 MiB/)
})

it("requires a complete response after the last lost event in every two-event suffix", async () => {
  const alphabet = ["answer", "empty", "discarded", "tool"] as const
  for (const provider of ["codex", "opencode"] as const) {
    const response = (text: string) =>
      provider === "codex"
        ? { type: "item.completed", item: { type: "agent_message", text } }
        : { type: "text", part: { text } }
    const event = {
      answer: response("new answer"),
      empty: response(""),
      discarded: response("x".repeat(1_048_577)),
      tool: { type: "tool_result", content: "tool output" },
    }
    for (const first of alphabet) {
      for (const second of alphabet) {
        const suffix = [first, second]
        const stream = events([response("old answer"), ...suffix.map((kind) => event[kind])], 4093)
        const result = readOutput(provider, stream)
        const lastAnswer = suffix.lastIndexOf("answer")
        if (suffix.lastIndexOf("discarded") > lastAnswer)
          await expect(result).rejects.toThrow(/exceeded 1 MiB/)
        else
          await expect(result).resolves.toEqual({
            result: lastAnswer < 0 ? "old answer" : "new answer",
          })
      }
    }
  }
})
