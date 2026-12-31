import { Effect } from "effect"
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { onTestFinished, vi } from "vitest"
import { run, type CliProvider, type RunOptions } from "./index.ts"

export const testDirectory = async (prefix: string): Promise<string> => {
  const directory = await mkdtemp(prefix)
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  return directory
}

export const providerFixture = async (provider: CliProvider, script: string): Promise<string> => {
  const directory = await realpath(await testDirectory(join(tmpdir(), "cohall-provider-")))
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
  vi.stubEnv("PATH", directory)
  return directory
}

export const runIn = (
  provider: CliProvider,
  cwd: string,
  options: Partial<Omit<RunOptions, "provider" | "cwd">> = {},
) => Effect.runPromise(run({ provider, threadId: "test", prompt: "test", cwd, ...options }))
