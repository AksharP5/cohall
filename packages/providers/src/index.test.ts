import { Effect } from "effect"
import * as FastCheck from "fast-check"
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { delimiter, dirname, join, relative } from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import {
  findExecutable,
  run,
  withOmittedFilesNote,
  type CliProvider,
  type RunOptions,
} from "./index.ts"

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

const providerFixture = async (provider: CliProvider, script: string): Promise<string> => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "cohall-provider-")))
  directories.push(directory)
  const command = provider === "claude-code" ? "claude" : provider
  const program = `let input = ""
process.stdin.setEncoding("utf8")
process.stdin.on("data", (chunk) => input += chunk)
process.stdin.on("end", () => {
${script}
})`
  if (process.platform === "win32") {
    await writeFile(join(directory, "provider.cjs"), program)
    await writeFile(
      join(directory, command + ".cmd"),
      `@ECHO off\r\n"${process.execPath}" "%~dp0provider.cjs" %*\r\n`,
    )
  } else {
    await writeFile(
      join(directory, command),
      `#!${process.execPath}
${program}
`,
      { mode: 0o755 },
    )
  }
  process.env.PATH = directory
  return directory
}

const runIn = (
  provider: CliProvider,
  cwd: string,
  options: Partial<Omit<RunOptions, "provider" | "cwd">> = {},
) => Effect.runPromise(run({ provider, threadId: "test", prompt: "test", cwd, ...options }))

it.each([
  ["codex", "", 0, "", "Codex did not confirm completion. Check the workspace before retrying."],
  ["claude-code", "", 1, "Not logged in.", "Not logged in.\nclaude exited with status 1"],
  ["claude-code", "not JSON", 1, "Not logged in.", "Not logged in.\nclaude exited with status 1"],
  [
    "claude-code",
    "private response",
    0,
    "",
    "Provider returned invalid JSON. Check the CLI on the worker.",
  ],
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
  [
    "opencode",
    "",
    2,
    "Authentication failed.",
    "Authentication failed.\nopencode exited with status 2",
  ],
  [
    "codex",
    "",
    101,
    "mise codex@0.159.1 already installed",
    "mise codex@0.159.1 already installed\ncodex exited with status 101",
  ],
  [
    "codex",
    "not JSON",
    2,
    "Authentication failed.",
    "Authentication failed.\ncodex exited with status 2",
  ],
] as const)(
  "preserves %s failures for stdout %j and status %i",
  async (provider, stdout, exitCode, stderr, message) => {
    const directory = await providerFixture(
      provider,
      `
    process.stdout.write(${JSON.stringify(stdout)})
    process.stderr.write(${JSON.stringify(stderr)})
    process.exitCode = ${exitCode}
  `,
    )
    await expect(runIn(provider, directory)).rejects.toMatchObject({
      _tag: "CohallProvider.RunError",
      message,
      ...(exitCode === 0 ? {} : { exitCode }),
    })
  },
)

it("returns Claude's small answer independently of large denied-write records", async () => {
  const directory = await providerFixture(
    "claude-code",
    `
    const { count, bytes } = JSON.parse(input)
    const denials = Array.from({ length: count }, () => ({ tool_name: "Write", tool_input: { content: "x".repeat(bytes) } }))
    process.stdout.write(JSON.stringify({ result: "Could not write the reports.", session_id: "session", permission_denials: denials }))
  `,
  )
  for (const count of [1, 2, 4]) {
    for (const excess of [-1024, 1024]) {
      const prompt = JSON.stringify({ count, bytes: (1_048_576 + excess) / count })
      await expect(runIn("claude-code", directory, { prompt })).resolves.toEqual({
        result: "Could not write the reports.",
        sessionId: "session",
      })
    }
  }
})

it("prefers Claude's structured explanation on nonzero exits for every diagnostic field", async () => {
  const directory = await providerFixture(
    "claude-code",
    `
    const { message, field, status } = JSON.parse(input)
    process.stderr.write("[claude-code:internal_code] Failed")
    process.stdout.write(JSON.stringify({ is_error: true, [field]: field === "errors" ? [message] : message }))
    process.exitCode = status
  `,
  )
  await FastCheck.assert(
    FastCheck.asyncProperty(
      FastCheck.uuid(),
      FastCheck.integer({ min: 1, max: 127 }),
      async (message, status) => {
        for (const field of ["result", "content", "errors"]) {
          await expect(
            runIn("claude-code", directory, { prompt: JSON.stringify({ message, field, status }) }),
          ).rejects.toMatchObject({ message, exitCode: status })
        }
      },
    ),
    { seed: 322, numRuns: 3 },
  )
})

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
    await expect(runIn("codex", directory)).rejects.toMatchObject({
      _tag: "CohallProvider.RunError",
      message: "Authentication failed.",
    })
  },
)

it.skipIf(process.platform === "win32").each([false, true])(
  "reports malformed Codex output without quoting it, process stays running: %s",
  async (stayRunning) => {
    const directory = await providerFixture(
      "codex",
      `
      process.stdout.write("private response\\n")
      if (${stayRunning}) setInterval(() => {}, 1000)
    `,
    )
    await expect(runIn("codex", directory)).rejects.toMatchObject({
      message: "Provider returned invalid JSON. Check the CLI on the worker.",
    })
  },
)

it.skipIf(process.platform === "win32")(
  "reports a killed OpenCode process even without output",
  async () => {
    const directory = await providerFixture("opencode", 'process.kill(process.pid, "SIGKILL")')
    await expect(runIn("opencode", directory)).rejects.toMatchObject({
      message: "opencode terminated by SIGKILL",
    })
  },
)

it.skipIf(process.platform === "win32")(
  "reports a killed session lookup without including partial session titles",
  async () => {
    const directory = await providerFixture(
      "opencode",
      `require("node:fs").writeSync(1, "private session title")
       process.kill(process.pid, "SIGKILL")`,
    )
    await expect(runIn("opencode", directory, { sessionId: "prior" })).rejects.toMatchObject({
      message: "opencode session list terminated by SIGKILL",
    })
  },
)

it("preserves structured OpenCode errors on failed exits", async () => {
  const directory = await providerFixture(
    "opencode",
    `
    console.log(JSON.stringify({type: "error", error: {name: "ProviderAuthError", data: {message: "Sign in first."}}}))
    process.stderr.write("Command failed.")
    process.exitCode = 2
  `,
  )
  await expect(runIn("opencode", directory)).rejects.toMatchObject({
    message: "OpenCode ProviderAuthError: Sign in first.",
  })
})

it.each([
  [
    "codex",
    [
      { type: "thread.started", thread_id: "first" },
      { type: "turn.failed", error: { message: "Usage limit reached" } },
    ],
  ],
  ["claude-code", [{ is_error: true, session_id: "first", result: "Usage limit reached" }]],
  ["opencode", [{ type: "error", sessionID: "first", error: { message: "Usage limit reached" } }]],
] as const)("keeps the session of a first %s turn that fails", async (provider, events) => {
  const directory = await providerFixture(
    provider,
    `for (const event of ${JSON.stringify(events)}) console.log(JSON.stringify(event)); process.exitCode = 1`,
  )
  await expect(runIn(provider, directory)).rejects.toMatchObject({
    message: expect.stringContaining("Usage limit reached"),
    sessionId: "first",
  })
})

it.each([
  ["Usage limit reached. Try again later.", ""],
  [
    "workspace routing discovery unauthorized (401)",
    "\nCodex may be signed out. Run codex login on the device that ran this task.",
  ],
])("reports Codex's own failure, %s, instead of its stderr warning", async (message, hint) => {
  const directory = await providerFixture(
    "codex",
    `
    process.stderr.write("Warning: using the default model.")
    console.log(JSON.stringify({type: "turn.failed", error: {message: ${JSON.stringify(message)}}}))
    process.exitCode = 1
  `,
  )
  await expect(runIn("codex", directory)).rejects.toMatchObject({
    _tag: "CohallProvider.RunError",
    message: `${message}${hint}`,
  })
})

it.skipIf(process.platform !== "darwin").each([
  [undefined, "Café"],
  ["C", "US-ASCII"],
])("runs macOS commands in UTF-8 unless a language is set (%s)", async (language, expected) => {
  const directory = await providerFixture(
    "claude-code",
    `const { stdout } = require("node:child_process").spawnSync("/usr/bin/ruby", ["-e",
       'puts Encoding.default_external == Encoding::UTF_8 ? File.read("menu.txt") : Encoding.default_external',
     ], { encoding: "utf8" })
     console.log(JSON.stringify({ result: stdout }))`,
  )
  await writeFile(join(directory, "menu.txt"), "Café\n")
  vi.stubEnv("LC_ALL", undefined)
  vi.stubEnv("LC_CTYPE", undefined)
  vi.stubEnv("LANG", language)
  await expect(runIn("claude-code", directory)).resolves.toMatchObject({
    result: expect.stringContaining(expected),
  })
})

it.each(["codex", "claude-code", "opencode"] as const)(
  "%s delivers each prompt once in its task workspace with the requested file access",
  async (provider) => {
    const directory = await providerFixture(
      provider,
      `
      const fs = require("node:fs")
      const result = JSON.stringify({
        args: process.argv.slice(2), prompt: input,
        cwd: process.env.PWD ?? process.cwd(),
        config: fs.readFileSync(process.env.COHALL_CONFIG, "utf8"),
        permission: process.env.OPENCODE_PERMISSION,
      })
      const event = ${provider === "codex"} ? { type: "item.completed", item: { type: "agent_message", text: result } }
        : ${provider === "claude-code"} ? { result } : { type: "text", part: { text: result } }
      console.log(JSON.stringify(event))
    `,
    )
    const cwd = join(directory, "task workspace")
    const config = join(directory, "config.json")
    await mkdir(cwd)
    await writeFile(config, "Selected worker configuration")
    vi.stubEnv("COHALL_CONFIG", relative(process.cwd(), config))
    vi.stubEnv("PWD", tmpdir())
    await FastCheck.assert(
      FastCheck.asyncProperty(
        FastCheck.string({ unit: "binary" }),
        FastCheck.uuid(),
        FastCheck.boolean(),
        async (suffix, id, customPermission) => {
          const prompt = "Cohall request with literal quotes and a newline:\n'\" " + suffix
          const model = "test model " + id
          const filesDirectory = join(directory, id)
          vi.stubEnv("OPENCODE_PERMISSION", customPermission ? "{}" : undefined)
          const result = await runIn(provider, cwd, { prompt, filesDirectory, model })
          const received = JSON.parse(result.result) as {
            args: string[]
            cwd: string
            prompt: string
            config: string
            permission?: string
          }
          expect(received).toMatchObject({ cwd, prompt, config: "Selected worker configuration" })
          expect(received.args).not.toContain(prompt)
          expect(received.args[received.args.indexOf("--model") + 1]).toBe(model)
          if (provider === "codex") expect(received.args).toContain("--skip-git-repo-check")
          if (provider === "claude-code") {
            expect(
              JSON.parse(received.args[received.args.indexOf("--settings") + 1] ?? ""),
            ).toMatchObject({ verbose: false })
            expect(received.args[received.args.indexOf("--add-dir") + 1]).toBe(filesDirectory)
          }
          if (provider === "opencode") {
            expect(received.permission).toBe(
              customPermission
                ? "{}"
                : JSON.stringify({ external_directory: { [join(filesDirectory, "*")]: "allow" } }),
            )
          }
        },
      ),
      { seed: 249, numRuns: 6 },
    )
  },
)

it.each([
  ["/tmp/cohall-task-a", "Edit(//tmp/cohall-task-a/**)"],
  ["C:\\Users\\Jane Doe\\Temp\\cohall-task-a", "Edit(//c/Users/Jane Doe/Temp/cohall-task-a/**)"],
])("lets Claude Code write the files a task returns in %s", async (filesDirectory, rule) => {
  const directory = await providerFixture(
    "claude-code",
    "console.log(JSON.stringify({ result: process.argv[process.argv.indexOf('--settings') + 1] }))",
  )
  const settings = JSON.parse((await runIn("claude-code", directory, { filesDirectory })).result)
  expect(settings.permissions.allow).toContain(rule)
})

it("lets Claude Code update its task when the shell cannot find cohall", async () => {
  const directory = await providerFixture(
    "claude-code",
    "console.log(JSON.stringify({ result: process.argv[process.argv.indexOf('--settings') + 1] }))",
  )
  const { result } = await runIn("claude-code", directory, {
    cohallCommand: "'/opt/node/bin/node' '/opt/cohall/bin/cohall.js'",
  })
  expect(JSON.parse(result).permissions.allow).toEqual(
    expect.arrayContaining([
      "Bash(cohall progress *)",
      "Bash('/opt/node/bin/node' '/opt/cohall/bin/cohall.js' request-input *)",
      "Bash(/opt/node/bin/node /opt/cohall/bin/cohall.js request-input *)",
    ]),
  )
})

// Each CLI's real output for `resume` of a session it no longer has.
it.each([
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
      provider,
      `
    if (process.argv.includes("list")) {
      console.log(JSON.stringify([{ id: "gone", directory: process.cwd() }]))
      return
    }
    if (process.argv.includes("gone")) {
      process.stderr.write(${JSON.stringify(missing)})
      process.exit(1)
    }
    for (const event of ${JSON.stringify(events)}) console.log(JSON.stringify(event))
  `,
    )
    const turn = await runIn(provider, directory, { sessionId: "gone" })
    expect(turn.sessionId).toBe("new")
    expect(turn.result).toMatch(
      /^Done\.\n\n\[Started a new \w+ session: .+ did not see earlier turns\.\]$/,
    )
  },
)

it("preserves maximal whole-character prefixes for every UTF-8 width when announcing session recovery", async () => {
  const directory = await providerFixture(
    "codex",
    `
    if (process.argv.includes("gone")) {
      process.stderr.write("Error: no rollout found for thread id gone")
      process.exit(1)
    }
    const text = require("node:fs").readFileSync("answer.txt", "utf8")
    console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text } }))
  `,
  )
  for (const character of ["a", "é", "界", "\u{1D11E}"]) {
    for (let offset = 0; offset < Buffer.byteLength(character); offset++) {
      const prefix = "\uFEFF" + "x".repeat(offset)
      const length = Math.floor(
        (131_072 - Buffer.byteLength(prefix)) / Buffer.byteLength(character),
      )
      const answer = prefix + character.repeat(length)
      await writeFile(join(directory, "answer.txt"), answer)
      const { result } = await runIn("codex", directory, { sessionId: "gone" })
      const boundary = result.indexOf("\n\n[Started a new codex session:")
      expect(boundary).toBeGreaterThan(0)
      const received = result.slice(0, boundary)
      expect(received.isWellFormed()).toBe(true)
      expect(answer.startsWith(received)).toBe(true)
      expect(Buffer.byteLength(result)).toBeLessThanOrEqual(131_072)
      expect(Buffer.byteLength(result + character)).toBeGreaterThan(131_072)
      const withFiles = withOmittedFilesNote(result, "too many files")
      const notices = result.slice(boundary) + "\n\n[Output files omitted: too many files]"
      expect(withFiles.endsWith(notices)).toBe(true)
      expect(answer.startsWith(withFiles.slice(0, -notices.length))).toBe(true)
      expect(withFiles.isWellFormed()).toBe(true)
      expect(Buffer.byteLength(withFiles)).toBeLessThanOrEqual(131_072)
      expect(Buffer.byteLength(withFiles + character)).toBeGreaterThan(131_072)
    }
  }
})

it.skipIf(process.platform === "win32")(
  "finds OpenCode where its installer puts it, without a login shell's PATH",
  async () => {
    const directory = await providerFixture("opencode", "")
    const installed = join(directory, ".opencode", "bin", "opencode")
    await mkdir(dirname(installed), { recursive: true })
    await writeFile(installed, "#!/bin/sh\n", { mode: 0o755 })
    vi.stubEnv("HOME", directory)
    vi.stubEnv("PATH", "/nonexistent")
    expect(findExecutable("opencode")).toBe(installed)
  },
)

it("reports the reason a CLI failed even after pages of warnings", async () => {
  const directory = await providerFixture(
    "codex",
    `
    process.stderr.write("Warning: slow network\\n".repeat(5_000) + "Error: disk quota exceeded")
    process.exitCode = 1
  `,
  )
  const failure = await runIn("codex", directory).catch((cause: unknown) => cause)
  const message = failure instanceof Error ? failure.message : ""
  expect(message).toMatch(/^\[Earlier error output left out\]\n/)
  expect(message).toMatch(/Error: disk quota exceeded\ncodex exited with status 1$/)
  expect(message.length).toBeLessThanOrEqual(16_384)
})

it.each(["stderr", "turn.failed"])(
  "does not rerun a started Codex turn when %s reports a missing session",
  async (source) => {
    const message = "Error: no rollout found for thread id gone"
    const directory = await providerFixture(
      "codex",
      `
      if (process.argv.includes("gone")) {
        console.log(JSON.stringify({ type: "turn.started" }))
        const message = ${JSON.stringify(message)}
        if ("${source}" === "stderr") process.stderr.write(message)
        else console.log(JSON.stringify({ type: "turn.failed", error: { message } }))
        process.exitCode = 1
      } else {
        console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Ran again" } }))
      }
    `,
    )
    await expect(runIn("codex", directory, { sessionId: "gone" })).rejects.toMatchObject({
      message: source === "stderr" ? `${message}\ncodex exited with status 1` : message,
    })
  },
)

// A missing *different* session, or a tool quoting the diagnostic, must not rerun the task.
it.each([
  ["codex", "Error: no rollout found for thread id gone-elsewhere"],
  ["claude-code", "No conversation found with session ID: gone-elsewhere"],
  ["opencode", "Tool failed: Session not found"],
] as const)("preserves unrelated %s resume failures", async (provider, message) => {
  const directory = await providerFixture(
    provider,
    `
    if (process.argv.includes("list")) {
      console.log(JSON.stringify([{ id: "gone", directory: process.cwd() }]))
    } else if (process.argv.includes("gone")) {
      process.stderr.write(${JSON.stringify(message)})
      process.exitCode = 1
    } else {
      process.stderr.write("Repeated task")
      process.exitCode = 2
    }`,
  )
  await expect(runIn(provider, directory, { sessionId: "gone" })).rejects.toMatchObject({
    message: expect.stringContaining(message),
    exitCode: 1,
  })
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

it.each([
  ["codex", "stderr", "quiet"],
  ["opencode", "stdout", "noisy"],
] as const)(
  "returns the %s answer while a helper it left behind holds %s open (%s)",
  async (provider, held, helper) => {
    const events = {
      codex: [
        { type: "turn.started" },
        { type: "item.completed", item: { type: "agent_message", text: "Done" } },
        { type: "turn.completed" },
      ],
      opencode: [{ type: "text", part: { text: "Done" } }],
    }[provider]
    const program =
      helper === "quiet"
        ? "setTimeout(() => {}, 60000)"
        : "setInterval(() => process.stdout.write('\\n'), 1); process.stdout.on('error', () => {})"
    const directory = await providerFixture(
      provider,
      `const stdio = ["ignore", ${held === "stdout" ? 1 : '"ignore"'}, ${held === "stderr" ? 2 : '"ignore"'}]
      const helper = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(program)}], { stdio, detached: true })
      helper.unref()
      require("node:fs").writeFileSync("helper.pid", String(helper.pid))
      for (const event of ${JSON.stringify(events)}) console.log(JSON.stringify(event))`,
    )
    try {
      await expect(runIn(provider, directory)).resolves.toMatchObject({ result: "Done" })
    } finally {
      process.kill(Number(await readFile(join(directory, "helper.pid"), "utf8")), "SIGKILL")
    }
  },
)

const runWithEvents = async (provider: CliProvider, events: ReadonlyArray<unknown>) => {
  const directory = await providerFixture(
    provider,
    `require("node:fs").createReadStream(require("node:path").join(__dirname, "events.ndjson")).pipe(process.stdout)`,
  )
  await writeFile(
    join(directory, "events.ndjson"),
    events.map((event) => JSON.stringify(event)).join("\n"),
  )
  return runIn(provider, directory)
}

it("selects the first runnable provider in any ordered subset of PATH entries", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-provider-discovery-"))
  directories.push(directory)
  const command = "cohall-property-provider"
  const filename = process.platform === "win32" ? command + ".cmd" : command
  if (process.platform === "win32") vi.stubEnv("PATHEXT", ".CMD")
  const cases = ["missing", "directory", "first-bin", "second-bin"]
  if (process.platform !== "win32") cases.push("nonexecutable")
  for (const name of cases) {
    const location = join(directory, name)
    await mkdir(location)
    if (name === "directory") await mkdir(join(location, filename))
    else if (name !== "missing")
      await writeFile(join(location, filename), "", {
        mode: name === "nonexecutable" ? 0o644 : 0o755,
      })
  }
  expect(findExecutable(join(directory, "directory", filename))).toBeUndefined()
  FastCheck.assert(
    FastCheck.property(FastCheck.shuffledSubarray(cases), (order) => {
      process.env.PATH = order.map((name) => join(directory, name)).join(delimiter)
      const selected = order.find((name) => name === "first-bin" || name === "second-bin")
      expect(findExecutable(command)).toBe(
        selected === undefined ? undefined : join(directory, selected, filename),
      )
    }),
    { seed: 179 },
  )
})

it("runs providers from relative PATH entries in another workspace, including Windows shims", async () => {
  const directory = await mkdtemp(join(dirname(process.cwd()), ".cohall-provider-relative-"))
  directories.push(directory)
  const bin = join(directory, "bin")
  const helpers = join(directory, "helper tooling")
  await mkdir(helpers)
  const workspace = join(directory, "workspace")
  await mkdir(bin)
  await mkdir(workspace)
  const helper = `process.stdout.write("helper-ok")`
  const program = `let input = ""
process.stdin.setEncoding("utf8")
process.stdin.on("data", (chunk) => input += chunk)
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
    await writeFile(join(helpers, "helper.cjs"), helper)
    await writeFile(
      join(helpers, "cohall-provider-helper.cmd"),
      `@ECHO off\r\n"${process.execPath}" "%~dp0helper.cjs"\r\n`,
    )
  } else {
    await writeFile(join(bin, "codex"), `#!${process.execPath}\n${program}\n`, { mode: 0o755 })
    await writeFile(join(helpers, "cohall-provider-helper"), `#!${process.execPath}\n${helper}\n`, {
      mode: 0o755,
    })
  }
  for (const providerPath of [bin, relative(process.cwd(), bin)]) {
    for (const helperPath of [helpers, relative(process.cwd(), helpers)]) {
      process.env.PATH = [providerPath, helperPath].join(delimiter)
      await expect(runIn("codex", workspace)).resolves.toEqual({
        result: JSON.stringify({ cwd: workspace, helper: "helper-ok" }),
      })
    }
  }
})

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

const openCodeStep = (type: "step_start" | "step_finish", messageId: string) => ({
  type,
  sessionID: "ses_fixture",
  part: { id: `prt_${type}_${messageId}`, messageID: messageId },
})

it("keeps OpenCode's answer when its last step ends without text", async () => {
  await expect(
    runWithEvents("opencode", [
      openCodeStep("step_start", "msg_answer"),
      openCodeText("msg_answer", "prt_answer", "Fixed the failing test."),
      { type: "tool_use", sessionID: "ses_fixture", part: { messageID: "msg_answer" } },
      openCodeStep("step_finish", "msg_answer"),
      openCodeStep("step_start", "msg_empty"),
      openCodeStep("step_finish", "msg_empty"),
    ]),
  ).resolves.toEqual({ result: "Fixed the failing test.", sessionId: "ses_fixture" })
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
  await expect(runWithEvents("opencode", narration)).rejects.toMatchObject({
    _tag: "CohallProvider.RunError",
    message: `OpenCode stopped before finishing the task. read: ${refusal}`,
  })
  await expect(
    runWithEvents("opencode", [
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
    runWithEvents("opencode", [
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

// OpenCode runs shell commands in their own session, outside the provider's process group.
it.skipIf(process.platform === "win32").each([
  { provider: "codex", detached: false },
  { provider: "codex", detached: true },
  { provider: "opencode", detached: true },
] as const)(
  "cancellation waits for the $provider process tree to terminate (detached child: $detached)",
  async ({ provider, detached }) => {
    const directory = await mkdtemp(join(tmpdir(), "cohall-provider-tree-"))
    directories.push(directory)
    const childPidPath = join(directory, "child.pid")
    const executable = join(directory, provider)
    // Linux lists a process by its name, which can look like the fields that follow it.
    const child = `
process.title = "a) S 1 1"
require("node:fs").writeFileSync(process.env.PROVIDER_CHILD_PID, JSON.stringify({ parent: process.ppid, child: process.pid }))
setInterval(() => {}, 1000)
`
    await writeFile(
      executable,
      `#!${process.execPath}
if ("${provider}" === "opencode" && !process.argv.includes("list")) process.exit(1)
process.on("SIGTERM", () => setTimeout(() => process.exit(0), 100))
require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(child)}], { stdio: "ignore", detached: ${detached} })
setInterval(() => {}, 1000)
`,
    )
    await chmod(executable, 0o755)
    process.env.PATH = directory
    process.env.PROVIDER_CHILD_PID = childPidPath

    const controller = new AbortController()
    const running = Effect.runPromise(
      run({
        provider,
        threadId: "test",
        prompt: "test",
        cwd: directory,
        ...(provider === "opencode" ? { sessionId: "resume" } : {}),
      }),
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

it.skipIf(process.platform === "win32")(
  "waits for an OpenCode helper holding the lookup pipes after the launcher exits",
  async () => {
    const cwd = await providerFixture(
      "opencode",
      `
const { spawn } = require("node:child_process")
const helper = spawn(process.execPath, ["-e", 'setTimeout(() => require("node:fs").writeFileSync("done", "yes"), 500)'],
  { stdio: ["ignore", 1, 2], detached: true })
helper.unref()
require("node:fs").writeFileSync("launcher", String(process.pid))
console.log("[]")
`,
    )
    const controller = new AbortController()
    const running = Effect.runPromise(
      run({ provider: "opencode", cwd, threadId: "test", sessionId: "resume", prompt: "test" }),
      { signal: controller.signal },
    ).catch(() => undefined)
    await waitFor(async () => {
      const pid = await readFile(join(cwd, "launcher"), "utf8").catch(() => undefined)
      return pid && !isRunning(Number(pid)) ? true : undefined
    })
    controller.abort()
    await running
    expect(await readFile(join(cwd, "done"), "utf8")).toBe("yes")
  },
)

// `sudo` with use_pty runs its command as root in a new session the worker cannot signal.
it.skipIf(process.platform === "win32")(
  "cancellation still force-stops the provider when a descendant group cannot be signaled",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "cohall-provider-eperm-"))
    directories.push(directory)
    const childPidPath = join(directory, "child.pid")
    const executable = join(directory, "codex")
    await writeFile(
      executable,
      `#!${process.execPath}
const { spawn } = require("node:child_process")
const { writeFileSync } = require("node:fs")
process.on("SIGTERM", () => {})
const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: ["ignore", 1, 2], detached: true })
writeFileSync(process.env.PROVIDER_CHILD_PID, JSON.stringify({ parent: process.pid, child: child.pid }))
setInterval(() => {}, 1000)
`,
      { mode: 0o755 },
    )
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
    const kill = process.kill.bind(process)
    const signal = vi.spyOn(process, "kill").mockImplementation((pid, sig) => {
      if (pid === -pids.child) throw Object.assign(new Error("kill EPERM"), { code: "EPERM" })
      return kill(pid, sig)
    })
    const grace = new AbortController()
    const timeout = AbortSignal.timeout
    const timer = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation((ms) => (ms === 5_000 ? grace.signal : timeout(ms)))
    try {
      controller.abort()
      await vi.waitFor(() => expect(signal).toHaveBeenCalledWith(-pids.child, "SIGTERM"), {
        timeout: 5_000,
      })
      expect(isRunning(pids.parent)).toBe(true)
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() - 60_000 })
      grace.abort()
      await vi.waitFor(() => expect(isRunning(pids.parent)).toBe(false), { timeout: 2_000 })
    } finally {
      vi.useRealTimers()
      grace.abort()
      timer.mockRestore()
      signal.mockRestore()
      process.kill(-pids.child, "SIGKILL")
      await running
    }
  },
  15_000,
)

it.skipIf(process.platform === "win32").each(["codex", "claude-code"] as const)(
  "retains the most specific diagnostic when %s closes stdin early",
  async (provider) => {
    const directory = await mkdtemp(join(tmpdir(), "cohall-provider-input-"))
    directories.push(directory)
    const executable = join(directory, provider === "claude-code" ? "claude" : provider)
    await writeFile(
      executable,
      `#!${process.execPath}
const { closeSync, readFileSync, writeSync } = require("node:fs")
const { stdout, stderr } = JSON.parse(readFileSync("diagnostic.json", "utf8"))
writeSync(2, stderr)
writeSync(1, stdout)
closeSync(0)
setInterval(() => {}, 1000)
`,
      { mode: 0o755 },
    )
    process.env.PATH = directory
    for (const structured of [false, true]) {
      for (const hasStderr of [false, true]) {
        const detail = "Provider explanation"
        const stderr = hasStderr ? "CLI diagnostic" : ""
        const event =
          provider === "codex"
            ? { type: "turn.failed", error: { message: detail } }
            : { is_error: true, result: detail }
        await writeFile(
          join(directory, "diagnostic.json"),
          JSON.stringify({ stdout: structured ? JSON.stringify(event) + "\n" : "", stderr }),
        )
        await expect(
          runIn(provider, directory, { prompt: "中".repeat(131_072) }),
        ).rejects.toMatchObject({
          _tag: "CohallProvider.RunError",
          message: structured
            ? detail
            : hasStderr
              ? stderr
              : expect.stringMatching(/EPIPE|ECONNRESET/),
        })
      }
    }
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
