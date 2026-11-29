import { Effect } from "effect"
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { delimiter, dirname, join, relative } from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { findExecutable, run, type CliProvider } from "./index.ts"

const directories: Array<string> = []
const originalPath = process.env.PATH

afterEach(async () => {
  vi.unstubAllEnvs()
  process.env.PATH = originalPath
  delete process.env.PROVIDER_CHILD_PID
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

const waitFor = async <A>(read: () => Promise<A | undefined>): Promise<A> => {
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    const value = await read()
    if (value !== undefined) {
      return value
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error("Timed out waiting for provider fixture")
}

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const providerFixture = async (command: string, script: string): Promise<string> => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "cohall-provider-")))
  directories.push(directory)
  await writeFile(
    join(directory, command),
    `#!${process.execPath}
process.stdin.resume()
process.stdin.on("end", () => {
${script}
})
`,
    { mode: 0o755 },
  )
  process.env.PATH = directory
  return directory
}

it.skipIf(process.platform === "win32").each([
  ["claude-code", "", 1, "Not logged in.", "Not logged in."],
  ["claude-code", "not JSON", 1, "Not logged in.", "Not logged in."],
  ["claude-code", "{}", 0, "", "Claude Code returned JSON without a result"],
  ["claude-code", '{"is_error":true,"result":"Not logged in."}', 1, "", "Not logged in."],
  ["claude-code", '{"is_error":true,"result":"Turn limit reached."}', 0, "", "Turn limit reached."],
  [
    "claude-code",
    '{"is_error":true,"result":"There is an issue with the selected model."}',
    1,
    '[claude-code:unrecognized_model] {"model":"missing"}',
    "There is an issue with the selected model.",
  ],
  [
    "claude-code",
    '{"is_error":true,"errors":["First error","Second error"]}',
    2,
    "",
    "First error\nSecond error",
  ],
  ["opencode", "", 2, "Authentication failed.", "Authentication failed."],
  ["codex", "not JSON", 2, "Authentication failed.", "Authentication failed."],
] as const)(
  "preserves %s failures for stdout %j and status %i",
  async (provider, stdout, exitCode, stderr, message) => {
    const directory = await providerFixture(
      provider === "claude-code" ? "claude" : provider,
      `
    process.stdout.write(${JSON.stringify(stdout)})
    process.stderr.write(${JSON.stringify(stderr)})
    process.exitCode = ${exitCode}
  `,
    )
    await expect(
      Effect.runPromise(run({ provider, threadId: "test", prompt: "test", cwd: directory })),
    ).rejects.toMatchObject({
      _tag: "CohallProvider.RunError",
      message,
      ...(exitCode === 0 ? {} : { exitCode }),
    })
  },
)

it.skipIf(process.platform === "win32")(
  "accepts a Claude Code result that lists large denied file writes",
  async () => {
    const directory = await providerFixture(
      "claude",
      `
    const denial = { tool_name: "Write", tool_input: { file_path: "out.txt", content: "x".repeat(400_000) } }
    process.stdout.write(JSON.stringify({
      result: "Could not write the reports.",
      session_id: "session",
      permission_denials: [denial, denial, denial],
    }))
  `,
    )
    await expect(
      Effect.runPromise(
        run({ provider: "claude-code", threadId: "test", prompt: "test", cwd: directory }),
      ),
    ).resolves.toEqual({ result: "Could not write the reports.", sessionId: "session" })
  },
)

it.skipIf(process.platform === "win32")(
  "preserves stderr when malformed Codex output forces termination",
  async () => {
    const directory = await providerFixture(
      "codex",
      `
      process.stderr.write("Authentication failed.")
      process.stdout.write("not JSON\\n")
      setInterval(() => {}, 1000)
    `,
    )
    await expect(
      Effect.runPromise(
        run({ provider: "codex", threadId: "test", prompt: "test", cwd: directory }),
      ),
    ).rejects.toMatchObject({
      _tag: "CohallProvider.RunError",
      message: "Authentication failed.",
    })
  },
)

it.skipIf(process.platform === "win32").each([false, true])(
  "preserves a Codex parse failure when the malformed process stays running: %s",
  async (stayRunning) => {
    const directory = await providerFixture(
      "codex",
      `
      process.stdout.write("not JSON\\n")
      if (${stayRunning}) setInterval(() => {}, 1000)
    `,
    )
    await expect(
      Effect.runPromise(
        run({ provider: "codex", threadId: "test", prompt: "test", cwd: directory }),
      ),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/JSON|Unexpected token/),
    })
  },
)

it.skipIf(process.platform === "win32")(
  "preserves structured OpenCode errors on failed exits",
  async () => {
    const directory = await providerFixture(
      "opencode",
      `
    console.log(JSON.stringify({type: "error", error: {name: "ProviderAuthError", data: {message: "Sign in first."}}}))
    process.stderr.write("Command failed.")
    process.exitCode = 2
  `,
    )
    await expect(
      Effect.runPromise(
        run({ provider: "opencode", threadId: "test", prompt: "test", cwd: directory }),
      ),
    ).rejects.toMatchObject({
      message: "OpenCode ProviderAuthError: Sign in first.",
    })
  },
)

it.skipIf(process.platform === "win32")(
  "preserves Codex's structured turn failure instead of its stderr warning",
  async () => {
    const directory = await providerFixture(
      "codex",
      `
    process.stderr.write("Warning: using the default model.")
    console.log(JSON.stringify({type: "turn.failed", error: {message: "Usage limit reached. Try again later."}}))
    process.exitCode = 1
  `,
    )
    await expect(
      Effect.runPromise(
        run({ provider: "codex", threadId: "test", prompt: "test", cwd: directory }),
      ),
    ).rejects.toMatchObject({
      _tag: "CohallProvider.RunError",
      message: "Usage limit reached. Try again later.",
    })
  },
)

it.skipIf(process.platform === "win32")(
  "preserves the Codex answer when a later message is empty",
  async () => {
    const directory = await providerFixture(
      "codex",
      `
    for (const text of ["Done.", ""]) {
      console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text } }))
    }
  `,
    )
    await expect(
      Effect.runPromise(
        run({ provider: "codex", threadId: "test", prompt: "test", cwd: directory }),
      ),
    ).resolves.toEqual({ result: "Done." })
  },
)

it.skipIf(process.platform === "win32").each([
  [
    "claude-code",
    (files: string) => ({
      args: [
        "-p",
        "--output-format",
        "json",
        "--settings",
        '{"verbose":false}',
        "--add-dir",
        files,
      ],
    }),
  ],
  [
    "opencode",
    (files: string) => ({
      permission: JSON.stringify({ external_directory: { [join(files, "*")]: "allow" } }),
    }),
  ],
] as const)("lets %s use task files outside its workspace", async (provider, expected) => {
  const directory = await providerFixture(
    provider === "claude-code" ? "claude" : provider,
    `
    const access = JSON.stringify({ args: process.argv.slice(2), permission: process.env.OPENCODE_PERMISSION })
    console.log(JSON.stringify(${provider === "claude-code"} ? { result: access } : { type: "text", part: { text: access } }))
  `,
  )
  const files = join(directory, "task-files")
  const response = await Effect.runPromise(
    run({ provider, threadId: "test", prompt: "test", cwd: directory, filesDirectory: files }),
  )
  expect(JSON.parse(response.result)).toMatchObject(expected(files))
})

it.skipIf(process.platform === "win32")(
  "reads Claude Code results when verbose output is enabled in its settings",
  async () => {
    // Claude Code prints its whole transcript as an array unless a higher setting disables verbose.
    const directory = await providerFixture(
      "claude",
      `
    const flag = process.argv.indexOf("--settings")
    const verbose = flag === -1 || JSON.parse(process.argv[flag + 1]).verbose !== false
    const result = { type: "result", result: "Done.", session_id: "session" }
    console.log(JSON.stringify(verbose ? [{ type: "system", subtype: "init" }, result] : result))
  `,
    )
    await expect(
      Effect.runPromise(
        run({ provider: "claude-code", threadId: "test", prompt: "test", cwd: directory }),
      ),
    ).resolves.toEqual({ result: "Done.", sessionId: "session" })
  },
)

// Each CLI's real output for `resume` of a session it no longer has.
it.skipIf(process.platform === "win32").each([
  [
    "codex",
    "Error: thread/resume: thread/resume failed: no rollout found for thread id gone (code -32600)",
    { type: "thread.started", thread_id: "new" },
    { type: "item.completed", item: { type: "agent_message", text: "Done." } },
  ],
  [
    "claude-code",
    "No conversation found with session ID: gone",
    { result: "Done.", session_id: "new" },
  ],
  [
    "opencode",
    "\u001b[91m\u001b[1mError: \u001b[0mSession not found",
    { type: "text", sessionID: "new", part: { text: "Done." } },
  ],
] as const)(
  "starts a new %s session when the thread's saved session no longer exists",
  async (provider, missing, ...events) => {
    const directory = await providerFixture(
      provider === "claude-code" ? "claude" : provider,
      `
    if (process.argv.includes("gone")) {
      process.stderr.write(${JSON.stringify(missing)})
      process.exit(1)
    }
    for (const event of ${JSON.stringify(events)}) console.log(JSON.stringify(event))
  `,
    )
    const turn = await Effect.runPromise(
      run({ provider, threadId: "test", prompt: "test", cwd: directory, sessionId: "gone" }),
    )
    expect(turn.sessionId).toBe("new")
    expect(turn.result).toMatch(
      /^Done\.\n\n\[Started a new \w+ session: .+ did not see earlier turns\.\]$/,
    )
  },
)

it.skipIf(process.platform === "win32").each([
  { scenario: "multibyte text", answer: "界".repeat(43_690) + "ab" },
  // The previous character-count slice ended between the two surrogates.
  {
    scenario: "a split surrogate pair",
    answer: "a".repeat(130_916) + "\u{1F30D}" + "b".repeat(152),
  },
])("keeps recovered Codex results within 128 KiB with $scenario", async ({ answer }) => {
  const directory = await providerFixture(
    "codex",
    `
    if (process.argv.includes("gone")) {
      process.stderr.write("Error: no rollout found for thread id gone")
      process.exit(1)
    }
    console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: ${JSON.stringify(answer)} } }))
  `,
  )
  const { result } = await Effect.runPromise(
    run({ provider: "codex", threadId: "test", prompt: "test", cwd: directory, sessionId: "gone" }),
  )
  const noticeStart = result.indexOf("\n\n[Started a new codex session:")
  expect(noticeStart).toBeGreaterThan(0)
  const prefix = result.slice(0, noticeStart)
  expect(prefix.isWellFormed()).toBe(true)
  expect(answer.startsWith(prefix)).toBe(true)
  expect(Buffer.byteLength(result)).toBeLessThanOrEqual(128 * 1024)
})

it.skipIf(process.platform === "win32")(
  "does not retry a Codex turn that already started",
  async () => {
    const message = "Tool failed: no rollout found for thread id gone"
    const directory = await providerFixture(
      "codex",
      `
    if (process.argv.includes("gone")) {
      console.log(JSON.stringify({ type: "thread.started", thread_id: "gone" }))
      console.log(JSON.stringify({ type: "turn.failed", error: { message: ${JSON.stringify(message)} } }))
      process.exitCode = 1
    } else {
      console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Ran again" } }))
    }
  `,
    )
    await expect(
      Effect.runPromise(
        run({
          provider: "codex",
          threadId: "test",
          prompt: "test",
          cwd: directory,
          sessionId: "gone",
        }),
      ),
    ).rejects.toMatchObject({ message })
  },
)

it.skipIf(process.platform === "win32")(
  "resumes an OpenCode session only in the directory that created it",
  async () => {
    // Real OpenCode keeps working in the session's own directory and never exits.
    const directory = await providerFixture(
      "opencode",
      `
    if (process.argv.includes("list")) {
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
    const turn = (sessionId: string) =>
      Effect.runPromise(
        run({ provider: "opencode", threadId: "test", prompt: "test", cwd: directory, sessionId }),
      )

    await expect(turn("here")).resolves.toEqual({ result: "Resumed here", sessionId: "here" })
    const moved = await turn("elsewhere")
    expect(moved.sessionId).toBe("new")
    expect(moved.result).toMatch(/^Started\n\n\[Started a new opencode session: /)
  },
)

const runWithEvents = async (provider: CliProvider, events: ReadonlyArray<unknown>) => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-provider-events-"))
  directories.push(directory)
  const program = `require("node:fs").createReadStream(require("node:path").join(__dirname, "events.ndjson")).pipe(process.stdout)`
  if (process.platform === "win32") {
    await writeFile(join(directory, "provider.cjs"), program)
    await writeFile(
      join(directory, `${provider}.cmd`),
      `@ECHO off\r\n"${process.execPath}" "%~dp0provider.cjs"\r\n`,
    )
  } else {
    await writeFile(join(directory, provider), `#!${process.execPath}\n${program}\n`, {
      mode: 0o755,
    })
  }
  await writeFile(
    join(directory, "events.ndjson"),
    events.map((event) => JSON.stringify(event)).join("\n"),
  )
  process.env.PATH = directory
  return Effect.runPromise(run({ provider, threadId: "test", prompt: "test", cwd: directory }))
}

it("accepts a successful Codex turn after a recoverable stream error", async () => {
  await expect(
    runWithEvents("codex", [
      { type: "error", message: "Reconnecting... 1/5" },
      { type: "item.completed", item: { type: "agent_message", text: "Finished after retrying." } },
      {
        type: "turn.completed",
        usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 5 },
      },
    ]),
  ).resolves.toEqual({ result: "Finished after retrying." })
})

it("skips directories shadowing executable files, including Windows shims", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-provider-discovery-"))
  directories.push(directory)
  const shadow = join(directory, "shadow")
  const bin = join(directory, "bin")
  const name = process.platform === "win32" ? "codex.cmd" : "codex"
  await mkdir(join(shadow, name), { recursive: true })
  await mkdir(bin)
  const executable = join(bin, name)
  await writeFile(executable, "", { mode: 0o755 })
  process.env.PATH = `${shadow}${delimiter}${bin}`
  if (process.platform === "win32") vi.stubEnv("PATHEXT", ".CMD")

  expect(findExecutable(join(shadow, name))).toBeUndefined()
  expect(findExecutable("codex")).toBe(executable)
})

it("runs providers from relative PATH entries in another workspace, including Windows shims", async () => {
  const directory = await mkdtemp(join(dirname(process.cwd()), ".cohall-provider-relative-"))
  directories.push(directory)
  const bin = join(directory, "bin")
  const workspace = join(directory, "workspace")
  await mkdir(bin)
  await mkdir(workspace)
  const helper = `process.stdout.write("helper-ok")`
  const program = `process.stdin.resume()
process.stdin.on("end", () => {
  const result = require("node:child_process").spawnSync("cohall-provider-helper", [], {
    encoding: "utf8",
    shell: process.platform === "win32"
  })
  if (result.error || result.status !== 0) {
    console.error(result.error?.message || result.stderr)
    process.exit(1)
  }
  console.log(JSON.stringify({
    type: "item.completed",
    item: { type: "agent_message", text: JSON.stringify({ cwd: process.cwd(), helper: result.stdout }) }
  }))
})`
  if (process.platform === "win32") {
    vi.stubEnv("PATHEXT", ".CMD")
    await writeFile(join(bin, "provider.cjs"), program)
    await writeFile(
      join(bin, "codex.cmd"),
      `@ECHO off\r\n"${process.execPath}" "%~dp0provider.cjs"\r\n`,
    )
    await writeFile(join(bin, "helper.cjs"), helper)
    await writeFile(
      join(bin, "cohall-provider-helper.cmd"),
      `@ECHO off\r\n"${process.execPath}" "%~dp0helper.cjs"\r\n`,
    )
  } else {
    await writeFile(join(bin, "codex"), `#!${process.execPath}\n${program}\n`, { mode: 0o755 })
    await writeFile(join(bin, "cohall-provider-helper"), `#!${process.execPath}\n${helper}\n`, {
      mode: 0o755,
    })
  }
  process.env.PATH = relative(process.cwd(), bin)

  await expect(
    Effect.runPromise(run({ provider: "codex", threadId: "test", prompt: "test", cwd: workspace })),
  ).resolves.toEqual({ result: JSON.stringify({ cwd: workspace, helper: "helper-ok" }) })
})

it.skipIf(process.platform === "win32")(
  "keeps a relative Cohall configuration usable after changing workspaces",
  async () => {
    const directory = await providerFixture(
      "codex",
      `
      const result = require("node:fs").readFileSync(process.env.COHALL_CONFIG, "utf8")
      console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: result } }))
    `,
    )
    const configDirectory = await mkdtemp(join(process.cwd(), ".cohall-provider-config-"))
    directories.push(configDirectory)
    const config = join(configDirectory, "config.json")
    await writeFile(config, "The worker's selected configuration")
    vi.stubEnv("COHALL_CONFIG", relative(process.cwd(), config))

    await expect(
      Effect.runPromise(
        run({ provider: "codex", threadId: "test", prompt: "test", cwd: directory }),
      ),
    ).resolves.toEqual({ result: "The worker's selected configuration" })
  },
)

it.skipIf(process.platform === "win32")(
  "runs OpenCode in the task workspace when the worker was started from another directory",
  async () => {
    // Like OpenCode itself, the fixture works in $PWD when it is set.
    const directory = await providerFixture(
      "opencode",
      `console.log(JSON.stringify({ type: "text", part: { text: process.env.PWD ?? process.cwd() } }))`,
    )
    vi.stubEnv("PWD", tmpdir())

    await expect(
      Effect.runPromise(
        run({ provider: "opencode", threadId: "test", prompt: "test", cwd: directory }),
      ),
    ).resolves.toEqual({ result: directory })
  },
)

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

it("keeps distinct OpenCode answer parts from the final message and replaces repeated updates", async () => {
  await expect(
    runWithEvents("opencode", [
      openCodeText("msg_commentary", "prt_commentary", "Checking the request."),
      openCodeText("msg_final", "prt_first", "The request failed."),
      openCodeText("msg_final", "prt_removed", "Outdated diagnosis."),
      openCodeText("msg_final", "prt_second", "Add accountId before retrying."),
      openCodeText("msg_final", "prt_first", "The request is missing its account ID."),
      openCodeText("msg_final", "prt_removed", ""),
      { type: "step_finish", sessionID: "ses_fixture", part: { reason: "stop" } },
    ]),
  ).resolves.toEqual({
    result: "The request is missing its account ID.\nAdd accountId before retrying.",
    sessionId: "ses_fixture",
  })
})

it("keeps the last OpenCode response when legacy text events omit part identities", async () => {
  await expect(
    runWithEvents("opencode", [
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
    const result = runWithEvents("opencode", [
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
    runWithEvents("opencode", [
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
    runWithEvents("opencode", [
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
    runWithEvents("opencode", [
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
    runWithEvents("opencode", [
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

for (const provider of ["codex", "opencode"] as const) {
  const response = (text: string) =>
    provider === "codex"
      ? { type: "item.completed", item: { type: "agent_message", text } }
      : { type: "text", part: { text } }

  it.each([undefined, "earlier answer"])(
    `${provider} rejects a discarded final answer after %s`,
    async (earlier) => {
      await expect(
        runWithEvents(provider, [
          ...(earlier === undefined ? [] : [response(earlier)]),
          response("x".repeat(1_126_400)),
        ]),
      ).rejects.toMatchObject({
        _tag: "CohallProvider.RunError",
        message: "Provider JSON event exceeded 1 MiB without a later text response",
      })
    },
  )

  it(`${provider} accepts a later answer after an oversized tool event`, async () => {
    await expect(
      runWithEvents(provider, [
        response("earlier answer"),
        { type: "tool_result", content: "x".repeat(1_126_400) },
        response("final answer"),
      ]),
    ).resolves.toMatchObject({ result: "final answer" })
  })

  it(`${provider} rejects a discarded answer followed only by tool output`, async () => {
    await expect(
      runWithEvents(provider, [
        response("x".repeat(1_126_400)),
        { type: "tool_result", content: "tool output" },
      ]),
    ).rejects.toMatchObject({
      _tag: "CohallProvider.RunError",
      message: "Provider JSON event exceeded 1 MiB without a later text response",
    })
  })
}

// OpenCode runs shell commands in their own session, outside the provider's process group.
it.skipIf(process.platform === "win32").each([false, true])(
  "cancellation waits for the provider process tree to terminate (detached child: %s)",
  async (detached) => {
    const directory = await mkdtemp(join(tmpdir(), "cohall-provider-tree-"))
    directories.push(directory)
    const childPidPath = join(directory, "child.pid")
    const executable = join(directory, "codex")
    await writeFile(
      executable,
      `#!${process.execPath}
const { spawn } = require("node:child_process")
const { writeFileSync } = require("node:fs")
process.on("SIGTERM", () => setTimeout(() => process.exit(0), 100))
const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", detached: ${detached} })
writeFileSync(process.env.PROVIDER_CHILD_PID, JSON.stringify({ parent: process.pid, child: child.pid }))
setInterval(() => {}, 1000)
`,
    )
    await chmod(executable, 0o755)
    process.env.PATH = directory
    process.env.PROVIDER_CHILD_PID = childPidPath

    const controller = new AbortController()
    const running = Effect.runPromise(
      run({ provider: "codex", threadId: "test", prompt: "test", cwd: directory }),
      { signal: controller.signal },
    ).catch(() => undefined)
    const pids = await waitFor(() =>
      readFile(childPidPath, "utf8")
        .then((value) => JSON.parse(value) as { parent: number; child: number })
        .catch(() => undefined),
    )
    expect(isRunning(pids.child)).toBe(true)
    controller.abort()
    await running
    expect(isRunning(pids.parent)).toBe(false)
    expect(isRunning(pids.child)).toBe(false)
  },
  10_000,
)

it.skipIf(process.platform === "win32").each([
  {
    provider: "codex",
    diagnostic: "the write error",
    stdout: "",
    stderr: "",
    message: /EPIPE|ECONNRESET/,
  },
  {
    provider: "codex",
    diagnostic: "stderr",
    stdout: "",
    stderr: "Authentication failed. Run codex login.",
    message: "Authentication failed. Run codex login.",
  },
  {
    provider: "codex",
    diagnostic: "the structured turn error",
    stdout: `${JSON.stringify({ type: "turn.failed", error: { message: "Usage limit reached." } })}\n`,
    stderr: "Warning: using the default model.",
    message: "Usage limit reached.",
  },
  {
    provider: "claude-code",
    diagnostic: "the JSON error",
    stdout: JSON.stringify({ is_error: true, result: "Not logged in." }),
    stderr: "",
    message: "Not logged in.",
  },
] as const)(
  "reports a failed $provider prompt write using $diagnostic without crashing the worker",
  async ({ provider, stdout, stderr, message }) => {
    const directory = await mkdtemp(join(tmpdir(), "cohall-provider-input-"))
    directories.push(directory)
    const executable = join(directory, provider === "claude-code" ? "claude" : provider)
    await writeFile(
      executable,
      `#!${process.execPath}
const { closeSync, writeSync } = require("node:fs")
writeSync(2, ${JSON.stringify(stderr)})
writeSync(1, ${JSON.stringify(stdout)})
closeSync(0)
setInterval(() => {}, 1000)
`,
      { mode: 0o755 },
    )
    process.env.PATH = directory

    await expect(
      Effect.runPromise(
        run({ provider, threadId: "test", prompt: "中".repeat(131_072), cwd: directory }),
      ),
    ).rejects.toMatchObject({
      _tag: "CohallProvider.RunError",
      message: expect.stringMatching(message),
    })
  },
)

it.skipIf(process.platform === "win32")(
  "waits for pending preparation before finishing cancellation",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "cohall-provider-preparation-"))
    directories.push(directory)
    await writeFile(join(directory, "codex"), `#!${process.execPath}\nprocess.exit(0)\n`, {
      mode: 0o755,
    })
    process.env.PATH = directory
    const ready = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const controller = new AbortController()
    let settled = false
    const running = Effect.runPromise(
      run({
        provider: "codex",
        threadId: "test",
        prompt: "test",
        cwd: directory,
        beforeSpawn: () => {
          ready.resolve()
          return release.promise
        },
      }),
      { signal: controller.signal },
    )
      .catch(() => undefined)
      .finally(() => {
        settled = true
      })
    await ready.promise
    controller.abort()
    await new Promise<void>((resolve) => setImmediate(resolve))
    const settledBeforeRelease = settled
    release.resolve()
    await running
    expect(settledBeforeRelease).toBe(false)
  },
)

it.skipIf(process.platform !== "win32")(
  "runs Windows provider shims with literal arguments and prompts on stdin",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "cohall provider & args-"))
    directories.push(directory)
    await writeFile(
      join(directory, "codex.cmd"),
      `@ECHO off\r\n"${process.execPath}" "%~dp0provider.cjs" %*\r\n`,
    )
    await writeFile(
      join(directory, "provider.cjs"),
      `let input = ""
process.stdin.setEncoding("utf8")
process.stdin.on("data", (chunk) => input += chunk)
process.stdin.on("end", () => console.log(JSON.stringify({
  type: "item.completed",
  item: {type: "agent_message", text: JSON.stringify({input, args: process.argv.slice(2), hasToken: process.env.COHALL_TOKEN !== undefined})}
})))
`,
    )
    process.env.PATH = directory
    vi.stubEnv("cohall_token", "fixture token")
    expect(Object.keys(process.env)).toContain("cohall_token")
    expect(process.env.COHALL_TOKEN).toBe("fixture token")
    const model = 'model with spaces & echo injected > injected.txt | ^% ! "quoted"'
    const prompt = "Review this literally:\n& echo not-a-command > untouched.txt\nUnicode: café"
    const response = await Effect.runPromise(
      run({ provider: "codex", threadId: "test", prompt, cwd: directory, model }),
    )
    expect(JSON.parse(response.result)).toEqual({
      input: prompt,
      hasToken: false,
      args: [
        "exec",
        "--json",
        "--skip-git-repo-check",
        "-c",
        'approval_policy="never"',
        "--model",
        model,
        "-",
      ],
    })
  },
)
