import { Effect } from "effect"
import { chmod, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { run } from "./index.ts"
import { providerFixture, runIn, testDirectory } from "./test-fixtures.ts"

afterEach(() => {
  vi.unstubAllEnvs()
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
        : `process.stdout.on("error", () => {})
           process.stdout.write("\\n", () => process.send("writing"))
           setInterval(() => process.stdout.write("\\n"), 1)`
    const directory = await providerFixture(
      provider,
      `const stdio = ["ignore", ${held === "stdout" ? 1 : '"ignore"'}, ${held === "stderr" ? 2 : '"ignore"'}]
      if (${held === "stdout"}) stdio.push("ipc")
      const helper = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(program)}],
        { stdio, detached: true, cwd: require("node:os").tmpdir() })
      helper.unref()
      require("node:fs").writeFileSync("helper.pid", String(helper.pid))
      for (const event of ${JSON.stringify(events)}) console.log(JSON.stringify(event))
      if (helper.connected) helper.once("message", () => helper.disconnect())`,
    )
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
    try {
      const start = Date.now()
      if (held === "stdout") vi.setTimerTickMode("nextTimerAsync")
      await expect(runIn(provider, directory)).resolves.toMatchObject({ result: "Done" })
      expect(Date.now() - start).toBe(held === "stdout" ? 2_000 : 0)
    } finally {
      vi.useRealTimers()
      process.kill(Number(await readFile(join(directory, "helper.pid"), "utf8")), "SIGKILL")
    }
  },
)

it("keeps a late diagnostic when a provider prints an answer but exits unsuccessfully", async () => {
  const directory = await providerFixture(
    "codex",
    `console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Draft" } }))
    const helper = require("node:child_process").spawn(process.execPath,
      ["-e", 'setTimeout(() => process.stderr.write("Upload failed"), 100)'],
      { stdio: ["ignore", "ignore", 2], detached: true, cwd: require("node:os").tmpdir() })
    helper.unref()
    process.exitCode = 2`,
  )
  await expect(runIn("codex", directory)).rejects.toMatchObject({
    message: "Upload failed\ncodex exited with status 2",
  })
})

// OpenCode runs shell commands in their own session, outside the provider's process group.
it.skipIf(process.platform === "win32").each([
  { provider: "codex", detached: false },
  { provider: "codex", detached: true },
  { provider: "opencode", detached: true },
] as const)(
  "cancellation waits for the $provider process tree to terminate (detached child: $detached)",
  async ({ provider, detached }) => {
    const directory = await testDirectory(join(tmpdir(), "cohall-provider-tree-"))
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
    vi.stubEnv("PATH", directory)
    vi.stubEnv("PROVIDER_CHILD_PID", childPidPath)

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
    const directory = await testDirectory(join(tmpdir(), "cohall-provider-eperm-"))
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
    vi.stubEnv("PATH", directory)
    vi.stubEnv("PROVIDER_CHILD_PID", childPidPath)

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
    const directory = await testDirectory(join(tmpdir(), "cohall-provider-input-"))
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
    vi.stubEnv("PATH", directory)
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
    const directory = await testDirectory(join(tmpdir(), "cohall-provider-preparation-"))
    await writeFile(join(directory, "codex"), `#!${process.execPath}\nprocess.exit(0)\n`, {
      mode: 0o755,
    })
    vi.stubEnv("PATH", directory)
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
