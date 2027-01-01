import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { providerFixture, runIn } from "./test-fixtures.ts"

afterEach(() => {
  vi.unstubAllEnvs()
})

it("resumes an OpenCode session only in the directory that created it", async () => {
  // Real OpenCode keeps working in the session's own directory and never exits.
  const directory = await providerFixture(
    "opencode",
    `
    if (process.argv.includes("list")) {
      const fs = require("node:fs")
      if (fs.existsSync("unsupported-list")) {
        const content = fs.readFileSync("unsupported-list", "utf8")
        console.log(content)
        if (content.startsWith("partial")) {
          console.error("Upgrade OpenCode.")
          process.exitCode = 2
        }
        return
      }
      console.log(JSON.stringify([
        { id: "here", directory: process.cwd() },
        { id: "elsewhere", directory: "/elsewhere" },
      ]))
    } else {
      const session = process.argv.includes("--session")
        ? process.argv[process.argv.indexOf("--session") + 1]
        : undefined
      const text = session === undefined ? "Started" : "Resumed " + session
      console.log(JSON.stringify({ type: "text", sessionID: session ?? "new", part: { text } }))
    }
  `,
  )
  const turn = (sessionId: string) => runIn("opencode", directory, { sessionId })

  await expect(turn("here")).resolves.toEqual({ result: "Resumed here", sessionId: "here" })
  const moved = await turn("elsewhere")
  expect(moved.sessionId).toBe("new")
  expect(moved.result).toMatch(/^Started\n\n\[Started a new opencode session: /)
  const list = join(directory, "unsupported-list")
  await writeFile(list, '{"message":"Format changed"}')
  await expect(turn("here")).rejects.toThrow("OpenCode returned an invalid session list")
  await writeFile(list, "private session title")
  await expect(turn("here")).rejects.toMatchObject({
    message: "Provider returned invalid JSON. Check the CLI on the worker.",
  })
  await writeFile(list, "partial private session list")
  await expect(turn("here")).rejects.toMatchObject({
    message: "Upgrade OpenCode.\nopencode session list exited with status 2",
  })
})

it("validates the workspace before launching OpenCode's session lookup", async () => {
  const directory = await providerFixture(
    "opencode",
    `require("node:fs").writeFileSync("opencode-started", ""); console.log("[]")`,
  )
  await expect(
    runIn("opencode", directory, {
      sessionId: "here",
      beforeSpawn: async () => {
        throw new Error("Workspace changed before provider startup")
      },
    }),
  ).rejects.toThrow("Workspace changed before provider startup")
  await expect(readFile(join(directory, "opencode-started"))).rejects.toMatchObject({
    code: "ENOENT",
  })
})

const runWithEvents = async (events: ReadonlyArray<unknown>) => {
  const directory = await providerFixture(
    "opencode",
    `require("node:fs").createReadStream(require("node:path").join(__dirname, "events.ndjson")).pipe(process.stdout)`,
  )
  await writeFile(
    join(directory, "events.ndjson"),
    events.map((event) => JSON.stringify(event)).join("\n"),
  )
  return runIn("opencode", directory)
}

const openCodeText = (messageId: string, partId: string, content: string) => ({
  type: "text",
  timestamp: 1,
  sessionID: "ses_fixture",
  part: {
    id: partId,
    messageID: messageId,
    sessionID: "ses_fixture",
    type: "text",
    text: content,
    time: { start: 1, end: 2 },
  },
})

it("keeps the last OpenCode response when legacy text events omit part identities", async () => {
  await expect(
    runWithEvents([
      { type: "text", sessionID: "ses_legacy", part: { text: "Checking the request." } },
      { type: "text", part: { text: "The final answer." } },
    ]),
  ).resolves.toEqual({ result: "The final answer.", sessionId: "ses_legacy" })
})

it.each([
  { limit: "result", partCharacters: 32_768, laterMessage: false },
  { limit: "result", partCharacters: 32_768, laterMessage: true },
  { limit: "buffer", partCharacters: 262_144, laterMessage: false },
  { limit: "buffer", partCharacters: 262_144, laterMessage: true },
])(
  "bounds combined OpenCode $limit bytes, later final message=$laterMessage",
  async ({ limit, partCharacters, laterMessage }) => {
    const result = runWithEvents([
      openCodeText("msg_large", "prt_first", "é".repeat(partCharacters)),
      openCodeText("msg_large", "prt_second", "é".repeat(partCharacters + 1)),
      ...(laterMessage ? [openCodeText("msg_final", "prt_final", "The final answer.")] : []),
    ])
    if (laterMessage) {
      await expect(result).resolves.toEqual({
        result: "The final answer.",
        sessionId: "ses_fixture",
      })
      return
    }
    await expect(result).rejects.toMatchObject({
      _tag: "CohallProvider.RunError",
      message:
        limit === "buffer" ? "OpenCode message exceeded 1 MiB" : "Provider result exceeded 128 KiB",
    })
  },
)

it("replaces an OpenCode part that brings the final message back within its byte budget", async () => {
  const first = "é".repeat(32_768)
  const second = `${"é".repeat(32_767)}x`
  await expect(
    runWithEvents([
      openCodeText("msg_final", "prt_first", first),
      openCodeText("msg_final", "prt_second", `${second}x`),
      openCodeText("msg_final", "prt_second", second),
    ]),
  ).resolves.toEqual({ result: `${first}\n${second}`, sessionId: "ses_fixture" })
})

it("bounds retained OpenCode part identities after their text is replaced with empty content", async () => {
  const first = "a".repeat(524_288)
  const second = "b".repeat(524_288)
  await expect(
    runWithEvents([
      openCodeText("msg_final", first, "Obsolete text."),
      openCodeText("msg_final", first, ""),
      openCodeText("msg_final", second, "The answer."),
    ]),
  ).rejects.toMatchObject({
    _tag: "CohallProvider.RunError",
    message: "OpenCode message exceeded 1 MiB",
  })
})

it("rejects a partial identified OpenCode answer after a discarded event in its message", async () => {
  await expect(
    runWithEvents([
      {
        type: "step_start",
        sessionID: "ses_fixture",
        part: { id: "prt_step", messageID: "msg_final", type: "step-start" },
      },
      openCodeText("msg_final", "prt_first", "The request failed."),
      openCodeText("msg_final", "prt_large", "x".repeat(1_126_400)),
      openCodeText("msg_final", "prt_last", "Retry it."),
    ]),
  ).rejects.toMatchObject({
    _tag: "CohallProvider.RunError",
    message: "Provider JSON event exceeded 1 MiB without a later text response",
  })
})

it("recovers an identified OpenCode answer when a new message starts after a discarded event", async () => {
  await expect(
    runWithEvents([
      openCodeText("msg_commentary", "prt_commentary", "Checking the request."),
      { type: "tool_use", part: { output: "x".repeat(1_126_400) } },
      {
        type: "step_start",
        sessionID: "ses_fixture",
        part: { id: "prt_step", messageID: "msg_final", type: "step-start" },
      },
      openCodeText("msg_final", "prt_first", "The request failed."),
      openCodeText("msg_final", "prt_second", "Add accountId before retrying."),
    ]),
  ).resolves.toEqual({
    result: "The request failed.\nAdd accountId before retrying.",
    sessionId: "ses_fixture",
  })
})

const openCodeStep = (
  type: "step_start" | "step_finish",
  messageId: string,
  reason?: "tool-calls",
) => ({
  type,
  sessionID: "ses_fixture",
  part: { id: `prt_${type}_${messageId}`, messageID: messageId, reason },
})

it("keeps OpenCode's answer when its last step ends without text", async () => {
  await expect(
    runWithEvents([
      openCodeStep("step_start", "msg_answer"),
      openCodeText("msg_answer", "prt_answer", "Fixed the failing test."),
      { type: "tool_use", sessionID: "ses_fixture", part: { messageID: "msg_answer" } },
      openCodeStep("step_finish", "msg_answer"),
      openCodeStep("step_start", "msg_empty"),
      openCodeStep("step_finish", "msg_empty"),
    ]),
  ).resolves.toEqual({ result: "Fixed the failing test.", sessionId: "ses_fixture" })
})

it("fails a cut-off OpenCode answer and keeps the session for a follow-up", async () => {
  const partial = [
    openCodeStep("step_start", "msg_partial"),
    openCodeText("msg_partial", "prt_partial", "The test failed because"),
    {
      type: "step_finish",
      sessionID: "ses_fixture",
      part: { messageID: "msg_partial", reason: "length" },
    },
  ]
  await expect(runWithEvents(partial)).rejects.toMatchObject({
    message: expect.stringMatching(/output limit/),
    sessionId: "ses_fixture",
  })
  await expect(
    runWithEvents([
      ...partial,
      openCodeStep("step_start", "msg_empty"),
      openCodeStep("step_finish", "msg_empty"),
    ]),
  ).rejects.toMatchObject({ _tag: "CohallProvider.RunError" })
  await expect(
    runWithEvents([
      ...partial,
      openCodeStep("step_start", "msg_answer"),
      openCodeText("msg_answer", "prt_answer", "The test fixture was missing."),
      openCodeStep("step_finish", "msg_answer"),
    ]),
  ).resolves.toEqual({ result: "The test fixture was missing.", sessionId: "ses_fixture" })
})

it("fails an OpenCode task abandoned at a refused tool call instead of returning its narration", async () => {
  const refusal = "The user rejected permission to use this specific tool call."
  const narration = [
    openCodeStep("step_start", "msg_narration"),
    openCodeText("msg_narration", "prt_narration", "I will check the config file."),
    {
      type: "tool_use",
      sessionID: "ses_fixture",
      part: {
        messageID: "msg_narration",
        tool: "read",
        state: { status: "error", error: refusal },
      },
    },
    {
      type: "step_finish",
      sessionID: "ses_fixture",
      part: { messageID: "msg_narration", reason: "tool-calls" },
    },
  ]
  await expect(runWithEvents(narration)).rejects.toMatchObject({
    _tag: "CohallProvider.RunError",
    message: `OpenCode stopped before finishing the task. read: ${refusal}`,
  })
  await expect(
    runWithEvents([
      ...narration,
      openCodeStep("step_start", "msg_answer"),
      openCodeText("msg_answer", "prt_answer", "The defaults are"),
    ]),
  ).rejects.toMatchObject({ message: "OpenCode stopped before finishing the task" })
  await expect(
    runWithEvents([
      ...narration,
      openCodeStep("step_start", "msg_answer"),
      openCodeText("msg_answer", "prt_answer", "Used the defaults instead."),
      openCodeStep("step_finish", "msg_answer"),
    ]),
  ).resolves.toEqual({ result: "Used the defaults instead.", sessionId: "ses_fixture" })
})

it("reports why OpenCode crashed after a tool call rather than that it stopped", async () => {
  const directory = await providerFixture(
    "opencode",
    `
    console.log(JSON.stringify({ type: "step_finish", part: { reason: "tool-calls" } }))
    console.error("Database is locked")
    process.exitCode = 1
  `,
  )
  await expect(runIn("opencode", directory)).rejects.toMatchObject({
    message: "Database is locked\nopencode exited with status 1",
  })
})

it("does not fall back to an incomplete OpenCode answer when the last step has no text", async () => {
  await expect(
    runWithEvents([
      openCodeStep("step_start", "msg_large"),
      openCodeText("msg_large", "prt_first", "The request failed."),
      openCodeText("msg_large", "prt_large", "x".repeat(1_126_400)),
      openCodeStep("step_start", "msg_empty"),
      openCodeStep("step_finish", "msg_empty"),
    ]),
  ).rejects.toMatchObject({
    _tag: "CohallProvider.RunError",
    message: "Provider JSON event exceeded 1 MiB without a later text response",
  })
})

const openCodeOverflow = {
  type: "error",
  sessionID: "ses_fixture",
  error: { name: "ContextOverflowError", data: { message: "The prompt is too long." } },
}

const compacted = [
  openCodeStep("step_start", "msg_summary"),
  openCodeText("msg_summary", "prt_summary", "Summary of the session."),
  openCodeStep("step_finish", "msg_summary"),
  {
    type: "text",
    part: { id: "prt_continue", messageID: "msg_continue", synthetic: true, text: "Continue." },
  },
]

it.each([
  {
    name: "returns the answer OpenCode gives after compacting a full context",
    after: [
      openCodeText("msg_full", "prt_partial", "Reading the"),
      ...compacted,
      openCodeStep("step_start", "msg_answer"),
      openCodeText("msg_answer", "prt_answer", "Fixed the failing test."),
      openCodeStep("step_finish", "msg_answer"),
      openCodeStep("step_start", "msg_empty"),
      openCodeStep("step_finish", "msg_empty"),
    ],
    stderr: "mise WARN using the default environment",
    expected: {
      status: "fulfilled",
      value: { result: "Fixed the failing test.", sessionId: "ses_fixture" },
    },
  },
  {
    name: "keeps the resumed answer when OpenCode emits no step finishes",
    after: [
      openCodeStep("step_start", "msg_summary"),
      openCodeText("msg_summary", "prt_summary", "Summary of the session."),
      openCodeStep("step_start", "msg_answer"),
      openCodeText("msg_answer", "prt_answer", "Done."),
    ],
    expected: { status: "fulfilled", value: { result: "Done.", sessionId: "ses_fixture" } },
  },
  {
    name: "rejects a truncated answer even without a diagnostic",
    after: [
      ...compacted,
      openCodeStep("step_start", "msg_answer"),
      openCodeText("msg_answer", "prt_answer", "Checking the"),
    ],
    expected: {
      status: "rejected",
      reason: { message: expect.stringMatching(/without an answer/), exitCode: 1 },
    },
  },
  {
    name: "does not return the compaction summary or continuation prompt as the answer",
    after: [...compacted, openCodeStep("step_start", "msg_answer")],
    expected: {
      status: "rejected",
      reason: { message: expect.stringMatching(/without an answer/), exitCode: 1 },
    },
  },
  {
    name: "reports an OpenCode failure after compaction even when it printed partial text",
    after: [
      ...compacted,
      openCodeStep("step_start", "msg_answer"),
      openCodeText("msg_answer", "prt_answer", "Checking the"),
    ],
    stderr: "Connection reset",
    expected: {
      status: "rejected",
      reason: { message: "Connection reset\nopencode exited with status 1", exitCode: 1 },
    },
  },
  {
    name: "reports a full context that OpenCode could not compact",
    after: [
      openCodeText("msg_full", "prt_partial", "Reading the"),
      openCodeStep("step_start", "msg_summary"),
      openCodeOverflow,
    ],
    expected: {
      status: "rejected",
      reason: { message: "OpenCode ContextOverflowError: The prompt is too long." },
    },
  },
])("$name", async ({ after, expected, stderr = "" }) => {
  const events = [openCodeStep("step_start", "msg_full"), openCodeOverflow, ...after]
  // OpenCode 1.19 exits with status 1 after any reported error, even one it recovered from.
  const directory = await providerFixture(
    "opencode",
    `for (const event of ${JSON.stringify(events)}) console.log(JSON.stringify(event))
process.stderr.write(${JSON.stringify(stderr)})
process.exitCode = 1`,
  )
  const [outcome] = await Promise.allSettled([runIn("opencode", directory)])
  if (expected.status === "fulfilled") expect(outcome).toEqual(expected)
  else expect(outcome).toMatchObject(expected)
})

const openCodeStreamError = (small: boolean, error: string) =>
  `timestamp=2027-01-01T00:26:43.790Z level=ERROR run=3293abc4 message="stream error" providerID=opencode modelID=big-pickle session.id=ses_fixture small=${small} agent=build mode=primary error.error=${JSON.stringify(error)}\n`

it("fails as soon as OpenCode starts waiting for a usage limit to reset", async () => {
  const log = openCodeStreamError(false, "AI_APICallError: Free usage limit reached. Try later.")
  const directory = await providerFixture(
    "opencode",
    `if (process.env.OPENCODE_PRINT_LOGS === "1") process.stderr.write(${JSON.stringify(log)})
setInterval(() => {}, 1_000)`,
  )
  await expect(runIn("opencode", directory)).rejects.toMatchObject({
    _tag: "CohallProvider.RunError",
    message: "OpenCode: Free usage limit reached. Try later.",
  })
})

it("keeps working through OpenCode errors that it can recover from", async () => {
  const logs =
    openCodeStreamError(true, "AI_RetryError: Free usage limit reached.") +
    openCodeStreamError(false, "AI_APICallError: Overloaded")
  const directory = await providerFixture(
    "opencode",
    `process.stderr.write(${JSON.stringify(logs)})
console.log(JSON.stringify(${JSON.stringify(openCodeText("msg_answer", "prt_answer", "Done."))}))`,
  )
  await expect(runIn("opencode", directory)).resolves.toMatchObject({ result: "Done." })
})

it("leaves OpenCode's log out of the error it reports", async () => {
  const log = "timestamp=2027-01-01T00:29:18.801Z level=INFO run=b486bdc9 message=loading\n"
  const directory = await providerFixture(
    "opencode",
    `process.stderr.write(${JSON.stringify(log)})
process.stderr.write("Error: Model not found\\n")
process.stderr.write(${JSON.stringify(log)})
process.exitCode = 1`,
  )
  await expect(runIn("opencode", directory)).rejects.toMatchObject({
    message: "Error: Model not found\nopencode exited with status 1",
  })
})

it("lets OpenCode carry on after it refuses an action nobody can approve", async () => {
  const refused = {
    type: "tool_use",
    sessionID: "ses_fixture",
    part: {
      messageID: "msg_tool",
      tool: "bash",
      state: { status: "error", error: "The user rejected permission" },
    },
  }
  const directory = await providerFixture(
    "opencode",
    `const print = (event) => console.log(JSON.stringify(event))
print(${JSON.stringify(openCodeStep("step_start", "msg_tool"))})
print(${JSON.stringify(refused)})
print(${JSON.stringify(openCodeStep("step_finish", "msg_tool", "tool-calls"))})
if (!JSON.parse(process.env.OPENCODE_CONFIG_CONTENT ?? "{}").experimental?.continue_loop_on_deny) return
print(${JSON.stringify(openCodeStep("step_start", "msg_answer"))})
print(${JSON.stringify(openCodeText("msg_answer", "prt_answer", "Found it another way."))})
print(${JSON.stringify(openCodeStep("step_finish", "msg_answer"))})`,
  )
  await expect(runIn("opencode", directory)).resolves.toMatchObject({
    result: "Found it another way.",
  })
  vi.stubEnv("OPENCODE_CONFIG_CONTENT", "{}")
  await expect(runIn("opencode", directory)).rejects.toThrow("The user rejected permission")
})
