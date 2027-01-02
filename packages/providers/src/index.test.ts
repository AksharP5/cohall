import { Effect } from "effect"
import * as FastCheck from "fast-check"
import { mkdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { delimiter, dirname, join, relative } from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { findExecutable, run, withOmittedFilesNote, withSessionNotice } from "./index.ts"
import { providerFixture, runIn, testDirectory } from "./test-fixtures.ts"

afterEach(() => {
  vi.unstubAllEnvs()
})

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
        result: expect.stringMatching(
          /^Could not write the reports\.\n\n\[.* refused some actions: Write\. .*\]$/,
        ),
        sessionId: "session",
      })
    }
  }
})

it("reports Claude's document limit even when stderr contains a warning", async () => {
  const directory = await providerFixture(
    "claude-code",
    `
    process.stderr.write("provider warning")
    process.stdout.write(Buffer.alloc(32 * 1024 * 1024 + 1, 32))
    process.exitCode = 1
  `,
  )
  await expect(runIn("claude-code", directory)).rejects.toMatchObject({
    message: "Claude Code output exceeded 32 MiB including tool records",
  })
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

it("says where to sign in when Claude Code is signed out", async () => {
  const directory = await providerFixture(
    "claude-code",
    `
    console.log(JSON.stringify({ is_error: true, result: "Not logged in · Please run /login" }))
    process.exitCode = 1
  `,
  )
  await expect(runIn("claude-code", directory)).rejects.toMatchObject({
    message:
      "Not logged in · Please run /login\nRun claude auth login on the device that ran this task.",
  })
})

it.skipIf(process.platform !== "darwin").each([
  [undefined, "UTF-8"],
  ["C", "US-ASCII"],
])("runs macOS commands in UTF-8 unless a language is set (%s)", async (language, encoding) => {
  const directory = await providerFixture(
    "claude-code",
    `const { stdout } = require("node:child_process").spawnSync("/usr/bin/locale", ["charmap"], { encoding: "utf8" })
     console.log(JSON.stringify({ result: stdout.trim() }))`,
  )
  vi.stubEnv("LC_ALL", undefined)
  vi.stubEnv("LC_CTYPE", undefined)
  vi.stubEnv("LANG", language)
  await expect(runIn("claude-code", directory)).resolves.toMatchObject({ result: encoding })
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
    "codex",
    "WARNING: proceeding, even though we could not create PATH aliases: Permission denied (os error 13)\nError: thread/resume: thread/resume failed: no rollout found for thread id gone (code -32600)\n",
    { type: "thread.started", thread_id: "new" },
    { type: "item.completed", item: { type: "agent_message", text: "Done." } },
  ],
  [
    "claude-code",
    "No conversation found with session ID: gone",
    { result: "Done.", session_id: "new" },
  ],
  [
    "claude-code",
    "Ignoring 1 permissions.allow entry from .claude/settings.json: this workspace has not been trusted.\nNo conversation found with session ID: gone\n",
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

it("keeps a replacement session even when its first turn fails", async () => {
  const directory = await providerFixture(
    "codex",
    `
    if (process.argv.includes("gone")) {
      process.stderr.write("Error: no rollout found for thread id gone")
    } else {
      console.log(JSON.stringify({type: "thread.started", thread_id: "replacement"}))
      console.log(JSON.stringify({type: "turn.failed", error: {message: "Usage limit reached"}}))
    }
    process.exitCode = 1
  `,
  )
  await expect(runIn("codex", directory, { sessionId: "gone" })).rejects.toMatchObject({
    message: expect.stringMatching(/^Usage limit reached\n\n\[Started a new codex session/),
    sessionId: "replacement",
  })
})

it("preserves provider diagnostics and session recovery when a large prompt hits EPIPE", async () => {
  const directory = await testDirectory(join(tmpdir(), "cohall-epipe-"))
  const script = `const fs = require("node:fs")
if (process.argv.includes("gone")) {
  try { fs.closeSync(0) } catch {}
  setTimeout(() => {
    process.stderr.write("No conversation found with session ID: gone\\n")
    process.exit(1)
  }, 60)
} else {
  process.stdin.resume()
  process.stdin.on("end", () => {
    console.log(JSON.stringify({ result: "Recovered.", session_id: "fresh" }))
  })
}
`
  if (process.platform === "win32") {
    await writeFile(join(directory, "provider.cjs"), script)
    await writeFile(
      join(directory, "claude.cmd"),
      `@ECHO off\r\n"${process.execPath}" "%~dp0provider.cjs" %*\r\n`,
    )
  } else {
    await writeFile(join(directory, "claude"), `#!${process.execPath}\n${script}`, { mode: 0o755 })
  }
  vi.stubEnv("PATH", directory)
  const turn = await runIn("claude-code", directory, {
    sessionId: "gone",
    prompt: "x".repeat(256 * 1024),
  })
  expect(turn.sessionId).toBe("fresh")
  expect(turn.result).toMatch(/^Recovered\.\n\n\[Started a new claude session/)
})

it("keeps the recovery notice on a full-size Codex answer", async () => {
  const directory = await providerFixture(
    "codex",
    `
    if (process.argv.includes("gone")) {
      process.stderr.write("Error: no rollout found for thread id gone")
      process.exit(1)
    }
    const text = "界".repeat(43_690) + "ab"
    console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text } }))
  `,
  )
  const { result } = await runIn("codex", directory, { sessionId: "gone" })
  expect(result).toMatch(/^界+\n\n\[Started a new codex session: .+ did not see earlier turns\.\]$/)
  expect(Buffer.byteLength(result)).toBeLessThanOrEqual(131_072)
  expect(Buffer.byteLength(result + "界")).toBeGreaterThan(131_072)
})

it("preserves maximal whole-character prefixes for every UTF-8 width when announcing session recovery", () => {
  for (const character of ["a", "é", "界", "\u{1D11E}"]) {
    for (let offset = 0; offset < Buffer.byteLength(character); offset++) {
      const prefix = "\uFEFF" + "x".repeat(offset)
      const length = Math.floor(
        (131_072 - Buffer.byteLength(prefix)) / Buffer.byteLength(character),
      )
      const answer = prefix + character.repeat(length)
      const result = withSessionNotice(answer, "codex")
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

it("selects the first runnable provider in any ordered subset of PATH entries", async () => {
  const directory = await testDirectory(join(tmpdir(), "cohall-provider-discovery-"))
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
      vi.stubEnv("PATH", order.map((name) => join(directory, name)).join(delimiter))
      const selected = order.find((name) => name === "first-bin" || name === "second-bin")
      expect(findExecutable(command)).toBe(
        selected === undefined ? undefined : join(directory, selected, filename),
      )
    }),
    { seed: 179 },
  )
})

it("runs providers from relative PATH entries in another workspace, including Windows shims", async () => {
  const directory = await testDirectory(join(dirname(process.cwd()), ".cohall-provider-relative-"))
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
      vi.stubEnv("PATH", [providerPath, helperPath].join(delimiter))
      await expect(runIn("codex", workspace)).resolves.toEqual({
        result: JSON.stringify({ cwd: workspace, helper: "helper-ok" }),
      })
    }
  }
})

it.skipIf(process.platform !== "win32")(
  "runs Windows provider shims with literal arguments and prompts on stdin",
  async () => {
    const directory = await testDirectory(join(tmpdir(), "cohall provider & args-"))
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
    vi.stubEnv("PATH", directory)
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
