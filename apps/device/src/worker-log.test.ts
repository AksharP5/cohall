import fs from "node:fs"
import { mkdtemp, readFile, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { syncBuiltinESMExports } from "node:module"
import { afterEach, describe, expect, it, vi } from "vitest"
import { existingWorkerLog, keepWorkerLog } from "./worker-log.ts"

const directories: Array<string> = []
const originalLog = console.log
const originalError = console.error
const originalStderrIsTTY = Object.getOwnPropertyDescriptor(process.stderr, "isTTY")

const temporary = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-worker-log-"))
  directories.push(directory)
  return directory
}

const setStderrNonTTY = () => {
  Object.defineProperty(process.stderr, "isTTY", { value: false, configurable: true })
}

afterEach(async () => {
  console.log = originalLog
  console.error = originalError
  if (originalStderrIsTTY === undefined) {
    delete (process.stderr as { isTTY?: boolean }).isTTY
  } else {
    Object.defineProperty(process.stderr, "isTTY", originalStderrIsTTY)
  }
  vi.restoreAllMocks()
  syncBuiltinESMExports()
  vi.unstubAllEnvs()
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

describe("worker log", () => {
  it("rotates the worker log at runtime instead of growing without bound", async () => {
    const directory = await temporary()
    const configPath = join(directory, "config.json")
    const logPath = `${configPath}.log`
    const rotatedPath = `${logPath}.old`
    vi.stubEnv("COHALL_CONFIG", configPath)
    vi.stubEnv("JOURNAL_STREAM", undefined)
    setStderrNonTTY()
    vi.spyOn(console, "log").mockImplementation(() => undefined)
    vi.spyOn(console, "error").mockImplementation(() => undefined)

    keepWorkerLog(160)
    for (let index = 0; index < 12; index += 1) {
      console.log(`worker-event-${index}`, "x".repeat(40))
    }

    expect(existingWorkerLog()).toBe(logPath)
    const active = await readFile(logPath, "utf8")
    const rotated = await readFile(rotatedPath, "utf8")
    expect(active).toContain("worker-event-11")
    expect(rotated.length).toBeGreaterThan(0)
    expect((await stat(logPath)).size).toBeLessThanOrEqual(160)
    expect((await stat(rotatedPath)).size).toBeLessThanOrEqual(160)
  })

  it("falls back to file logging when JOURNAL_STREAM is set but stderr cannot be stated", async () => {
    const directory = await temporary()
    const configPath = join(directory, "config.json")
    vi.stubEnv("COHALL_CONFIG", configPath)
    vi.stubEnv("JOURNAL_STREAM", "8:12345")
    setStderrNonTTY()
    vi.spyOn(fs, "fstatSync").mockImplementation(() => {
      throw Object.assign(new Error("EBADF: bad file descriptor"), { code: "EBADF" })
    })
    syncBuiltinESMExports()
    vi.spyOn(console, "log").mockImplementation(() => undefined)
    vi.spyOn(console, "error").mockImplementation(() => undefined)

    expect(() => keepWorkerLog()).not.toThrow()
    console.error("stderr-unavailable")
    expect(await readFile(`${configPath}.log`, "utf8")).toContain("stderr-unavailable")
  })
})
