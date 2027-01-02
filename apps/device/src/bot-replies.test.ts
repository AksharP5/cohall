import {
  BotId,
  DeviceId,
  RequestTaskInput,
  Task,
  TaskId,
  TaskRunId,
  ThreadId,
  Timestamp,
} from "@cohall/protocol"
import { Schema } from "effect"
import { execFile } from "node:child_process"
import Filesystem, {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises"
import { syncBuiltinESMExports } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import {
  claimBotDispatch,
  cleanupBotReply,
  cleanupExpiredBotReplies,
  prepareBotReply,
  readBotReply,
  recordBotAcceptance,
  watchBotReply,
  writeBotReply,
} from "./bot-replies.ts"

const timestamp = Timestamp.make("2026-08-09T12:00:00.000Z")
const task = Task.make({
  id: TaskId.make("11111111-1111-4111-8111-111111111111"),
  threadId: ThreadId.make("22222222-2222-4222-8222-222222222222"),
  targetDeviceId: DeviceId.make("33333333-3333-4333-8333-333333333333"),
  provider: "grok-bot",
  botId: BotId.make("research-bot"),
  status: "running",
  prompt: "Research a project",
  createdAt: timestamp,
  updatedAt: timestamp,
})
const executeFile = promisify(execFile)
let directory: string
let records: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "cohall-bot-replies-"))
  records = join(directory, "bot-replies")
  vi.stubEnv("COHALL_CONFIG", join(directory, "config.json"))
})
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  await rm(directory, { recursive: true, force: true })
})

describe("local bot replies", () => {
  it("notifies the waiting turn when its reply is published", async () => {
    const turn = Task.make({ ...task, runId: TaskRunId.make(crypto.randomUUID()) })
    await prepareBotReply(turn)
    const published = Promise.withResolvers<void>()
    const watcher = watchBotReply(turn, published.resolve)
    if (!watcher) throw new Error("Could not watch the local reply directory")
    onTestFinished(() => watcher.close())
    await writeBotReply(task.id, { result: "Saved" }, turn.runId)
    await published.promise
    expect(await readBotReply(task.id, turn.runId)).toEqual({ result: "Saved" })
  })

  it("reads small and multi-chunk bounded files without eagerly allocating the maximum limit", async () => {
    const { readBoundedFile } = await import("./bounded-file.ts")
    const smallPath = join(directory, "small.bin")
    const largePath = join(directory, "large.bin")
    const smallContent = Buffer.from("small-payload")
    const largeContent = Buffer.alloc(100_000, 0x61)
    await writeFile(smallPath, smallContent)
    await writeFile(largePath, largeContent)

    const smallHandle = await Filesystem.open(smallPath, "r")
    try {
      const readSpy = vi.spyOn(smallHandle, "read")
      const read = await readBoundedFile(smallHandle, 1024 * 1024)
      expect(read.equals(smallContent)).toBe(true)
      const firstRequest = readSpy.mock.calls[0]?.[0] as { readonly length?: number } | undefined
      expect(firstRequest?.length).toBeLessThanOrEqual(4096)
      expect(read.buffer.byteLength).toBeLessThan(1024 * 1024)
    } finally {
      await smallHandle.close()
    }

    const largeHandle = await Filesystem.open(largePath, "r")
    try {
      expect((await readBoundedFile(largeHandle, 100_000)).equals(largeContent)).toBe(true)
    } finally {
      await largeHandle.close()
    }

    const cappedHandle = await Filesystem.open(largePath, "r")
    try {
      expect((await readBoundedFile(cappedHandle, 10_000)).length).toBe(10_001)
    } finally {
      await cappedHandle.close()
    }
  })

  it("isolates resumed turns from old replies, dispatch receipts, and cleanup", async () => {
    const oldRun = TaskRunId.make(crypto.randomUUID())
    const newRun = TaskRunId.make(crypto.randomUUID())
    await prepareBotReply(Task.make({ ...task, runId: oldRun }))
    await claimBotDispatch(task.id, oldRun)
    const question = Schema.decodeUnknownSync(RequestTaskInput)({
      runId: oldRun,
      question: "Which release?",
    }).question
    await writeBotReply(task.id, { question }, oldRun)
    expect((await prepareBotReply(Task.make({ ...task, runId: newRun }))).dispatched).toBe(false)
    expect(await readBotReply(task.id, newRun)).toBeUndefined()
    expect(await claimBotDispatch(task.id, newRun)).toBe(true)
    await writeBotReply(task.id, { result: "Released" }, newRun)
    await cleanupBotReply(task.id, oldRun)
    expect(await readBotReply(task.id, newRun)).toEqual({ result: "Released" })
    await expect(writeBotReply(task.id, { result: "Stale result" }, oldRun)).rejects.toThrow(
      "already finished with a different reply",
    )
  })

  it("accepts retries of the new answer when a restored relay repeats a settled run", async () => {
    const runId = TaskRunId.make(crypto.randomUUID())
    const turn = Task.make({ ...task, runId })
    const original = { result: "Before restore" }
    const restored = { result: "After restore" }
    const nonces = new Set<string>()
    for (const reply of [original, restored]) {
      nonces.add((await prepareBotReply(turn)).nonce)
      await writeBotReply(task.id, reply, runId)
      await cleanupBotReply(task.id, runId)
      await expect(writeBotReply(task.id, reply, runId)).resolves.toBeUndefined()
    }
    expect(nonces.size).toBe(2)
    await expect(writeBotReply(task.id, original, runId)).rejects.toThrow("different reply")

    await prepareBotReply(turn)
    await cleanupBotReply(task.id, runId)
    await expect(writeBotReply(task.id, restored, runId)).rejects.toThrow("No pending")
  })

  it("persists the original deadline and dispatch intent across resumed tasks", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000)
    const prepared = await prepareBotReply(Task.make({ ...task, expiresAt: timestamp }))
    expect(prepared.deadline).toBe(1_000 + 6 * 60 * 60 * 1_000)
    expect(prepared.dispatched).toBe(false)
    expect((await stat(records)).mode & 0o777).toBe(0o700)
    expect((await stat(join(records, `${task.id}.pending.json`))).mode & 0o777).toBe(0o600)
    expect(await claimBotDispatch(task.id)).toBe(true)
    clock.mockReturnValue(prepared.deadline + 1)
    expect(await prepareBotReply(task)).toEqual({ ...prepared, dispatched: true })
    await recordBotAcceptance(task.id)
    await recordBotAcceptance(task.id)
    expect(await prepareBotReply(task)).toEqual({ ...prepared, dispatched: true, accepted: true })
    await expect(writeBotReply(task.id, { result: "late" })).rejects.toThrow("deadline")
    clock.mockReturnValue(2_000)
    expect(await claimBotDispatch(task.id)).toBe(false)
    await expect(
      prepareBotReply(Task.make({ ...task, botId: BotId.make("different-bot") })),
    ).rejects.toThrow("does not match")
    await writeFile(
      join(records, `${task.id}.dispatch.json`),
      JSON.stringify({
        taskId: "44444444-4444-4444-8444-444444444444",
      }),
    )
    await expect(prepareBotReply(task)).rejects.toThrow("Invalid local bot dispatch record")
  })

  it("rejects the first reply at the task deadline even without a connected worker", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000)
    const runId = TaskRunId.make(crypto.randomUUID())
    const expiresAt = Timestamp.make(new Date(2_000).toISOString())
    await prepareBotReply(Task.make({ ...task, runId, expiresAt }))
    clock.mockReturnValue(2_000)
    await expect(writeBotReply(task.id, { result: "late" }, runId)).rejects.toThrow("deadline")
    await expect(claimBotDispatch(task.id, runId)).rejects.toThrow("deadline")
    expect(await readBotReply(task.id, runId)).toBeUndefined()
  })

  it("returns timely results after the task deadline and accepts identical retries", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000)
    const expiresAt = Timestamp.make(new Date(2_000).toISOString())
    await prepareBotReply(Task.make({ ...task, expiresAt }))
    await writeBotReply(task.id, { result: "Complete result" })
    clock.mockReturnValue(2_001)
    expect(await readBotReply(task.id)).toEqual({ result: "Complete result" })
    await expect(writeBotReply(task.id, { result: "Complete result" })).resolves.toBeUndefined()
    await expect(writeBotReply(task.id, { error: "changed" })).rejects.toThrow("different reply")
    expect((await stat(join(records, `${task.id}.reply.json`))).mode & 0o777).toBe(0o600)
  })

  it("publishes one complete reply atomically when submissions race", async () => {
    await prepareBotReply(task)
    await writeFile(join(records, `${task.id}.reply.json.partial.tmp`), '{"reply":')
    expect(await readBotReply(task.id)).toBeUndefined()
    const replies = await Promise.allSettled([
      writeBotReply(task.id, { result: "x".repeat(131_072) }),
      writeBotReply(task.id, { error: "Could not finish" }),
    ])
    expect(replies.filter((reply) => reply.status === "fulfilled")).toHaveLength(1)
    const reply = await readBotReply(task.id)
    expect(reply).toBeDefined()
    expect(reply).toEqual(
      replies[0]?.status === "fulfilled"
        ? { result: "x".repeat(131_072) }
        : { error: "Could not finish" },
    )
    expect((await readdir(records)).filter((name) => name.endsWith(".tmp"))).toEqual([
      `${task.id}.reply.json.partial.tmp`,
    ])
    expect(
      (await Promise.all([claimBotDispatch(task.id), claimBotDispatch(task.id)])).sort(),
    ).toEqual([false, true])
  })

  it.each([undefined, "Same", "Different"])(
    "leaves no plaintext when the worker settles during publication (winner: %s)",
    async (winner) => {
      await prepareBotReply(task)
      const link = Filesystem.link
      const publish = vi.spyOn(Filesystem, "link").mockImplementationOnce(async (file, dest) => {
        if (winner !== undefined) await writeBotReply(task.id, { result: winner })
        await cleanupBotReply(task.id)
        await link(file, dest)
      })
      syncBuiltinESMExports()
      try {
        const reply = writeBotReply(task.id, { result: "Same" })
        if (winner === "Same") await expect(reply).resolves.toBeUndefined()
        else
          await expect(reply).rejects.toThrow(
            winner === undefined ? "No pending" : "different reply",
          )
        expect(await readdir(records)).toEqual(
          winner === undefined ? [] : [`${task.id}.delivered.json`],
        )
      } finally {
        publish.mockRestore()
        syncBuiltinESMExports()
      }
    },
  )

  it("rejects unregistered tasks, oversized replies, and invalid persisted records", async () => {
    expect(await readBotReply(task.id)).toBeUndefined()
    await expect(writeBotReply(task.id, { result: "No manifest" })).rejects.toThrow("No pending")
    await expect(Reflect.apply(readBotReply, undefined, ["../../outside"])).rejects.toThrow()
    await prepareBotReply(task)
    await expect(writeBotReply(task.id, { result: "x".repeat(131_073) })).rejects.toThrow("131072")
    await expect(writeBotReply(task.id, { error: "x".repeat(16_385) })).rejects.toThrow("16384")
    await expect(
      Reflect.apply(writeBotReply, undefined, [task.id, { result: "result", error: "error" }]),
    ).rejects.toThrow("Provide a result")
    await writeBotReply(task.id, { result: "Saved" })
    const path = join(records, `${task.id}.pending.json`)
    const pending = JSON.parse(await readFile(path, "utf8"))
    await writeFile(
      path,
      JSON.stringify({ ...pending, taskId: "44444444-4444-4444-8444-444444444444" }),
    )
    await expect(readBotReply(task.id)).rejects.toThrow("Invalid local bot reply manifest")
    await expect(prepareBotReply(task)).rejects.toThrow("Invalid local bot reply manifest")
  })

  it("isolates configuration directories and removes only the exact task records", async () => {
    await prepareBotReply(task)
    await claimBotDispatch(task.id)
    await writeBotReply(task.id, { error: "Needs input" })
    vi.stubEnv("COHALL_CONFIG", join(directory, "other", "config.json"))
    expect(await readBotReply(task.id)).toBeUndefined()
    await expect(writeBotReply(task.id, { result: "wrong namespace" })).rejects.toThrow(
      "No pending",
    )
    vi.stubEnv("COHALL_CONFIG", join(directory, "config.json"))
    await writeFile(join(records, "keep.txt"), "unrelated")
    const expired = TaskId.make(crypto.randomUUID())
    await writeFile(
      join(records, `${expired}.delivered.json`),
      JSON.stringify({ taskId: expired, digest: "old", settledAt: 0 }),
    )
    await cleanupBotReply(task.id)
    await cleanupBotReply(task.id)
    expect(await readdir(records)).toContain(`${expired}.delivered.json`)
    await cleanupExpiredBotReplies()
    expect((await readdir(records)).sort()).toEqual([`${task.id}.delivered.json`, "keep.txt"])
  })

  it("removes the files of a task that never settled after a week", async () => {
    await prepareBotReply(task)
    await claimBotDispatch(task.id)
    await recordBotAcceptance(task.id)
    await writeBotReply(task.id, { result: "Private answer" })
    await writeFile(join(records, `${task.id}.reply.json.${crypto.randomUUID()}.tmp`), "partial")
    await writeFile(join(records, "keep.txt"), "unrelated")
    const age = async (days: number) => {
      const modified = new Date(Date.now() - days * 24 * 60 * 60 * 1_000)
      for (const name of await readdir(records))
        await utimes(join(records, name), modified, modified)
    }
    await age(6)
    await cleanupExpiredBotReplies()
    expect(await readBotReply(task.id)).toEqual({ result: "Private answer" })
    expect(await readdir(records)).toHaveLength(6)
    await age(8)
    await cleanupExpiredBotReplies()
    expect(await readdir(records)).toEqual(["keep.txt"])
  })

  it("accepts exactly the settled reply until its six-hour retention expires", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000)
    const replies = [
      { result: "Three projects" },
      { error: "Three projects" },
      { question: Schema.decodeUnknownSync(RequestTaskInput.fields.question)("Three projects") },
    ] as const
    const lifetime = 6 * 60 * 60 * 1_000
    for (const reply of replies) {
      clock.mockReturnValue(1_000)
      const id = TaskId.make(crypto.randomUUID())
      await prepareBotReply(Task.make({ ...task, id }))
      await writeBotReply(id, reply)
      await cleanupBotReply(id)
      for (const age of [0, lifetime - 1, lifetime, lifetime + 1]) {
        clock.mockReturnValue(1_000 + age)
        for (const retry of replies) {
          const attempt = writeBotReply(id, retry)
          if (age >= lifetime) await expect(attempt).rejects.toThrow("No pending")
          else if (retry === reply) await expect(attempt).resolves.toBeUndefined()
          else await expect(attempt).rejects.toThrow("already finished with a different reply")
        }
      }
      await cleanupExpiredBotReplies()
      expect(await readdir(records)).not.toContain(`${id}.delivered.json`)
    }
  })

  it("quotes callback commands and lets the CLI reply without relay credentials", async () => {
    const configPath = join(directory, "space ' $(touch should-not-exist)", "config.json")
    vi.stubEnv("COHALL_CONFIG", configPath)
    const prepared = await prepareBotReply(task)
    const bin = join(directory, "bin")
    await mkdir(bin)
    await writeFile(join(bin, "cohall"), '#!/bin/sh\nprintf "%s\\n" "$COHALL_CONFIG" "$@"\n', {
      mode: 0o755,
    })
    const quoted = await executeFile("/bin/sh", ["-c", `${prepared.command} reply ${task.id}`], {
      cwd: directory,
      env: { ...process.env, PATH: bin },
    })
    expect(quoted.stdout.trimEnd().split("\n")).toEqual([configPath, "reply", task.id])
    const replyPath = join(directory, "message.txt")
    const message = `A private completed result ${"é".repeat(70_000)}`
    await writeFile(replyPath, message)
    const response = await executeFile(
      "node",
      ["bin/cohall.js", "reply", task.id, "--message-file", replyPath],
      {
        cwd: process.cwd(),
        env: { PATH: process.env.PATH, COHALL_CONFIG: configPath },
      },
    )
    expect(JSON.parse(response.stdout)).toEqual({ submitted: true, task_id: task.id })
    expect(response.stdout).not.toContain("private completed result")
    expect(await readBotReply(task.id)).toEqual({ result: message })
    await cleanupBotReply(task.id)
    await prepareBotReply(task)
    const stdinOutput = await new Promise<string>((resolve, reject) => {
      const child = execFile(
        "node",
        ["bin/cohall.js", "reply", task.id, "--message", "-"],
        {
          cwd: process.cwd(),
          env: { PATH: process.env.PATH, COHALL_CONFIG: configPath },
        },
        (error, stdout) => (error === null ? resolve(stdout) : reject(error)),
      )
      child.stdin?.end("Result from stdin")
    })
    expect(JSON.parse(stdinOutput)).toMatchObject({ submitted: true })
    expect(await readBotReply(task.id)).toEqual({ result: "Result from stdin" })
    await cleanupBotReply(task.id)
    await prepareBotReply(task)
    await executeFile(
      "node",
      ["bin/cohall.js", "reply", task.id, "--error", "Needs clarification"],
      {
        cwd: process.cwd(),
        env: { PATH: process.env.PATH, COHALL_CONFIG: configPath },
      },
    )
    expect(await readBotReply(task.id)).toEqual({ error: "Needs clarification" })
  })
})
