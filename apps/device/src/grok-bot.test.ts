import { BotId, Task, makeDeviceId, makeTaskId, makeThreadId, now } from "@cohall/protocol"
import { Schema } from "effect"
import { execFile, execFileSync } from "node:child_process"
import { EventEmitter } from "node:events"
import { constants } from "node:fs"
import { chmod, mkdtemp, open, rm, symlink, writeFile } from "node:fs/promises"
import { createServer, type Server, type ServerResponse } from "node:http"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { promisify } from "node:util"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { BotReply } from "./bot-replies.ts"
import { discoverGrokBots, runGrokBot } from "./grok-bot.ts"

const replies = vi.hoisted(() => ({
  receipts: new Map<string, BotReply>(),
  deadlines: new Map<string, number>(),
  dispatched: new Set<string>(),
  accepted: new Set<string>(),
  reads: 0,
  watch:
    vi.fn<
      (_task: Task, notify: () => void, onError?: () => void) => { close: () => void } | undefined
    >(),
}))
vi.mock("./bot-replies.ts", () => ({
  watchBotReply: replies.watch,
  prepareBotReply: async (task: Task) => {
    const deadline = replies.deadlines.get(task.id) ?? Date.now() + 6 * 60 * 60 * 1000
    replies.deadlines.set(task.id, deadline)
    return {
      deadline,
      nonce: task.id,
      command: "COHALL_CONFIG='/tmp/test cohall/config.json' cohall",
      dispatched: replies.dispatched.has(task.id),
      accepted: replies.accepted.has(task.id),
    }
  },
  readBotReply: async (id: string) => {
    replies.reads += 1
    return replies.receipts.get(id)
  },
  claimBotDispatch: async (id: string) => {
    if (replies.dispatched.has(id)) return false
    replies.dispatched.add(id)
    return true
  },
  recordBotAcceptance: async (id: string) => void replies.accepted.add(id),
}))

const changes = new EventEmitter()
const saveReply = (task: Task, reply: BotReply) => {
  replies.receipts.set(task.id, reply)
  changes.emit(task.id)
}

beforeEach(() => {
  replies.watch.mockReset().mockImplementation((task, notify) => {
    changes.on(task.id, notify)
    return { close: () => changes.off(task.id, notify) }
  })
  replies.receipts.clear()
  replies.deadlines.clear()
  replies.dispatched.clear()
  replies.accepted.clear()
  replies.reads = 0
})

const directories: Array<string> = []
const servers: Array<Server> = []
const Args = Schema.Record(Schema.String, Schema.Unknown)
const makeTask = () =>
  Task.make({
    id: makeTaskId(),
    threadId: makeThreadId(),
    targetDeviceId: makeDeviceId(),
    botId: BotId.make("reacher-id"),
    provider: "grok-bot",
    prompt: "Check the project",
    context: "Only inspect it",
    status: "running",
    createdAt: now(),
    updatedAt: now(),
  })
const bot = { id: "reacher-id", name: "Reacher", isRunning: false }
const accepted = (echoEntryId = "echo") => ({
  outcome: "found",
  record: { status: "accepted", echoEntryId },
})
type Request = { method: string; args: typeof Args.Type; authorization: string | undefined }
const gateway = async (
  respond: (request: Request, response: ServerResponse) => unknown | Promise<unknown>,
) => {
  const calls: Array<Request> = []
  const server = createServer((request, response) => {
    void (async () => {
      const chunks: Array<Buffer> = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const call = {
        method: request.url?.replace("/api/", "") ?? "",
        args: Schema.decodeUnknownSync(Args)(JSON.parse(Buffer.concat(chunks).toString("utf8"))),
        authorization: request.headers.authorization,
      }
      calls.push(call)
      const result = await respond(call, response)
      if (!response.writableEnded) response.end(JSON.stringify(result))
    })().catch(() => {
      response.statusCode = 500
      response.end("fixture error")
    })
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (address === null || typeof address === "string") throw new Error("Missing fixture address")
  const directory = await mkdtemp(join(tmpdir(), "cohall-grok-test-"))
  directories.push(directory)
  const path = join(directory, "gateway.json")
  const discovery = { port: address.port, token: "private-gateway-token", pid: 123, startedAt: 1 }
  await writeFile(path, JSON.stringify(discovery))
  return { path, calls, discovery }
}

afterEach(async () => {
  changes.removeAllListeners()
  vi.useRealTimers()
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections()
          server.close(() => resolve())
        }),
    ),
  )
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })))
})

describe("Grok Bot gateway", () => {
  it("discovers bots only from an available discovery file", async () => {
    const fixture = await gateway(() => [bot])
    for (const path of [dirname(fixture.path), `${fixture.path}.missing`]) {
      await expect(discoverGrokBots(path)).rejects.toThrow("Cannot read Grok Bot gateway discovery")
    }
    expect(fixture.calls).toHaveLength(0)
    await expect(discoverGrokBots(fixture.path)).resolves.toEqual([{ id: bot.id, name: bot.name }])
  })

  it.skipIf(process.platform === "win32")(
    "rejects a discovery FIFO without waiting for a writer",
    async () => {
      const directory = await mkdtemp(join(tmpdir(), "cohall-grok-fifo-"))
      directories.push(directory)
      const path = join(directory, "gateway.json")
      execFileSync("mkfifo", [path])
      const blocked = Symbol("Discovery waited for a FIFO writer")
      let timer: ReturnType<typeof setTimeout> | undefined
      const reading = discoverGrokBots(path).then(
        () => undefined,
        (cause: unknown) => cause,
      )
      const outcome = await Promise.race([
        reading,
        new Promise<typeof blocked>((resolve) => {
          timer = setTimeout(() => resolve(blocked), 5_000)
        }),
      ])
      try {
        expect(outcome).toEqual(
          expect.objectContaining({
            message: expect.stringContaining("Cannot read Grok Bot gateway discovery"),
          }),
        )
      } finally {
        clearTimeout(timer)
        if (outcome === blocked) {
          const writer = await open(path, constants.O_RDWR | constants.O_NONBLOCK)
          try {
            await reading
          } finally {
            await writer.close()
          }
        }
      }
    },
  )

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "fails at once, with the reason, when it may not read the discovery file",
    async () => {
      const fixture = await gateway(() => [bot])
      await chmod(fixture.path, 0o000)
      const reason = `no permission to read the Grok Bot gateway discovery file. User ID ${process.getuid?.()} owns it, with mode 000`
      await expect(discoverGrokBots(fixture.path)).rejects.toThrow(reason)
      await expect(
        runGrokBot(fixture.path, makeTask(), new AbortController().signal),
      ).rejects.toThrow(reason)
    },
  )

  it.skipIf(process.platform === "win32")(
    "reads a discovery symlink to a regular file",
    async () => {
      const fixture = await gateway(() => [bot])
      const path = `${fixture.path}.link`
      await symlink(fixture.path, path)
      await expect(discoverGrokBots(path)).resolves.toEqual([{ id: bot.id, name: bot.name }])
    },
  )

  it("lists every bot when a bot or group has a missing or overlong name", async () => {
    const fixture = await gateway(() => [
      bot,
      { id: "unnamed-id" },
      { id: "blank-id", name: " " },
      { id: "long-id", name: "x".repeat(140) },
      { id: "group-id", name: "", isGroup: true },
      { id: "long-group-id", name: "Reacher, Scout, ".repeat(10), isGroup: true },
    ])
    await expect(discoverGrokBots(fixture.path)).resolves.toEqual([
      { id: bot.id, name: bot.name },
      { id: "unnamed-id", name: "unnamed-id" },
      { id: "blank-id", name: "blank-id" },
      { id: "long-id", name: "x".repeat(128) },
    ])
  })

  it("discovers all named bots, including hidden bots, without credentials or groups", async () => {
    const fixture = await gateway(() => [
      bot,
      {
        ...bot,
        id: "scout-id",
        name: "X Scout",
        isHiddenFromSidebar: true,
        description: "Find ideas",
      },
      { ...bot, id: "group-id", name: "Team", isGroup: true },
    ])
    await expect(discoverGrokBots(fixture.path)).resolves.toEqual([
      { id: "reacher-id", name: "Reacher" },
      { id: "scout-id", name: "X Scout", description: "Find ideas" },
    ])
    expect(fixture.calls[0]?.authorization).toBe("Bearer private-gateway-token")
  })

  it("keeps the last complete character in long bot descriptions", async () => {
    const prefix = "a".repeat(510)
    const fixture = await gateway(() => [
      { ...bot, description: `${prefix}𐐷more` },
      { ...bot, id: "second", description: `${prefix}b𐐷more` },
    ])
    const bots = await discoverGrokBots(fixture.path)
    expect(bots.map((item) => item.description)).toEqual([`${prefix}𐐷`, `${prefix}b`])
  })

  it.each(["example.com", "192.168.1.2", "127.0.0.1@evil.test", "127.1", "::ffff:192.168.1.1"])(
    "rejects non-loopback host %s before contacting it",
    async (host) => {
      const fixture = await gateway(() => [bot])
      await writeFile(fixture.path, JSON.stringify({ ...fixture.discovery, host }))
      await expect(discoverGrokBots(fixture.path)).rejects.toThrow("loopback")
      expect(fixture.calls).toHaveLength(0)
    },
  )

  it("maps wildcard listen addresses to loopback and bounds/redacts invalid discovery", async () => {
    const fixture = await gateway(() => [bot])
    await writeFile(fixture.path, JSON.stringify({ ...fixture.discovery, host: "0.0.0.0" }))
    await expect(discoverGrokBots(fixture.path)).resolves.toHaveLength(1)
    await writeFile(fixture.path, `{"token":"private-gateway-token",${" ".repeat(65_536)}`)
    const error = await discoverGrokBots(fixture.path).catch((cause: unknown) => String(cause))
    expect(error).toContain("Cannot read")
    expect(error).not.toContain("private-gateway-token")
  })

  it("does not follow redirects or forward the gateway token", async () => {
    const target = await gateway(() => [bot])
    const source = await gateway((_request, response) => {
      response.writeHead(307, {
        location: `http://127.0.0.1:${target.discovery.port}/api/listAgents`,
      })
      response.end()
    })
    await expect(discoverGrokBots(source.path)).rejects.toThrow("listAgents failed")
    expect(target.calls).toHaveLength(0)
  })

  it("contacts the gateway directly while doctor uses the environment proxy for the relay", async () => {
    const fixture = await gateway(() => [bot])
    const requests: Array<string | undefined> = []
    const proxy = createServer((request, response) => {
      requests.push(request.url)
      response.writeHead(403).end()
    })
    proxy.on("connect", (request, socket) => {
      requests.push(request.url)
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n")
    })
    servers.push(proxy)
    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve))
    const address = proxy.address()
    if (address === null || typeof address === "string") throw new Error("Missing proxy address")
    const host = `127.0.0.1:${address.port}`
    const home = dirname(fixture.path)
    await promisify(execFile)(process.execPath, ["bin/cohall.js", "doctor"], {
      env: {
        HOME: home,
        COHALL_CONFIG: join(home, "config.json"),
        COHALL_GROK_GATEWAY: fixture.path,
        COHALL_RELAY_URL: `http://${host}`,
        NODE_USE_ENV_PROXY: "1",
        HTTP_PROXY: `http://${host}`,
        NO_PROXY: "",
      },
    })
    expect(requests).toEqual([expect.stringContaining(host)])
    expect(fixture.calls).toEqual([
      { method: "listAgents", args: {}, authorization: "Bearer private-gateway-token" },
    ])
  })

  it("closes a stalled response body at the RPC timeout", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const started = Promise.withResolvers<void>()
    const closed = Promise.withResolvers<void>()
    const fixture = await gateway(async (_request, response) => {
      response.once("close", closed.resolve)
      response.write("[")
      started.resolve()
      await closed.promise
    })
    const failed = expect(discoverGrokBots(fixture.path)).rejects.toThrow("listAgents failed")
    await started.promise
    await vi.advanceTimersByTimeAsync(20_000)
    await failed
    await closed.promise
  })

  it("rejects oversized responses without exposing response content", async () => {
    const fixture = await gateway(() => ({ private: "private-gateway-token".repeat(220_000) }))
    const error = await discoverGrokBots(fixture.path).catch((cause: unknown) => String(cause))
    expect(error).toContain("response exceeded 4 MiB")
    expect(error).not.toContain("private-gateway-token")
  })

  it("sends to the native bot with delegation and callback instructions, completing only from its receipt", async () => {
    const task = makeTask()
    const fixture = await gateway(({ method, args }) => {
      if (method === "promptAcceptanceStatus") return { outcome: "not-found" }
      if (method === "listAgents") return [{ ...bot, harness: "temporal" }]
      expect(method).toBe("sendPrompt")
      expect(args.clientNonce).toBe(task.id)
      expect(args.directAddressedAcceptance).toBe(true)
      expect(args.prompt).toContain(task.context)
      expect(args.prompt).toContain(`--parent ${task.id}`)
      expect(args.prompt).toContain(`cohall reply ${task.id} --message-file`)
      for (const command of ["devices", "delegate", "reply"]) {
        expect(args.prompt).toContain(
          `COHALL_CONFIG='/tmp/test cohall/config.json' cohall ${command}`,
        )
      }
      saveReply(task, { result: "Finished by Reacher" })
      return { accepted: true }
    })
    await expect(runGrokBot(fixture.path, task, new AbortController().signal)).resolves.toEqual({
      result: "Finished by Reacher",
    })
    expect(fixture.calls.filter((call) => call.method === "sendPrompt")).toHaveLength(1)
    expect(fixture.calls.some((call) => call.method.includes("Transcript"))).toBe(false)
  })

  it.each([400, 401, 403, 404, 410, 422])(
    "fails immediately on a definitive sendPrompt refusal (HTTP %s)",
    async (status) => {
      const task = makeTask()
      const fixture = await gateway(({ method }, response) => {
        if (method === "promptAcceptanceStatus") return { outcome: "not-found" }
        if (method === "listAgents") return [bot]
        response.statusCode = status
        return { error: "No such agent" }
      })
      await expect(runGrokBot(fixture.path, task, new AbortController().signal)).rejects.toThrow(
        `Grok Bot refused this task (HTTP ${status}); the prompt was not delivered`,
      )
      expect(fixture.calls.filter((call) => call.method === "sendPrompt")).toHaveLength(1)
    },
  )

  it("recovers a durable receipt without needing the gateway, even after its original deadline", async () => {
    const task = makeTask()
    replies.deadlines.set(task.id, Date.now() - 1000)
    saveReply(task, { result: "Saved before restart" })
    await expect(runGrokBot(undefined, task, new AbortController().signal)).resolves.toEqual({
      result: "Saved before restart",
    })
  })

  it.each([502, 503, 504, "reset"] as const)(
    "retries transient preflight failure %s with backoff before accepting the task",
    async (failure) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
      const task = makeTask()
      const attempts: Array<number> = []
      const fixture = await gateway(({ method }, response) => {
        if (method === "listAgents") return [bot]
        if (method === "sendPrompt") {
          saveReply(task, { result: "Gateway recovered" })
          return { accepted: true }
        }
        expect(method).toBe("promptAcceptanceStatus")
        // Wait for the real HTTP response before advancing the retry clock.
        const requestedAt = Date.now()
        response.once("close", () => attempts.push(requestedAt))
        if (attempts.length < 2) {
          if (failure === "reset") response.destroy()
          else response.statusCode = failure
          return {}
        }
        return { outcome: "not-found" }
      })
      const controller = new AbortController()
      let done = false
      const running = runGrokBot(fixture.path, task, controller.signal)
      const observed = running.then(
        (value) => {
          done = true
          return { value }
        },
        (error: unknown) => {
          done = true
          return { error }
        },
      )
      try {
        await vi.waitFor(() => expect(attempts).toHaveLength(1), { interval: 10 })
        await vi.advanceTimersByTimeAsync(1000)
        await vi.waitFor(() => expect(attempts).toHaveLength(2), { interval: 10 })
        await vi.advanceTimersByTimeAsync(2000)
        await vi.waitFor(() => expect(done).toBe(true), { timeout: 5000 })
        await expect(observed).resolves.toEqual({ value: { result: "Gateway recovered" } })
        expect(attempts).toHaveLength(4)
        expect(attempts[1]! - attempts[0]!).toBeGreaterThanOrEqual(1000)
        expect(attempts[2]! - attempts[1]!).toBeGreaterThanOrEqual(2000)
        expect(fixture.calls.filter((call) => call.method === "sendPrompt")).toHaveLength(1)
      } finally {
        controller.abort()
        await running.catch(() => undefined)
      }
    },
  )

  it.each(["startup", "before dispatch", "never restored"])(
    "waits up to two minutes for the gateway discovery file (%s)",
    async (missing) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
      const task = makeTask()
      let lookups = 0
      const fixture = await gateway(async ({ method }) => {
        if (method === "promptAcceptanceStatus") {
          if (lookups === 1 && missing === "before dispatch") await writeFile(fixture.path, "")
          lookups += 1
          return { outcome: "not-found" }
        }
        if (method === "listAgents") return [bot]
        saveReply(task, { result: "Gateway started" })
        return { accepted: true }
      })
      if (missing !== "before dispatch") await writeFile(fixture.path, "")
      let settled: unknown
      void runGrokBot(fixture.path, task, new AbortController().signal).then(
        (value) => {
          settled = value
        },
        (error: unknown) => {
          settled = String(error)
        },
      )
      if (missing === "before dispatch") await vi.waitFor(() => expect(lookups).toBe(2))
      for (let second = 0; second < 60 && settled === undefined; second++) {
        await vi.advanceTimersByTimeAsync(1_000)
        await new Promise((resolve) => setImmediate(resolve))
      }
      expect(settled).toBeUndefined()
      expect(replies.dispatched.has(task.id)).toBe(false)
      const appears = missing !== "never restored"
      if (appears) await writeFile(fixture.path, JSON.stringify(fixture.discovery))

      // Give real file reads time to finish between retries on the simulated clock.
      const limit = Date.now() + 65_000
      await vi.waitFor(
        async () => {
          if (Date.now() < limit) await vi.advanceTimersByTimeAsync(5_000)
          expect(settled).toBeDefined()
        },
        { interval: 20, timeout: 5_000 },
      )
      expect(settled).toEqual(
        appears
          ? { result: "Gateway started" }
          : expect.stringContaining("Cannot read Grok Bot gateway discovery"),
      )
      expect(fixture.calls.filter(({ method }) => method === "sendPrompt")).toHaveLength(
        appears ? 1 : 0,
      )
    },
  )

  it.each(["promptAcceptanceStatus", "listAgents"] as const)(
    "recovers after a five-minute freeze during %s and sends only once on redelivery",
    async (blockedRead) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
      const task = makeTask()
      let ready = false
      const fixture = await gateway(({ method }, response) => {
        if (method === blockedRead && !ready) {
          response.statusCode = 503
          return {}
        }
        if (method === "promptAcceptanceStatus") return { outcome: "not-found" }
        if (method === "listAgents") return [bot]
        saveReply(task, { result: "Completed after waking" })
        return { accepted: true }
      })
      const controller = new AbortController()
      let settled = false
      const running = runGrokBot(fixture.path, task, controller.signal)
      const observed = running.then(
        (value) => {
          settled = true
          return { value }
        },
        (error: unknown) => {
          settled = true
          return { error }
        },
      )
      try {
        await vi.waitFor(() =>
          expect(fixture.calls.some(({ method }) => method === blockedRead)).toBe(true),
        )
        vi.setSystemTime(Date.now() + 5 * 60_000)
        ready = true
        await vi.advanceTimersByTimeAsync(5_000)
        await vi.waitFor(() => expect(settled).toBe(true))
        expect(await observed).toEqual({ value: { result: "Completed after waking" } })
        expect(await runGrokBot(fixture.path, task, controller.signal)).toEqual({
          result: "Completed after waking",
        })
        expect(fixture.calls.filter(({ method }) => method === "sendPrompt")).toHaveLength(1)
      } finally {
        controller.abort()
        await running.catch(() => undefined)
      }
    },
  )

  it("claims one dispatch when the same task is redelivered concurrently", async () => {
    const task = makeTask()
    const fixture = await gateway(({ method }) => {
      if (method === "promptAcceptanceStatus") return { outcome: "not-found" }
      if (method === "listAgents") return [bot]
      saveReply(task, { result: "One execution" })
      return { accepted: true }
    })
    const controller = new AbortController()
    try {
      expect(
        await Promise.all([
          runGrokBot(fixture.path, task, controller.signal),
          runGrokBot(fixture.path, task, controller.signal),
        ]),
      ).toEqual([{ result: "One execution" }, { result: "One execution" }])
      expect(fixture.calls.filter(({ method }) => method === "sendPrompt")).toHaveLength(1)
    } finally {
      controller.abort()
    }
  })

  it.each([400, 401, 429, 500, "json", "schema"] as const)(
    "does not retry permanent preflight failure %s",
    async (failure) => {
      const task = makeTask()
      const fixture = await gateway((_request, response) => {
        if (typeof failure === "number") response.statusCode = failure
        if (failure === "json") response.end("not JSON: private-gateway-token")
        return { invalid: "private-gateway-token" }
      })
      const error = await runGrokBot(fixture.path, task, new AbortController().signal).catch(
        (cause: unknown) => String(cause),
      )
      expect(error).toContain(typeof failure === "number" ? `HTTP ${failure}` : "invalid")
      expect(error).not.toContain("private-gateway-token")
      expect(fixture.calls.map((call) => call.method)).toEqual(["promptAcceptanceStatus"])
    },
  )

  it.each([2000, 30_000])(
    "bounds gateway recovery by the saved %s ms reply deadline",
    async (budget) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
      const task = makeTask()
      const start = Date.now()
      replies.deadlines.set(task.id, start + budget)
      const attempts: Array<number> = []
      const fixture = await gateway((_request, response) => {
        const requestedAt = Date.now()
        response.once("close", () => attempts.push(requestedAt))
        response.statusCode = 502
        return {}
      })
      const controller = new AbortController()
      let failure: unknown
      const running = runGrokBot(fixture.path, task, controller.signal).catch((cause: unknown) => {
        failure = cause
      })
      try {
        await vi.waitFor(() => expect(attempts).toHaveLength(1), { interval: 10 })
        await vi.advanceTimersByTimeAsync(1000)
        await vi.waitFor(() => expect(attempts).toHaveLength(2), { interval: 10 })
        if (budget === 30_000) {
          for (const [delay, count] of [
            [2000, 3],
            [4000, 4],
            [5000, 5],
            [5000, 6],
            [5000, 7],
            [5000, 8],
          ] as const) {
            await vi.advanceTimersByTimeAsync(delay)
            await vi.waitFor(() => expect(attempts).toHaveLength(count), { interval: 10 })
          }
        }
        await vi.advanceTimersByTimeAsync(budget === 2000 ? 1000 : 3000)
        await vi.waitFor(() => expect(failure).toBeDefined())
        expect(String(failure)).toContain("Timed out waiting for the bot")
        expect(Date.now() - start).toBeGreaterThanOrEqual(budget)
        expect(attempts).toHaveLength(budget === 2000 ? 2 : 8)
        expect(attempts.every((time) => time < start + budget)).toBe(true)
        expect(replies.dispatched.has(task.id)).toBe(false)
      } finally {
        controller.abort()
        await running
      }
    },
  )

  it.each(["accepted", "pending"])("resumes a %s prompt without sending again", async (status) => {
    const task = makeTask()
    const fixture = await gateway(() => {
      saveReply(task, { result: "Existing bot task replied" })
      return { outcome: "found", record: { status } }
    })
    await expect(runGrokBot(fixture.path, task, new AbortController().signal)).resolves.toEqual({
      result: "Existing bot task replied",
    })
    expect(fixture.calls.map((call) => call.method)).toEqual(["promptAcceptanceStatus"])
  })

  it("reconciles an ambiguous send without resending", async () => {
    const task = makeTask()
    let sent = false
    const fixture = await gateway(({ method }, response) => {
      if (method === "promptAcceptanceStatus") {
        if (!sent) return { outcome: "not-found" }
        saveReply(task, { result: "Accepted despite lost acknowledgement" })
        return accepted()
      }
      if (method === "listAgents") return [bot]
      sent = true
      response.statusCode = 502
      return { secret: "private-gateway-token" }
    })
    await expect(
      runGrokBot(fixture.path, task, new AbortController().signal),
    ).resolves.toMatchObject({ result: "Accepted despite lost acknowledgement" })
    expect(fixture.calls.filter((call) => call.method === "sendPrompt")).toHaveLength(1)
  })

  it.each([false, true])(
    "reports a delayed rejection after pending acceptance (resumed=%s)",
    async (resumed) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
      const task = makeTask()
      let sent = resumed
      let pendingLookups = 0
      if (resumed) replies.dispatched.add(task.id)
      const fixture = await gateway(({ method }, response) => {
        if (method === "listAgents") return [bot]
        if (method === "promptAcceptanceStatus") {
          if (!sent) return { outcome: "not-found" }
          pendingLookups += 1
          return {
            outcome: "found",
            record: { status: pendingLookups === 1 ? "pending" : "rejected" },
          }
        }
        sent = true
        response.statusCode = 502
        return {}
      })
      const controller = new AbortController()
      let failure: unknown
      const running = runGrokBot(fixture.path, task, controller.signal).catch((cause: unknown) => {
        failure = cause
      })
      try {
        await vi.waitFor(
          async () => {
            await vi.advanceTimersByTimeAsync(1_000)
            expect(failure).toMatchObject({ message: expect.stringContaining("rejected") })
          },
          { interval: 5, timeout: 10_000 },
        )
        expect(fixture.calls.filter((call) => call.method === "sendPrompt")).toHaveLength(
          resumed ? 0 : 1,
        )
      } finally {
        controller.abort()
        await running
      }
    },
  )

  it("receives a callback while resumed acceptance lookup is stalled and aborts the lookup", async () => {
    const task = makeTask()
    replies.dispatched.add(task.id)
    const lookupClosed = Promise.withResolvers<void>()
    const fixture = await gateway(async ({ method }, response) => {
      expect(method).toBe("promptAcceptanceStatus")
      saveReply(task, { result: "Completed while gateway stalled" })
      response.once("close", lookupClosed.resolve)
      await lookupClosed.promise
      return {}
    })
    await expect(runGrokBot(fixture.path, task, new AbortController().signal)).resolves.toEqual({
      result: "Completed while gateway stalled",
    })
    await lookupClosed.promise
    expect(fixture.calls.map((call) => call.method)).toEqual(["promptAcceptanceStatus"])
  })

  it("receives a callback while the gateway's original send response is stalled", async () => {
    const task = makeTask()
    const sendClosed = Promise.withResolvers<void>()
    const fixture = await gateway(async ({ method }, response) => {
      if (method === "promptAcceptanceStatus") return { outcome: "not-found" }
      if (method === "listAgents") return [bot]
      saveReply(task, { result: "Finished before the HTTP acknowledgement" })
      response.once("close", sendClosed.resolve)
      await sendClosed.promise
      return {}
    })
    const signal = AbortSignal.timeout(5_000)
    await expect(runGrokBot(fixture.path, task, signal)).resolves.toEqual({
      result: "Finished before the HTTP acknowledgement",
    })
    await sendClosed.promise
    expect(fixture.calls.filter((call) => call.method === "sendPrompt")).toHaveLength(1)
  })

  it("stops acceptance checks once accepted and still waits for the callback", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
    const task = makeTask()
    replies.dispatched.add(task.id)
    let lookups = 0
    const fixture = await gateway(() => {
      lookups += 1
      return accepted()
    })
    const controller = new AbortController()
    let completed = false
    const running = runGrokBot(fixture.path, task, controller.signal).then((result) => {
      completed = true
      return result
    })
    try {
      await vi.waitFor(() => expect(lookups).toBe(1))
      await vi.advanceTimersByTimeAsync(6000)
      expect(lookups).toBe(1)
      expect(completed).toBe(false)
      saveReply(task, { result: "Completed after acceptance" })
      await vi.advanceTimersByTimeAsync(1000)
      await expect(running).resolves.toEqual({
        result: "Completed after acceptance",
      })
      expect(lookups).toBe(1)
      expect(fixture.calls.some((call) => call.method === "sendPrompt")).toBe(false)
    } finally {
      controller.abort()
      await running.catch(() => undefined)
    }
  })

  it.each(["watch", "poll"])(
    "picks up a delayed reply after restart without a gateway (%s)",
    async (method) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
      const task = makeTask()
      replies.dispatched.add(task.id)
      if (method === "poll") replies.watch.mockReturnValueOnce(undefined)
      const controller = new AbortController()
      const running = runGrokBot(undefined, task, controller.signal)
      try {
        await vi.advanceTimersByTimeAsync(0)
        expect(changes.listenerCount(task.id)).toBe(method === "watch" ? 1 : 0)
        saveReply(task, { result: "Replied after the worker restarted" })
        if (method === "poll") await vi.advanceTimersByTimeAsync(250)
        await expect(running).resolves.toEqual({ result: "Replied after the worker restarted" })
        expect(changes.listenerCount(task.id)).toBe(0)
      } finally {
        controller.abort()
        await running.catch(() => undefined)
      }
    },
  )

  it("backs off fallback polling while directory watching is healthy and resumes 250ms polling on watcher error", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
    const task = makeTask()
    replies.dispatched.add(task.id)
    let triggerError: (() => void) | undefined
    replies.watch.mockImplementationOnce((_task, notify, onError) => {
      changes.on(task.id, notify)
      triggerError = onError
      return { close: () => changes.off(task.id, notify) }
    })
    const controller = new AbortController()
    const running = runGrokBot(undefined, task, controller.signal)
    try {
      await vi.advanceTimersByTimeAsync(10_000)
      // Initial check before preparing + first loop read + 2 backed-off 5s checks (4 reads vs 40+ at 250ms).
      expect(replies.reads).toBeLessThanOrEqual(5)

      triggerError?.()
      await vi.advanceTimersByTimeAsync(0)
      replies.receipts.set(task.id, { result: "Recovered via fallback poll" })
      await vi.advanceTimersByTimeAsync(250)
      await expect(running).resolves.toEqual({ result: "Recovered via fallback poll" })
    } finally {
      controller.abort()
      await running.catch(() => undefined)
    }
  })

  it.each(["not-found", "unknown-durability", "unavailable"])(
    "awaits the receipt without resending after an ambiguous send and %s acceptance",
    async (outcome) => {
      const task = makeTask()
      let sent = false
      let callback: ReturnType<typeof setTimeout> | undefined
      const fixture = await gateway(({ method }, response) => {
        if (method === "listAgents") return [bot]
        if (method === "promptAcceptanceStatus") {
          if (!sent) return { outcome: "not-found" }
          callback = setTimeout(() => {
            saveReply(task, { result: "Completed despite missing acknowledgement" })
          }, 50)
          if (outcome === "unavailable") response.statusCode = 503
          return { outcome }
        }
        sent = true
        response.statusCode = 502
        return {}
      })
      try {
        await expect(runGrokBot(fixture.path, task, new AbortController().signal)).resolves.toEqual(
          {
            result: "Completed despite missing acknowledgement",
          },
        )
        expect(fixture.calls.filter((call) => call.method === "sendPrompt")).toHaveLength(1)
      } finally {
        clearTimeout(callback)
      }
    },
  )

  it.each([
    { resumed: false, deliveries: 1 },
    { resumed: true, deliveries: 1 },
    { resumed: false, deliveries: 0 },
  ])(
    "sends a prompt the gateway never received once more (resumed=$resumed, deliveries=$deliveries)",
    async ({ resumed, deliveries }) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
      const task = makeTask()
      if (resumed) replies.dispatched.add(task.id)
      let failuresLeft = deliveries === 0 ? Infinity : resumed ? 0 : 1
      const fixture = await gateway(({ method }, response) => {
        if (method === "listAgents") return [bot]
        if (method === "promptAcceptanceStatus") return { outcome: "not-found" }
        if (failuresLeft > 0) {
          failuresLeft -= 1
          response.statusCode = 503
          return {}
        }
        setTimeout(() => saveReply(task, { result: "Delivered" }), 100)
        return { accepted: true }
      })
      const controller = new AbortController()
      let outcome: unknown
      const running = runGrokBot(fixture.path, task, controller.signal).then(
        ({ result }) => (outcome = result),
        (cause: Error) => (outcome = cause.message),
      )
      try {
        await vi.waitFor(
          async () => {
            await vi.advanceTimersByTimeAsync(1_000)
            expect(outcome).toBeDefined()
          },
          { interval: 5, timeout: 10_000 },
        )
        expect(outcome).toEqual(
          deliveries === 1 ? "Delivered" : expect.stringContaining("did not receive this task"),
        )
        const sent = fixture.calls.filter((call) => call.method === "sendPrompt")
        expect(sent).toHaveLength(resumed ? 1 : 2)
        expect(new Set(sent.map((call) => call.args.clientNonce)).size).toBe(1)
      } finally {
        controller.abort()
        await running
      }
    },
  )

  it("never resends an accepted prompt after its gateway forgets it", async () => {
    const task = makeTask()
    const controller = new AbortController()
    const first = await gateway(({ method }) => {
      if (method === "listAgents") return [bot]
      if (method === "promptAcceptanceStatus") return { outcome: "not-found" }
      return { accepted: true }
    })
    const interrupted = runGrokBot(first.path, task, controller.signal).catch(() => undefined)
    await vi.waitFor(() => expect(replies.accepted.has(task.id)).toBe(true))
    controller.abort()
    await interrupted

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
    const restarted = runGrokBot(first.path, task, new AbortController().signal)
    for (let second = 0; second < 60; second += 1) {
      await vi.advanceTimersByTimeAsync(1_000)
      await new Promise((resolve) => setImmediate(resolve))
    }
    saveReply(task, { result: "Completed after the restart" })
    await expect(restarted).resolves.toEqual({ result: "Completed after the restart" })
    expect(first.calls.filter((call) => call.method === "sendPrompt")).toHaveLength(1)
  })

  it("fails unknown acceptance without sending", async () => {
    const task = makeTask()
    const fixture = await gateway(() => ({ outcome: "unknown-durability" }))
    await expect(runGrokBot(fixture.path, task, new AbortController().signal)).rejects.toThrow(
      "cannot confirm",
    )
    expect(fixture.calls.map((call) => call.method)).toEqual(["promptAcceptanceStatus"])
  })

  it("reports the bot's explicit error receipt", async () => {
    const task = makeTask()
    saveReply(task, { error: "Reacher needs a repository URL" })
    await expect(runGrokBot(undefined, task, new AbortController().signal)).rejects.toThrow(
      "needs a repository URL",
    )
  })

  it("waits for a callback despite an idle bot and stops only local waiting on abort", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
    const task = makeTask()
    const controller = new AbortController()
    const fixture = await gateway(({ method }) =>
      method === "promptAcceptanceStatus" ? accepted() : [bot],
    )
    let completed = false
    const running = runGrokBot(fixture.path, task, controller.signal).then((result) => {
      completed = true
      return result
    })
    try {
      await vi.waitFor(() => expect(fixture.calls).toHaveLength(1))
      await vi.advanceTimersByTimeAsync(3000)
      expect(completed).toBe(false)
      expect(fixture.calls.map((call) => call.method)).toEqual(["promptAcceptanceStatus"])
      controller.abort()
      await expect(running).rejects.toThrow()
      expect(fixture.calls.some((call) => call.method === "interruptAgentRun")).toBe(false)
    } finally {
      controller.abort()
      await running.catch(() => undefined)
    }
  })

  it.each([false, true])(
    "enforces the saved deadline while waiting (new task=%s), without claiming the upstream task stopped",
    async (fresh) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
      const task = makeTask()
      replies.deadlines.set(task.id, Date.now() + 2000)
      const fixture = await gateway(({ method }) =>
        method === "promptAcceptanceStatus"
          ? fresh
            ? { outcome: "not-found" }
            : accepted()
          : method === "listAgents"
            ? [{ ...bot, isRunning: true }]
            : { accepted: true },
      )
      const controller = new AbortController()
      const running = runGrokBot(fixture.path, task, controller.signal)
      let done = false
      const observed = running.then(
        (value) => {
          done = true
          return { value }
        },
        (error: unknown) => {
          done = true
          return { error }
        },
      )
      try {
        await vi.waitFor(() => expect(fixture.calls.length).toBeGreaterThanOrEqual(fresh ? 2 : 1))
        await vi.waitFor(
          async () => {
            await vi.advanceTimersByTimeAsync(250)
            expect(done).toBe(true)
          },
          { interval: 5, timeout: 5000 },
        )
        await expect(observed).resolves.toMatchObject({
          error: expect.objectContaining({
            message: expect.stringContaining(
              "Timed out waiting for the bot to reply through Cohall; the bot may still be running",
            ),
          }),
        })
        expect(fixture.calls.some((call) => call.method === "interruptAgentRun")).toBe(false)
      } finally {
        controller.abort()
        await running.catch(() => undefined)
      }
    },
  )
})
