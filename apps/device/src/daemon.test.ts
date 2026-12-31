import {
  DeviceId,
  Device,
  AttachmentName,
  BotId,
  DeviceOperation,
  OperationId,
  Task,
  TaskRunId,
  TaskProgressInput,
  RequestTaskInput,
  AnswerTaskInput,
  SocketEvent,
  makeTaskId,
  makeThreadId,
  maxSocketPayloadBytes,
  now,
} from "@cohall/protocol"
import { Cause, Effect, Exit, ManagedRuntime, Schema } from "effect"
import { RelayClient } from "@cohall/client"
import * as Providers from "@cohall/providers"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { type AddressInfo } from "node:net"
import Filesystem from "node:fs/promises"
import { writeFile } from "node:fs/promises"
import { syncBuiltinESMExports } from "node:module"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { WebSocketServer, type WebSocket } from "ws"
import { DeviceConfiguration } from "./config.ts"
import { writeBotReply } from "./bot-replies.ts"
import {
  allowedWorkspace,
  openAllowedWorkspace,
  performDeviceOperation,
  runDaemon,
} from "./daemon.ts"
import { matchesOpenFile } from "./file-identity.ts"
import type { UpgradeOptions, UpgradeResult } from "./upgrade.ts"
import * as Upgrades from "./upgrade.ts"
import * as Grok from "./grok-bot.ts"
import { RelayStore } from "../../relay/src/store.ts"

// Workers keep local task state beside their configuration.
const stateDirectory = await Filesystem.mkdtemp(join(tmpdir(), "cohall-daemon-state-"))
beforeAll(() => {
  vi.stubEnv("COHALL_CONFIG", join(stateDirectory, "config.json"))
})
afterAll(() => Filesystem.rm(stateDirectory, { recursive: true, force: true }))

const servers: Array<WebSocketServer> = []
const workers: Array<ReturnType<typeof startWorker>> = []

const startWorker = (configuration: DeviceConfiguration) => {
  const controller = new AbortController()
  const stopped = Effect.runPromiseExit(runDaemon(configuration), { signal: controller.signal })
  return { controller, stopped }
}

const startServer = async (): Promise<{
  readonly server: WebSocketServer
  readonly relayUrl: string
}> => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 })
  servers.push(server)
  await new Promise<void>((resolve) => server.once("listening", resolve))
  const address = server.address() as AddressInfo
  return { server, relayUrl: `http://127.0.0.1:${address.port}` }
}

const sendConnected = (
  socket: WebSocket,
  features: Partial<
    Pick<
      Extract<SocketEvent, { _tag: "Connected" }>,
      "serverVersion" | "taskAttachments" | "taskClarification"
    >
  > = {},
) => {
  socket.send(
    JSON.stringify({ _tag: "Connected", serverVersion: "test", connectedAt: now(), ...features }),
  )
}

const assignedTask = (prompt: string, turn: Pick<Task, "runId" | "inputAttachmentNames"> = {}) =>
  Task.make({
    id: makeTaskId(),
    threadId: makeThreadId(),
    targetDeviceId: DeviceId.make("11111111-1111-4111-8111-111111111111"),
    prompt,
    provider: "codex",
    status: "assigned",
    createdAt: now(),
    updatedAt: now(),
    ...turn,
  })

const run = (
  relayUrl: string,
  grokGateway?: string,
  providers?: DeviceConfiguration["providers"],
  options: Pick<DeviceConfiguration, "exitOnUpgrade" | "description"> = {},
) => {
  const configuration = DeviceConfiguration.make({
    relayUrl,
    token: "device-token",
    id: DeviceId.make("11111111-1111-4111-8111-111111111111"),
    name: "test-device",
    workspaces: [process.cwd()],
    ...options,
    ...(grokGateway === undefined ? {} : { grokGateway }),
    ...(providers === undefined ? {} : { providers }),
  })
  const worker = startWorker(configuration)
  workers.push(worker)
  return worker
}

afterEach(async () => {
  const running = workers.splice(0)
  for (const { controller } of running) controller.abort()
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          for (const client of server.clients) {
            client.terminate()
          }
          server.close(() => resolve())
        }),
    ),
  )
  const exits = await Promise.all(running.map(({ stopped }) => stopped))
  vi.restoreAllMocks()
  syncBuiltinESMExports()
  for (const exit of exits) {
    if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) throw Cause.squash(exit.cause)
  }
})

describe("device relay connection", () => {
  it("advertises the configured device description to the relay", async () => {
    const { server, relayUrl } = await startServer()
    const hello = Promise.withResolvers<SocketEvent>()
    server.on("connection", (socket) => {
      socket.on("message", (raw) => {
        const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(String(raw)))
        if (event._tag === "Authenticate") {
          sendConnected(socket)
        }
        if (event._tag === "DeviceHello") hello.resolve(event)
      })
    })
    const description = "iOS builds and simulator testing"
    run(relayUrl, undefined, undefined, { description })
    expect(await hello.promise).toMatchObject({
      _tag: "DeviceHello",
      device: { description },
    })
  })

  it("runs a child in authorized workspaces including two-dot child names and rejects relative paths", async () => {
    const directory = await Filesystem.realpath(
      await Filesystem.mkdtemp(join(tmpdir(), "cohall-workspace-boundary-")),
    )
    const root = join(directory, "workspace")
    const outside = join(directory, "outside")
    const original = process.cwd()
    try {
      await Filesystem.mkdir(root)
      await Filesystem.mkdir(outside)
      process.chdir(root)
      const configuration = DeviceConfiguration.make({
        relayUrl: "http://127.0.0.1:1",
        token: "unused-test-token",
        id: DeviceId.make("11111111-1111-4111-8111-111111111111"),
        name: "worker",
        workspaces: [root],
      })
      for (const name of [
        ".",
        "..project",
        "...draft",
        "..two words",
        "..café",
        "nested/project",
      ]) {
        const child = join(root, name)
        await Filesystem.mkdir(child, { recursive: true })
        await writeFile(join(child, "marker"), name)
        await expect(allowedWorkspace(configuration, name)).rejects.toThrow(
          "must be an absolute path",
        )
        await expect(allowedWorkspace(configuration, child)).resolves.toBe(
          await Filesystem.realpath(child),
        )
        const authorized = await openAllowedWorkspace(
          configuration,
          name === "." ? undefined : child,
        )
        try {
          await authorized.validate()
          const { stdout } = await promisify(execFile)(
            process.execPath,
            ["-e", 'process.stdout.write(require("node:fs").readFileSync("marker", "utf8"))'],
            { cwd: authorized.cwd },
          )
          expect(stdout).toBe(name)
        } finally {
          await authorized.close()
        }
      }
      for (const path of [directory, outside])
        await expect(allowedWorkspace(configuration, path)).rejects.toThrow(
          "outside this device's configured workspace roots",
        )
      const missing = join(root, "deleted")
      await expect(allowedWorkspace(configuration, missing)).rejects.toThrow(
        `Workspace ${missing} does not exist on this device`,
      )
    } finally {
      process.chdir(original)
      await Filesystem.rm(directory, { recursive: true, force: true })
    }
  })

  it.runIf(process.platform === "win32")(
    "rechecks a Windows workspace when the path omits its volume ID",
    async () => {
      const root = await Filesystem.mkdtemp(join(tmpdir(), "cohall-workspace-volume-"))
      const path = join(root, "workspace")
      await Filesystem.mkdir(path)
      const handle = await Filesystem.open(path)
      try {
        const opened = await handle.stat()
        const entry = await Filesystem.stat(path)
        entry.dev = 0 // Node 24.1 on Windows Server 2025
        expect(await matchesOpenFile(path, entry, opened)).toBe(true)
        await Filesystem.rename(path, join(root, "original"))
        await Filesystem.mkdir(path)
        expect(await matchesOpenFile(path, entry, opened)).toBe(false)
      } finally {
        await handle.close()
        await Filesystem.rm(root, { recursive: true, force: true })
      }
    },
  )

  it.skipIf(process.platform === "win32")(
    "rejects an intermediate workspace parent replaced between resolution and opening",
    async () => {
      const directory = await Filesystem.mkdtemp(join(tmpdir(), "cohall-workspace-parent-"))
      const root = join(directory, "root")
      const parent = join(root, "parent")
      const requested = join(parent, "project")
      const outside = join(directory, "outside")
      const handles: Array<Awaited<ReturnType<typeof Filesystem.open>>> = []
      try {
        await Filesystem.mkdir(requested, { recursive: true })
        await Filesystem.mkdir(join(outside, "project"), { recursive: true })
        const canonicalRoot = await Filesystem.realpath(root)
        const configuration = DeviceConfiguration.make({
          relayUrl: "http://127.0.0.1:1",
          token: "unused-test-token",
          id: DeviceId.make("11111111-1111-4111-8111-111111111111"),
          name: "worker",
          workspaces: [canonicalRoot],
        })
        const originalRealpath = Filesystem.realpath
        let swapped = false
        vi.spyOn(Filesystem, "realpath").mockImplementation(async (path, options) => {
          const resolved = await originalRealpath(path, options)
          if (path === requested && !swapped) {
            swapped = true
            await Filesystem.rename(parent, join(root, "parent-original"))
            await Filesystem.symlink(outside, parent)
          }
          return resolved
        })
        const originalOpen = Filesystem.open
        vi.spyOn(Filesystem, "open").mockImplementation(async (...args) => {
          const handle = await originalOpen(...args)
          handles.push(handle)
          vi.spyOn(handle, "close")
          return handle
        })
        syncBuiltinESMExports()

        await expect(openAllowedWorkspace(configuration, requested)).rejects.toThrow(
          "outside this device's configured workspace roots",
        )
        expect(swapped).toBe(true)
        expect(handles).toHaveLength(1)
        expect(handles[0]?.close).toHaveBeenCalledOnce()
      } finally {
        await Promise.all(handles.map((handle) => handle.close()))
        await Filesystem.rm(directory, { recursive: true, force: true })
      }
    },
  )

  it.each(["codex", "grok-bot"] as const)(
    "rejects queued %s work when that provider was disabled before restarting",
    async (provider) => {
      const { server, relayUrl } = await startServer()
      vi.spyOn(Providers, "availableProviders").mockReturnValue(["codex", "claude-code"])
      const runner = vi.spyOn(Providers, "run").mockReturnValue(Effect.succeed({ result: "Done" }))
      const botRunner = vi.spyOn(Grok, "runGrokBot").mockResolvedValue({ result: "Done" })
      vi.spyOn(Grok, "discoverGrokBots").mockResolvedValue([])
      const queued = {
        id: makeTaskId(),
        threadId: makeThreadId(),
        targetDeviceId: DeviceId.make("11111111-1111-4111-8111-111111111111"),
        prompt: "Queued before the provider configuration changed",
        status: "assigned" as const,
        createdAt: now(),
        updatedAt: now(),
        runId: TaskRunId.make("11111111-1111-4111-8111-111111111111"),
      }
      const task = Task.make({
        ...queued,
        provider,
        ...(provider === "grok-bot" ? { botId: BotId.make("disabled-bot") } : {}),
      })
      const enabledTask = Task.make({
        ...queued,
        id: makeTaskId(),
        provider: "claude-code",
      })
      const events: Array<SocketEvent> = []
      server.on("connection", (socket) => {
        socket.on("message", (message) => {
          const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(message.toString()))
          events.push(event)
          if (event._tag === "Authenticate") {
            sendConnected(socket)
          }
          if (event._tag === "DeviceHello") {
            socket.send(JSON.stringify({ _tag: "TaskAssigned", task }))
          }
          if (event._tag === "TaskFailed") {
            socket.send(JSON.stringify({ _tag: "TaskAssigned", task: enabledTask }))
          }
        })
      })
      run(relayUrl, "/fake/gateway.json", ["claude-code"])
      await vi.waitFor(() =>
        expect(events).toContainEqual(
          expect.objectContaining({
            _tag: "TaskFailed",
            taskId: task.id,
            runId: task.runId,
            error: expect.stringContaining(`${provider} is not enabled on this device`),
          }),
        ),
      )
      expect(runner).not.toHaveBeenCalledWith(expect.objectContaining({ provider }))
      expect(botRunner).not.toHaveBeenCalled()
      expect(events).toContainEqual(
        expect.objectContaining({
          _tag: "DeviceHello",
          device: expect.objectContaining({ providers: ["claude-code"] }),
        }),
      )
      await vi.waitFor(() =>
        expect(events).toContainEqual(
          expect.objectContaining({ _tag: "TaskFinished", taskId: enabledTask.id, result: "Done" }),
        ),
      )
      expect(runner).toHaveBeenCalledOnce()
      expect(runner).toHaveBeenCalledWith(expect.objectContaining({ provider: "claude-code" }))
    },
  )

  it.each(["codex", "grok-bot"] as const)(
    "keeps %s clarification working after reconnecting an active turn",
    async (provider) => {
      const { server, relayUrl } = await startServer()
      const runtime = ManagedRuntime.make(RelayStore.layer(":memory:"))
      const store = await runtime.runPromise(RelayStore.Service)
      const target = Device.make({
        id: DeviceId.make("11111111-1111-4111-8111-111111111111"),
        name: "test-device",
        hostname: "localhost",
        platform: "linux",
        architecture: "x64",
        status: "online",
        providers: [provider],
        capabilities: [{ id: "task-clarification", label: "Clarification" }],
        workspaces: [],
        version: "test",
        lastSeenAt: now(),
        ...(provider === "grok-bot"
          ? { bots: [{ id: BotId.make("reconnect-bot"), name: "Reconnect" }] }
          : {}),
      })
      const result = Promise.withResolvers<Awaited<ReturnType<typeof Grok.runGrokBot>>>()
      const runner =
        provider === "codex"
          ? vi
              .spyOn(Providers, "run")
              .mockImplementation(() => Effect.promise(() => result.promise))
          : vi.spyOn(Grok, "runGrokBot").mockImplementation((_path, _task, signal) => {
              signal.addEventListener("abort", () => result.resolve({ result: "" }))
              return result.promise
            })
      vi.spyOn(Grok, "discoverGrokBots").mockResolvedValue(target.bots ?? [])
      const sockets: Array<WebSocket> = []
      const accepted: Array<SocketEvent> = []
      const terminal = Promise.withResolvers<Pick<Task, "status" | "clarifications">>()
      let processing = Promise.resolve()
      try {
        await Effect.runPromise(store.upsertDevice(target))
        const task = await Effect.runPromise(
          store.createDelegation(
            {
              prompt: "Check which branch to use",
              provider,
              ...(provider === "grok-bot" ? { botId: BotId.make("reconnect-bot") } : {}),
            },
            target.id,
            "owner",
          ),
        )
        server.on("connection", (socket) => {
          sockets.push(socket)
          socket.on("message", (message) => {
            processing = processing
              .then(async () => {
                const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(message.toString()))
                if (event._tag === "Authenticate") {
                  sendConnected(socket, { taskClarification: true })
                }
                if (event._tag === "DeviceHello") {
                  const { work: assigned } = await Effect.runPromise(store.assignTask(task.id))
                  socket.send(JSON.stringify({ _tag: "TaskAssigned", task: assigned }))
                }
                if (event._tag === "TaskAccepted") {
                  await Effect.runPromise(store.acceptTask(task.id, target.id, event.runId))
                  accepted.push(event)
                }
                if (event._tag === "TaskInputRequested") {
                  await Effect.runPromise(
                    store.requestTaskInput(task.id, target.id, {
                      runId: event.runId,
                      question: event.question,
                    }),
                  )
                }
                if (event._tag === "TaskFinished" || event._tag === "TaskInputRequested") {
                  terminal.resolve(
                    await Effect.runPromise(
                      store.finishTask(task.id, target.id, "", undefined, undefined, event.runId),
                    ),
                  )
                }
              })
              .catch((cause: unknown) => terminal.reject(cause))
          })
        })
        run(relayUrl, provider === "grok-bot" ? "/fake/gateway.json" : undefined)
        // TaskAccepted precedes local setup. Disconnect during the provider call.
        await vi.waitFor(() => {
          expect(accepted).toHaveLength(1)
          expect(runner).toHaveBeenCalledOnce()
        })
        const original = await Effect.runPromise(store.getTask(task.id))
        expect(original.status).toBe("running")
        expect(original.startedAt).toBeDefined()
        const first = sockets[0]
        if (first === undefined) throw new Error("Missing first device connection")
        const closed = new Promise<void>((resolve) => first.once("close", () => resolve()))
        first.close()
        await closed
        await Effect.runPromise(store.requeueTasksFor(target.id))
        await vi.waitFor(() => expect(accepted).toHaveLength(2), { timeout: 8_000 })
        const resumed = await Effect.runPromise(store.getTask(task.id))
        expect(resumed.status).toBe("running")
        expect(resumed.startedAt).toBe(original.startedAt)
        const trace = await Effect.runPromise(store.traceTask(task.id))
        expect(
          trace.events.filter((event) => event.kind === "running").map((event) => event.detail),
        ).toEqual([
          "Target device accepted the task and started the provider",
          "Target device accepted the task again",
        ])
        expect(runner).toHaveBeenCalledOnce()
        const input = Schema.decodeUnknownSync(RequestTaskInput)({
          runId: resumed.runId,
          question: "Which branch?",
        })
        if (provider === "codex") {
          const progress = Schema.decodeUnknownSync(TaskProgressInput)({
            note: "Checking the branch",
          })
          await expect(
            Effect.runPromise(store.reportTaskProgress(task.id, target.id, progress.note)),
          ).resolves.toMatchObject(progress)
          await Effect.runPromise(store.requestTaskInput(task.id, target.id, input))
          result.resolve({ result: "Asked the sender" })
        } else {
          result.resolve({ result: "", question: input.question })
        }
        expect(await terminal.promise).toMatchObject({
          status: "needs_input",
          clarifications: [{ question: input.question }],
        })
        expect(runner).toHaveBeenCalledOnce()
      } finally {
        await runtime.dispose()
      }
    },
  )

  it("aborts the original questioning provider before confirming cancellation after disconnect", async () => {
    const { server, relayUrl } = await startServer()
    const runtime = ManagedRuntime.make(RelayStore.layer(":memory:"))
    const store = await runtime.runPromise(RelayStore.Service)
    const target = Device.make({
      id: DeviceId.make("11111111-1111-4111-8111-111111111111"),
      name: "test-device",
      hostname: "localhost",
      platform: "linux",
      architecture: "x64",
      status: "online",
      providers: ["codex"],
      capabilities: [{ id: "task-clarification", label: "Clarification" }],
      workspaces: [],
      version: "test",
      lastSeenAt: now(),
    })
    let aborted = false
    const provider = vi.spyOn(Providers, "run").mockImplementation(() =>
      Effect.promise(
        (signal) =>
          new Promise((resolve) => {
            signal.addEventListener(
              "abort",
              () => {
                aborted = true
                resolve({ result: "Stopped" })
              },
              { once: true },
            )
          }),
      ),
    )
    await Effect.runPromise(store.upsertDevice(target))
    const task = await Effect.runPromise(
      store.createDelegation({ prompt: "Ask before continuing" }, target.id, "owner"),
    )
    const { work: assigned } = await Effect.runPromise(store.assignTask(task.id))
    if (assigned.runId === undefined) throw new Error("Missing original turn")
    const sockets: Array<WebSocket> = []
    const cancelled = Promise.withResolvers<Pick<Task, "status">>()
    const cancellationRequested = Promise.withResolvers<void>()
    let processing = Promise.resolve()
    server.on("connection", (socket) => {
      sockets.push(socket)
      socket.on("message", (message) => {
        processing = processing
          .then(async () => {
            const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(message.toString()))
            if (event._tag === "Authenticate") {
              sendConnected(socket, { taskClarification: true })
            }
            if (event._tag === "DeviceHello") {
              // The worker can reconnect before the test has requested cancellation.
              if (sockets.length > 1) await cancellationRequested.promise
              const current = await Effect.runPromise(store.getTask(task.id))
              socket.send(
                JSON.stringify(
                  current.status === "cancelling"
                    ? { _tag: "CancelTask", taskId: task.id, runId: current.runId }
                    : { _tag: "TaskAssigned", task: assigned },
                ),
              )
            }
            if (event._tag === "TaskAccepted") {
              await Effect.runPromise(store.acceptTask(task.id, target.id, event.runId))
            }
            if (event._tag === "TaskCancelled") {
              expect(aborted).toBe(true)
              expect(event.runId).toBe(assigned.runId)
              cancelled.resolve(
                await Effect.runPromise(
                  store.acknowledgeCancellation(task.id, target.id, event.runId),
                ),
              )
            }
          })
          .catch((cause: unknown) => cancelled.reject(cause))
      })
    })
    const { controller, stopped } = run(relayUrl)
    try {
      await vi.waitFor(() => expect(provider).toHaveBeenCalledOnce())
      await processing
      const question = await Effect.runPromise(
        store.requestTaskInput(
          task.id,
          target.id,
          Schema.decodeUnknownSync(RequestTaskInput)({
            runId: assigned.runId,
            question: "Which branch?",
          }),
        ),
      )
      const first = sockets[0]
      if (first === undefined) throw new Error("Missing initial connection")
      const closed = new Promise<void>((resolve) => first.once("close", resolve))
      first.close()
      await closed
      await Effect.runPromise(store.requeueTasksFor(target.id))
      await expect(
        Effect.runPromise(
          store.answerTaskInput(
            task.id,
            "owner",
            Schema.decodeUnknownSync(AnswerTaskInput)({ requestId: question.id, answer: "main" }),
          ),
        ),
      ).rejects.toMatchObject({ status: 409 })
      expect(aborted).toBe(false)
      expect(await Effect.runPromise(store.requestCancellation(task.id))).toMatchObject({
        status: "cancelling",
        runId: assigned.runId,
      })
      cancellationRequested.resolve()
      await expect(cancelled.promise).resolves.toMatchObject({ status: "cancelled" })
      expect(provider).toHaveBeenCalledOnce()
    } finally {
      cancellationRequested.resolve()
      controller.abort()
      await stopped
      await processing
      await runtime.dispose()
    }
  })

  it.each([
    { phase: "mkdir", stopping: "cancel" },
    { phase: "writeFile", stopping: "cancel" },
    { phase: "mkdir", stopping: "shutdown" },
    { phase: "writeFile", stopping: "shutdown" },
  ] as const)(
    "finishes $phase staging cleanup before $stopping completes",
    async ({ phase, stopping }) => {
      const { server, relayUrl } = await startServer()
      const staged = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      const processed = Promise.withResolvers<void>()
      const disconnected = Promise.withResolvers<void>()
      const cancelled = Promise.withResolvers<boolean>()
      const connected = Promise.withResolvers<WebSocket>()
      let root: string | undefined
      const mkdir = Filesystem.mkdir
      const write = Filesystem.writeFile
      if (phase === "mkdir") {
        vi.spyOn(Filesystem, "mkdir").mockImplementation(async (path, options) => {
          if (typeof path === "string" && basename(path) === "input") {
            root = dirname(path)
            staged.resolve()
            await release.promise
          }
          return mkdir(path, options)
        })
      } else {
        vi.spyOn(Filesystem, "writeFile").mockImplementation(async (path, data, options) => {
          if (typeof path === "string" && basename(path) === "input.txt") {
            root = dirname(dirname(path))
            staged.resolve()
            await release.promise
          }
          return write(path, data, options)
        })
      }
      syncBuiltinESMExports()
      const makeClient = RelayClient.make
      vi.spyOn(RelayClient, "make").mockImplementation((options) => ({
        ...makeClient(options),
        readAttachment: () => Effect.succeed(new Uint8Array(Buffer.from("input"))),
      }))
      const provider = vi
        .spyOn(Providers, "run")
        .mockReturnValue(Effect.succeed({ result: "Done" }))
      vi.spyOn(console, "error").mockImplementation((message) => {
        if (message === "Relay error: Cancellation processed") processed.resolve()
      })
      const task = assignedTask("Prepare files", {
        runId: TaskRunId.make(crypto.randomUUID()),
        inputAttachmentNames: [AttachmentName.make("input.txt")],
      })
      server.once("connection", (socket) => {
        connected.resolve(socket)
        socket.once("close", () => disconnected.resolve())
        socket.once("message", () => sendConnected(socket, { taskAttachments: true }))
        socket.on("message", (message) => {
          const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(message.toString()))
          if (event._tag === "DeviceHello")
            socket.send(JSON.stringify({ _tag: "TaskAssigned", task }))
          if (event._tag === "TaskCancelled") {
            expect(event.runId).toBe(task.runId)
            if (root === undefined) throw new Error("Missing staging root")
            void Filesystem.stat(root).then(
              () => cancelled.resolve(true),
              () => cancelled.resolve(false),
            )
          }
        })
      })
      let stopped = false
      const worker = run(relayUrl)
      const daemon = worker.stopped.then(() => {
        stopped = true
      })
      try {
        await staged.promise
        if (stopping === "cancel") {
          const socket = await connected.promise
          socket.send(JSON.stringify({ _tag: "CancelTask", taskId: task.id, runId: task.runId }))
          socket.send(
            JSON.stringify({ _tag: "Error", code: "test", message: "Cancellation processed" }),
          )
          await processed.promise
          release.resolve()
          expect(await cancelled.promise).toBe(false)
        } else {
          worker.controller.abort()
          await disconnected.promise
          expect(stopped).toBe(false)
          release.resolve()
          await daemon
        }
        if (root === undefined) throw new Error("Missing staging root")
        await expect(Filesystem.stat(root)).rejects.toMatchObject({ code: "ENOENT" })
        expect(provider).not.toHaveBeenCalled()
      } finally {
        release.resolve()
        worker.controller.abort()
        await daemon
        if (root !== undefined) await Filesystem.rm(root, { recursive: true, force: true })
      }
    },
  )

  it("waits for provider cleanup during shutdown without starting queued work", async () => {
    const { server, relayUrl } = await startServer()
    const cleanup = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const disconnected = Promise.withResolvers<void>()
    const provider = vi.spyOn(Providers, "run").mockImplementation(() =>
      Effect.never.pipe(
        Effect.ensuring(
          Effect.promise(() => {
            cleanup.resolve()
            return release.promise
          }),
        ),
      ),
    )
    const upgrade = vi.spyOn(Upgrades, "upgrade").mockRejectedValue(new Error("test upgrade"))
    const task = assignedTask("Active work", { runId: TaskRunId.make(crypto.randomUUID()) })
    server.once("connection", (socket) => {
      socket.once("close", () => disconnected.resolve())
      socket.once("message", () => sendConnected(socket))
      socket.on("message", (message) => {
        const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(message.toString()))
        if (event._tag !== "DeviceHello") return
        socket.send(JSON.stringify({ _tag: "TaskAssigned", task }))
        socket.send(
          JSON.stringify({
            _tag: "TaskAssigned",
            task: Task.make({ ...task, id: makeTaskId(), prompt: "Queued work" }),
          }),
        )
        socket.send(
          JSON.stringify({
            _tag: "OperationAssigned",
            operation: DeviceOperation.make({
              id: OperationId.make(crypto.randomUUID()),
              kind: "upgrade",
              status: "assigned",
              targetDeviceId: task.targetDeviceId,
              requestedVersion: "latest",
              restart: true,
              createdAt: now(),
              updatedAt: now(),
            }),
          }),
        )
      })
    })
    let stopped = false
    const worker = run(relayUrl)
    const stopping = worker.stopped.then(() => {
      stopped = true
    })
    try {
      await vi.waitFor(() => expect(provider).toHaveBeenCalledOnce())
      worker.controller.abort()
      await Promise.all([cleanup.promise, disconnected.promise])
      expect(stopped).toBe(false)
      expect(provider).toHaveBeenCalledOnce()
      expect(upgrade).not.toHaveBeenCalled()
    } finally {
      release.resolve()
      await stopping
    }
    expect(provider).toHaveBeenCalledOnce()
    expect(upgrade).not.toHaveBeenCalled()
  })

  it.each(["finished", "cancelled"] as const)(
    "replays only unsettled runs after acknowledging the %s turn",
    async (settled) => {
      const { server, relayUrl } = await startServer()
      const old = assignedTask("Old turn", { runId: TaskRunId.make(crypto.randomUUID()) })
      const resumedRunId = TaskRunId.make(crypto.randomUUID())
      const resumed = Task.make({
        ...old,
        runId: resumedRunId,
        prompt: "Resumed turn",
      })
      const other = Task.make({
        ...old,
        id: makeTaskId(),
        runId: TaskRunId.make(crypto.randomUUID()),
        prompt: "Other task",
      })
      const first = Promise.withResolvers<Providers.RunResult>()
      const provider = vi
        .spyOn(Providers, "run")
        .mockImplementation((options) =>
          options.prompt.includes("Old turn")
            ? Effect.promise(() => first.promise)
            : Effect.succeed({ result: "Other done" }),
        )
      const events: Array<SocketEvent> = []
      const connections: Array<Array<SocketEvent>> = []
      const reconnected = Promise.withResolvers<WebSocket>()
      server.on("connection", (socket) => {
        const received: Array<SocketEvent> = []
        connections.push(received)
        const firstConnection = connections.length === 1
        if (connections.length === 2) reconnected.resolve(socket)
        const send = (event: SocketEvent) => socket.send(JSON.stringify(event))
        socket.once("message", () =>
          send({
            _tag: "Connected",
            serverVersion: "test",
            connectedAt: now(),
            taskClarification: true,
          }),
        )
        socket.on("close", () => {
          if (firstConnection) first.resolve({ result: "Old done" })
        })
        socket.on("message", (message) => {
          const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(message.toString()))
          events.push(event)
          received.push(event)
          if (!firstConnection) return
          if (event._tag === "DeviceHello") send({ _tag: "TaskAssigned", task: old })
          if (
            event._tag === "TaskAccepted" &&
            event.taskId === old.id &&
            event.runId === old.runId
          ) {
            send({ _tag: "TaskAssigned", task: resumed })
            send({ _tag: "CancelTask", taskId: old.id, runId: resumedRunId })
          }
          if (event._tag === "TaskCancelled" && event.runId === resumedRunId) {
            socket.close()
          }
        })
      })
      run(relayUrl)
      await vi.waitFor(() =>
        expect(events).toContainEqual({
          _tag: "TaskCancelled",
          taskId: old.id,
          runId: resumedRunId,
        }),
      )
      await vi.waitFor(() => expect(provider).toHaveBeenCalledOnce())
      await vi.waitFor(
        () => {
          expect(connections[1]).toContainEqual({
            _tag: "TaskCancelled",
            taskId: old.id,
            runId: resumedRunId,
          })
          expect(connections[1]).toContainEqual({
            _tag: "TaskFinished",
            taskId: old.id,
            runId: old.runId,
            result: "Old done",
          })
        },
        { timeout: 8_000 },
      )
      const socket = await reconnected.promise
      socket.send(
        JSON.stringify({
          _tag: "TaskSettled",
          taskId: old.id,
          runId: settled === "finished" ? old.runId : resumedRunId,
        }),
      )
      // Redelivery before settlement must never run a turn twice.
      if (settled === "finished")
        socket.send(JSON.stringify({ _tag: "TaskAssigned", task: resumed }))
      socket.send(JSON.stringify({ _tag: "TaskAssigned", task: other }))
      await vi.waitFor(() =>
        expect(
          events.some((event) => event._tag === "TaskFinished" && event.taskId === other.id),
        ).toBe(true),
      )
      expect(provider).toHaveBeenCalledTimes(2)
      expect(provider.mock.calls[1]?.[0].prompt).toContain("Other task")
      socket.close()
      await vi.waitFor(
        () =>
          expect(connections[2]).toContainEqual({
            _tag: "TaskFinished",
            taskId: other.id,
            runId: other.runId,
            result: "Other done",
          }),
        { timeout: 8_000 },
      )
      expect(
        connections[2]?.filter((event) => "taskId" in event && event.taskId === old.id),
      ).toEqual([
        settled === "finished"
          ? { _tag: "TaskCancelled", taskId: old.id, runId: resumedRunId }
          : { _tag: "TaskFinished", taskId: old.id, runId: old.runId, result: "Old done" },
      ])
      expect(provider).toHaveBeenCalledTimes(2)
    },
  )

  it("reruns a restored first turn without counting completed runs as crashes", async () => {
    const { server, relayUrl } = await startServer()
    const task = assignedTask("Unfinished in the backup", {
      runId: TaskRunId.make(crypto.randomUUID()),
    })
    const provider = vi
      .spyOn(Providers, "run")
      .mockReturnValue(Effect.succeed({ result: "Done", sessionId: "after-backup" }))
    const finished: Array<number> = []
    let connections = 0
    server.on("connection", (socket) => {
      const connection = ++connections
      socket.once("message", () => sendConnected(socket, { taskClarification: true }))
      socket.on("message", (message) => {
        const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(message.toString()))
        if (event._tag === "DeviceHello")
          socket.send(JSON.stringify({ _tag: "TaskAssigned", task }))
        if (event._tag !== "TaskFinished" && event._tag !== "TaskFailed") return
        finished.push(connection)
        socket.send(JSON.stringify({ _tag: "TaskSettled", taskId: task.id, runId: task.runId }))
        if (connection < 4) socket.close()
      })
    })
    run(relayUrl)
    await vi.waitFor(() => expect(finished).toEqual([1, 2, 3, 4]), { timeout: 8_000 })
    expect(provider).toHaveBeenCalledTimes(4)
    for (const [options] of provider.mock.calls.slice(1)) {
      expect(options.sessionId).toBeUndefined()
      expect(options.prompt).toContain("earlier attempt")
    }
  })

  it("tells the agent about interrupted attempts and gives up after three", async () => {
    const { server, relayUrl } = await startServer()
    const task = assignedTask("Restart Cohall", { runId: TaskRunId.make(crypto.randomUUID()) })
    const provider = vi.spyOn(Providers, "run").mockReturnValue(Effect.never)
    const failed = Promise.withResolvers<SocketEvent>()
    server.on("connection", (socket) => {
      socket.once("message", () => sendConnected(socket))
      socket.on("message", (message) => {
        const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(message.toString()))
        if (event._tag === "DeviceHello")
          socket.send(JSON.stringify({ _tag: "TaskAssigned", task }))
        if (event._tag === "TaskFailed") failed.resolve(event)
      })
    })
    for (const starts of [1, 2, 3]) {
      const { controller, stopped } = run(relayUrl)
      await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(starts))
      controller.abort()
      await stopped
    }
    run(relayUrl)
    expect(await failed.promise).toMatchObject({
      taskId: task.id,
      error: expect.stringContaining("stopped 3 times while running this task"),
    })
    expect(provider).toHaveBeenCalledTimes(3)
    const warned = provider.mock.calls.map(([{ prompt }]) => prompt.includes("earlier attempt"))
    expect(warned).toEqual([false, true, true])
  })

  it("resumes queued follow-ups from relays that predate run IDs", async () => {
    const { server, relayUrl } = await startServer()
    const first = assignedTask("Start")
    const followUp = Task.make({ ...first, id: makeTaskId(), prompt: "Continue" })
    const retry = Task.make({ ...first, id: makeTaskId(), prompt: "Try again" })
    const provider = vi
      .spyOn(Providers, "run")
      .mockReturnValueOnce(Effect.succeed({ result: "Done", sessionId: "first-session" }))
      .mockReturnValueOnce(
        Effect.fail(
          new Providers.ProviderRunError({
            provider: "codex",
            message: "Usage limit reached",
            sessionId: "replacement",
          }),
        ),
      )
      .mockReturnValue(Effect.succeed({ result: "Recovered" }))
    server.once("connection", (socket) => {
      socket.once("message", () => sendConnected(socket))
      socket.on("message", (message) => {
        const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(message.toString()))
        if (event._tag === "DeviceHello")
          socket.send(JSON.stringify({ _tag: "TaskAssigned", task: first }))
        if (event._tag === "TaskFinished" && event.taskId === first.id)
          socket.send(JSON.stringify({ _tag: "TaskAssigned", task: followUp }))
        if (event._tag === "TaskFailed" && event.taskId === followUp.id)
          socket.send(JSON.stringify({ _tag: "TaskAssigned", task: retry }))
      })
    })
    run(relayUrl)
    await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(3))
    expect(provider.mock.calls[1]?.[0].sessionId).toBe("first-session")
    expect(provider.mock.calls[2]?.[0].sessionId).toBe("replacement")
  })

  it("replays files only while the reconnected relay supports them", async () => {
    const { server, relayUrl } = await startServer()
    const task = assignedTask("Return a report file")
    let disconnected = false
    let finishProvider: (() => void) | undefined
    vi.spyOn(Providers, "run").mockImplementation((options) =>
      Effect.promise(async () => {
        await new Promise<void>((resolve) => {
          finishProvider = resolve
          if (disconnected) resolve()
        })
        const output = options.prompt.match(/^Output directory: (.+)$/m)?.[1]
        if (output === undefined) throw new Error("Missing output directory")
        if (options.filesDirectory !== dirname(output))
          throw new Error("Task files are not shared with the provider")
        await writeFile(join(output, "report.txt"), "answer")
        return { result: "Done" }
      }),
    )
    let connections = 0
    const finished: Array<{
      readonly result: string
      readonly attachments?: ReadonlyArray<{ readonly name: string; readonly data: string }>
    }> = []
    server.on("connection", (socket) => {
      connections += 1
      const first = connections === 1
      const supportsFiles = connections <= 2
      socket.once("message", () => sendConnected(socket, { taskAttachments: supportsFiles }))
      socket.on("close", () => {
        if (first) {
          disconnected = true
          finishProvider?.()
        }
      })
      socket.on("message", (message) => {
        const event = JSON.parse(message.toString()) as {
          readonly _tag: string
          readonly result?: string
          readonly attachments?: ReadonlyArray<{ readonly name: string; readonly data: string }>
        }
        if (first && event._tag === "DeviceHello") {
          socket.send(JSON.stringify({ _tag: "TaskAssigned", task }))
        }
        if (first && event._tag === "TaskAccepted") {
          socket.close()
        }
        if (!first && event._tag === "TaskFinished" && event.result !== undefined) {
          finished.push({
            result: event.result,
            ...(event.attachments === undefined ? {} : { attachments: event.attachments }),
          })
          // Lose the acknowledgement, then reconnect to a relay without attachment support.
          if (supportsFiles) return socket.close()
          socket.send(JSON.stringify({ _tag: "TaskSettled", taskId: task.id }))
        }
      })
    })
    run(relayUrl)
    await vi.waitFor(() => expect(finished).toHaveLength(2), { timeout: 8_000 })
    expect(finished[0]).toEqual({
      result: "Done",
      attachments: [{ name: "report.txt", data: Buffer.from("answer").toString("base64") }],
    })
    expect(finished[1]).toEqual({
      result: expect.stringContaining(
        "Done\n\n[Output files omitted: the relay does not support attachments",
      ),
    })
  })

  it.each([
    { secondBytes: 256 * 1024, expected: undefined },
    { secondBytes: 64, expected: "two.bin" },
  ])(
    "only omits files that cannot fit alongside the answer ($secondBytes byte second file)",
    async ({ secondBytes, expected }) => {
      const { server, relayUrl } = await startServer()
      const task = assignedTask("Return files")
      vi.spyOn(Providers, "run").mockImplementation((options) =>
        Effect.promise(async () => {
          const output = options.prompt.match(/^Output directory: (.+)$/m)?.[1]
          if (output === undefined) throw new Error("Missing output directory")
          await Promise.all([
            writeFile(join(output, "one.bin"), Buffer.alloc(256 * 1024)),
            writeFile(join(output, "two.bin"), Buffer.alloc(secondBytes, 42)),
          ])
          // 128 KiB before JSON escaping. Neither 256 KiB file fits after the NULs expand.
          return { result: "\0".repeat(119_999) + "界".repeat(3_691) }
        }),
      )
      const finished: Array<{
        readonly result: string
        readonly attachments?: unknown
        readonly bytes: number
      }> = []
      server.once("connection", (socket) => {
        socket.once("message", () => sendConnected(socket, { taskAttachments: true }))
        socket.on("message", (message) => {
          const event = JSON.parse(message.toString()) as {
            readonly _tag: string
            readonly result?: string
            readonly attachments?: unknown
          }
          if (event._tag === "DeviceHello")
            socket.send(JSON.stringify({ _tag: "TaskAssigned", task }))
          if (event._tag === "TaskFinished" && event.result !== undefined) {
            finished.push({
              result: event.result,
              attachments: event.attachments,
              bytes: Buffer.byteLength(message.toString()),
            })
          }
        })
      })
      run(relayUrl)
      await vi.waitFor(() => expect(finished).toHaveLength(1))
      expect(finished[0]?.result).toContain("Output files omitted")
      expect(finished[0]?.result).toContain("界")
      expect(Buffer.byteLength(finished[0]?.result ?? "")).toBeLessThanOrEqual(131_072)
      expect(finished[0]?.attachments).toEqual(
        expected === undefined
          ? undefined
          : [{ name: expected, data: Buffer.alloc(64, 42).toString("base64") }],
      )
      expect(finished[0]?.bytes).toBeLessThan(maxSocketPayloadBytes)
    },
  )

  it.each([
    ["too many files", "A task can return at most 2 files"],
    ["empty file", "must be a regular file of 1 to"],
    ["directory", "must be a regular file"],
  ] as const)("keeps the answer and session when outputs include %s", async (problem, reason) => {
    const { server, relayUrl } = await startServer()
    const task = assignedTask("Return files")
    vi.spyOn(Providers, "run").mockImplementation((options) =>
      Effect.promise(async () => {
        const output = options.prompt.match(/^Output directory: (.+)$/m)?.[1]
        if (output === undefined) throw new Error("Missing output directory")
        if (problem === "too many files") {
          for (const name of ["a.txt", "b.txt", "c.txt"]) await writeFile(join(output, name), name)
        } else if (problem === "empty file") {
          await writeFile(join(output, "empty.txt"), "")
        } else {
          await Filesystem.mkdir(join(output, "reports"))
          await writeFile(join(output, "summary.txt"), "answer")
        }
        return { result: "Done", sessionId: "provider-session" }
      }),
    )
    const terminal: Array<Record<string, unknown>> = []
    server.once("connection", (socket) => {
      socket.once("message", () => sendConnected(socket, { taskAttachments: true }))
      socket.on("message", (message) => {
        const event = JSON.parse(message.toString()) as Record<string, unknown>
        if (event._tag === "DeviceHello")
          socket.send(JSON.stringify({ _tag: "TaskAssigned", task }))
        if (event._tag === "TaskFinished" || event._tag === "TaskFailed") terminal.push(event)
      })
    })
    run(relayUrl)
    await vi.waitFor(() => expect(terminal).toHaveLength(1), { timeout: 8_000 })
    expect(terminal[0]).toMatchObject({
      _tag: "TaskFinished",
      result: expect.stringContaining("Done\n\n[Output files omitted:"),
      providerSessionId: "provider-session",
    })
    expect(terminal[0]?.result).toContain(reason)
    expect(terminal[0]?.attachments).toEqual(
      problem === "directory"
        ? [{ name: "summary.txt", data: Buffer.from("answer").toString("base64") }]
        : undefined,
    )
  })

  // Removing files from a read-only directory only fails for unprivileged POSIX users.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "keeps the answer and session when the task's temporary files cannot be removed",
    async () => {
      const { server, relayUrl } = await startServer()
      const task = assignedTask("Extract the archive")
      let locked: string | undefined
      vi.spyOn(Providers, "run").mockImplementation((options) =>
        Effect.promise(async () => {
          const output = options.prompt.match(/^Output directory: (.+)$/m)?.[1]
          if (output === undefined) throw new Error("Missing output directory")
          locked = join(output, "module@v1.0.0")
          await Filesystem.mkdir(locked)
          await writeFile(join(locked, "go.mod"), "module example")
          await Filesystem.chmod(locked, 0o555)
          return { result: "Done", sessionId: "provider-session" }
        }),
      )
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined)
      const terminal: Array<Record<string, unknown>> = []
      server.once("connection", (socket) => {
        socket.once("message", () => sendConnected(socket, { taskAttachments: true }))
        socket.on("message", (message) => {
          const event = JSON.parse(message.toString()) as Record<string, unknown>
          if (event._tag === "DeviceHello")
            socket.send(JSON.stringify({ _tag: "TaskAssigned", task }))
          if (event._tag === "TaskFinished" || event._tag === "TaskFailed") terminal.push(event)
        })
      })
      try {
        run(relayUrl)
        await vi.waitFor(() => expect(terminal).toHaveLength(1), { timeout: 8_000 })
        expect(terminal[0]).toMatchObject({
          _tag: "TaskFinished",
          result: expect.stringContaining("Done"),
          providerSessionId: "provider-session",
        })
        expect(logged).toHaveBeenCalledWith(
          expect.stringContaining("Could not remove temporary task files"),
        )
      } finally {
        if (locked !== undefined) {
          await Filesystem.chmod(locked, 0o755)
          await Filesystem.rm(dirname(dirname(locked)), { recursive: true })
        }
      }
    },
  )

  it("does not invite file output when an older relay omits attachment support", async () => {
    const { server, relayUrl } = await startServer()
    const task = assignedTask("Answer")
    let prompt = ""
    vi.spyOn(Providers, "run").mockImplementation((options) =>
      Effect.sync(() => {
        prompt = options.prompt
        return { result: "Done" }
      }),
    )
    const finished: Array<{ readonly result?: string; readonly attachments?: unknown }> = []
    server.once("connection", (socket) => {
      socket.once("message", () => sendConnected(socket, { serverVersion: "old" }))
      socket.on("message", (message) => {
        const event = JSON.parse(message.toString()) as {
          readonly _tag: string
          readonly result?: string
          readonly attachments?: unknown
        }
        if (event._tag === "DeviceHello")
          socket.send(JSON.stringify({ _tag: "TaskAssigned", task }))
        if (event._tag === "TaskFinished") finished.push(event)
      })
    })
    run(relayUrl)
    await vi.waitFor(() => expect(finished).toHaveLength(1))
    expect(prompt).not.toContain("Output directory:")
    expect(finished[0]).toMatchObject({ result: "Done" })
    expect(finished[0]?.attachments).toBeUndefined()
  })

  it.skipIf(process.platform === "win32")(
    "gives agents a cohall command that works when their shell has lost it",
    async () => {
      const directory = await Filesystem.mkdtemp(join(tmpdir(), "cohall it's here-"))
      vi.spyOn(process, "argv", "get").mockReturnValue([
        process.execPath,
        join(directory, "cohall.js"),
      ])
      try {
        await Filesystem.symlink(resolve("bin/cohall.js"), join(directory, "cohall.js"))
        const { server, relayUrl } = await startServer()
        const provider = vi
          .spyOn(Providers, "run")
          .mockImplementation(() => Effect.succeed({ result: "Done" }))
        server.once("connection", (socket) => {
          sendConnected(socket)
          socket.once("message", () =>
            socket.send(JSON.stringify({ _tag: "TaskAssigned", task: assignedTask("Work") })),
          )
        })
        run(relayUrl)
        await vi.waitFor(() => expect(provider).toHaveBeenCalled())
        const command = provider.mock.calls[0]?.[0].prompt.match(
          /^If the shell cannot find cohall, run (.+) in its place\.$/m,
        )?.[1]
        expect(provider.mock.calls[0]?.[0].cohallCommand).toBe(command)
        const { stdout } = await promisify(execFile)(
          "/bin/sh",
          ["-c", `${command} help progress`],
          {
            env: { PATH: "/usr/bin:/bin" },
          },
        )
        expect(stdout).toContain("cohall progress [task-id] --message <note>")
      } finally {
        await Filesystem.rm(directory, { recursive: true })
      }
    },
  )

  it("registers before slow bot discovery and then publishes the roster", async () => {
    const { server, relayUrl } = await startServer()
    const bots = [{ id: BotId.make("bot-a"), name: "Research" }]
    let finishDiscovery: ((value: typeof bots) => void) | undefined
    vi.spyOn(Grok, "discoverGrokBots").mockImplementation(
      () =>
        new Promise((resolve) => {
          finishDiscovery = resolve
        }),
    )
    const events: Array<{ _tag: string; device?: { bots: unknown }; bots?: unknown }> = []
    server.once("connection", (socket) => {
      socket.once("message", () => sendConnected(socket))
      socket.on("message", (message) => {
        events.push(JSON.parse(message.toString()))
      })
    })
    run(relayUrl, "/fake/gateway.json")
    await vi.waitFor(() => expect(events.some((event) => event._tag === "DeviceHello")).toBe(true))
    expect(events.find((event) => event._tag === "DeviceHello")?.device).not.toHaveProperty("bots")
    finishDiscovery?.(bots)
    await vi.waitFor(() =>
      expect(events.find((event) => event._tag === "DeviceHeartbeat")?.bots).toEqual(bots),
    )
  })

  it("keeps every bot addressable when escaped descriptions overflow a frame, including on reconnect", async () => {
    const { server, relayUrl } = await startServer()
    const bots = Array.from({ length: 256 }, (_, index) => ({
      id: BotId.make(String(index).padStart(3, "0") + "台".repeat(253)),
      name: "研".repeat(128),
      description: "\0".repeat(512),
    }))
    vi.spyOn(Grok, "discoverGrokBots").mockResolvedValue(bots)
    const reports: Array<{ bytes: number; bots: Device["bots"] }> = []
    const expected = bots.map(({ id, name }) => ({ id, name }))
    server.on("connection", (socket) => {
      socket.once("message", () => sendConnected(socket))
      socket.on("message", (message) => {
        const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(message.toString()))
        const roster =
          event._tag === "DeviceHello"
            ? event.device.bots
            : event._tag === "DeviceHeartbeat"
              ? event.bots
              : undefined
        if (!roster) return
        reports.push({ bytes: Buffer.byteLength(message.toString()), bots: roster })
        if (reports.length === 1) socket.close()
      })
    })
    run(relayUrl, "/fake/gateway.json")
    await vi.waitFor(() => expect(reports.length).toBe(2), { timeout: 5_000 })
    for (const report of reports) {
      expect(report.bytes).toBeLessThanOrEqual(maxSocketPayloadBytes)
      expect(report.bots).toEqual(expected)
    }
  })

  it("omits unchanged rosters but resends them after relay errors and gateway changes", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] })
    const { server, relayUrl } = await startServer()
    const bot = { id: BotId.make("bot-a"), name: "Research" }
    const updated = { ...bot, description: "New instructions" }
    vi.spyOn(Grok, "discoverGrokBots")
      .mockResolvedValueOnce([bot])
      .mockResolvedValueOnce([{ ...bot }])
      .mockResolvedValueOnce([updated])
      .mockRejectedValueOnce(new Error("Gateway offline"))
      .mockResolvedValue([])
    const first = Promise.withResolvers<WebSocket>()
    const reports: Array<Device["bots"] | "offline"> = []
    server.once("connection", (socket) => {
      socket.once("message", () => sendConnected(socket))
      socket.on("message", (message) => {
        const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(message.toString()))
        if (event._tag !== "DeviceHeartbeat") return
        reports.push(event.botsUnavailable ? "offline" : event.bots)
        first.resolve(socket)
      })
    })
    try {
      run(relayUrl, "/fake/gateway.json")
      const socket = await first.promise
      expect(reports.splice(0)).toEqual([[bot]])
      const tick = async () => {
        await vi.advanceTimersByTimeAsync(15_000)
        // The pong follows all heartbeat frames sent during this interval.
        const pong = new Promise<void>((resolve) => socket.once("pong", () => resolve()))
        socket.ping()
        await pong
        return reports.splice(0)
      }
      expect(await tick()).toEqual([undefined])
      expect(await tick()).toEqual([undefined, [updated]])
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined)
      socket.send(JSON.stringify({ _tag: "Error", code: "event_failed", message: "Write failed" }))
      await vi.waitFor(() => expect(error).toHaveBeenCalledWith("Relay error: Write failed"))
      expect(await tick()).toEqual([[updated], "offline"])
      expect(await tick()).toEqual([undefined, []])
      expect(await tick()).toEqual([undefined])
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps its bots when the relay drops it, even in the middle of a lookup", async () => {
    const { server, relayUrl } = await startServer()
    const bots = [{ id: BotId.make("bot-a"), name: "Research" }]
    vi.spyOn(Grok, "discoverGrokBots")
      .mockResolvedValueOnce(bots)
      .mockImplementation(
        (_path, signal) =>
          new Promise((_resolve, reject) => {
            signal?.addEventListener("abort", () => reject(new Error("Lookup stopped")))
          }),
      )
    const hellos: Array<unknown> = []
    server.on("connection", (socket) => {
      socket.once("message", () => sendConnected(socket))
      socket.on("message", (message) => {
        const event = JSON.parse(message.toString())
        if (event._tag !== "DeviceHello") return
        hellos.push(event.device.bots)
        setTimeout(() => socket.close(), 50)
      })
    })
    run(relayUrl, "/fake/gateway.json")
    await vi.waitFor(() => expect(hellos.length).toBeGreaterThanOrEqual(3), { timeout: 5_000 })
    expect(hellos.slice(0, 3)).toEqual([undefined, bots, bots])
  })

  it("tells the relay when its Grok Bot gateway cannot be read", async () => {
    const { server, relayUrl } = await startServer()
    vi.spyOn(Grok, "discoverGrokBots").mockRejectedValue(new Error("Cannot read gateway"))
    const events: Array<{ _tag: string; bots?: unknown; botsUnavailable?: unknown }> = []
    server.once("connection", (socket) => {
      socket.once("message", () => sendConnected(socket))
      socket.on("message", (message) => {
        events.push(JSON.parse(message.toString()))
      })
    })
    run(relayUrl, "/fake/gateway.json")
    await vi.waitFor(() =>
      expect(events.find((event) => event._tag === "DeviceHeartbeat")).toMatchObject({
        bots: [],
        botsUnavailable: true,
      }),
    )
  })

  it("waits for a bot's pending record before acknowledging cancellation", async () => {
    const { server, relayUrl } = await startServer()
    const bot = { id: BotId.make("research"), name: "Research" }
    const task = Task.make({ ...assignedTask("Review"), provider: "grok-bot", botId: bot.id })
    const pending = join(stateDirectory, "bot-replies", `${task.id}.pending.json`)
    const writing = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const link = Filesystem.link
    vi.spyOn(Filesystem, "link").mockImplementation(async (source, destination) => {
      if (destination === pending) {
        writing.resolve()
        await release.promise
      }
      await link(source, destination)
    })
    syncBuiltinESMExports()
    vi.spyOn(Grok, "discoverGrokBots").mockResolvedValue([bot])
    const connected = Promise.withResolvers<WebSocket>()
    const cancelled: Array<string> = []
    server.once("connection", (socket) => {
      socket.once("message", () => sendConnected(socket))
      socket.on("message", (message) => {
        const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(message.toString()))
        if (event._tag === "DeviceHello") connected.resolve(socket)
        if (event._tag === "TaskCancelled") cancelled.push(event.taskId)
      })
    })
    const { controller, stopped } = run(relayUrl, "/fake/gateway.json")
    try {
      const socket = await connected.promise
      socket.send(JSON.stringify({ _tag: "TaskAssigned", task }))
      await writing.promise
      // An unrelated cancellation confirms the worker processed both messages.
      const other = makeTaskId()
      for (const taskId of [task.id, other]) {
        socket.send(JSON.stringify({ _tag: "CancelTask", taskId }))
      }
      await vi.waitFor(() => expect(cancelled).toContain(other))
      expect(cancelled).toEqual([other])
      release.resolve()
      await vi.waitFor(() => expect(cancelled).toEqual([other, task.id]))
      // A bot can still submit its answer locally before the relay acknowledges cancellation.
      const late = { result: "Ready" }
      await writeBotReply(task.id, late)
      socket.send(JSON.stringify({ _tag: "TaskSettled", taskId: task.id }))
      await vi.waitFor(async () =>
        expect(Filesystem.stat(pending)).rejects.toMatchObject({ code: "ENOENT" }),
      )
      await expect(writeBotReply(task.id, late)).rejects.toThrow("No pending")
    } finally {
      release.resolve()
      controller.abort()
      await stopped
    }
  })

  it("lets bots delegate to the CLI while serializing each bot and waiting to upgrade", async () => {
    const { server, relayUrl } = await startServer()
    const started: Array<string> = []
    const availability: Array<Device["status"]> = []
    const finish = new Map<string, () => void>()
    const botA = BotId.make("bot-a")
    const botB = BotId.make("bot-b")
    vi.spyOn(Grok, "discoverGrokBots").mockResolvedValue([
      { id: botA, name: "Research" },
      { id: botB, name: "Video" },
    ])
    vi.spyOn(Grok, "runGrokBot").mockImplementation((_path, task, signal) => {
      started.push(task.prompt)
      const turn = Promise.withResolvers<{ result: string }>()
      const complete = () => turn.resolve({ result: "done" })
      finish.set(task.prompt, complete)
      signal.addEventListener("abort", complete)
      return turn.promise
    })
    vi.spyOn(Providers, "run").mockImplementation((options) =>
      Effect.promise(() => {
        const name = options.prompt.includes("cli-one") ? "cli-one" : "cli-two"
        started.push(name)
        return new Promise((resolve) => finish.set(name, () => resolve({ result: "done" })))
      }),
    )
    const upgrade = vi.spyOn(Upgrades, "upgrade").mockRejectedValue(new Error("test upgrade"))
    const makeTask = (prompt: string, botId?: typeof botA): Task =>
      Task.make({
        id: makeTaskId(),
        threadId: makeThreadId(),
        targetDeviceId: DeviceId.make("11111111-1111-4111-8111-111111111111"),
        prompt,
        provider: botId === undefined ? "codex" : "grok-bot",
        ...(botId === undefined ? {} : { botId }),
        status: "assigned",
        createdAt: now(),
        updatedAt: now(),
      })
    const assigned = [
      makeTask("bot-a-one", botA),
      makeTask("bot-a-two", botA),
      makeTask("bot-b-one", botB),
      makeTask("cli-one"),
      makeTask("cli-two"),
    ]
    server.once("connection", (socket) => {
      socket.once("message", () => sendConnected(socket))
      socket.on("message", (message) => {
        const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(message.toString()))
        if (event._tag !== "DeviceHeartbeat") return
        availability.push(event.status)
        if (event.bots?.length !== 2) return
        for (const task of assigned) {
          socket.send(JSON.stringify({ _tag: "TaskAssigned", task }))
        }
        socket.send(
          JSON.stringify({
            _tag: "OperationAssigned",
            operation: {
              id: OperationId.make("66666666-6666-4666-8666-666666666666"),
              kind: "upgrade",
              status: "assigned",
              targetDeviceId: assigned[0]?.targetDeviceId,
              requestedVersion: "latest",
              restart: true,
              createdAt: now(),
              updatedAt: now(),
            },
          }),
        )
      })
    })
    run(relayUrl, "/fake/gateway.json")
    await vi.waitFor(() => expect(started).toHaveLength(3))
    expect(started).toEqual(expect.arrayContaining(["bot-a-one", "bot-b-one", "cli-one"]))
    await vi.waitFor(() => expect(availability).toEqual(["online", "busy"]))
    expect(upgrade).not.toHaveBeenCalled()
    finish.get("cli-one")?.()
    finish.get("bot-a-one")?.()
    await vi.waitFor(() => expect(started).toHaveLength(5))
    expect(upgrade).not.toHaveBeenCalled()
    finish.get("cli-two")?.()
    finish.get("bot-a-two")?.()
    await new Promise((resolve) => setTimeout(resolve, 25))
    expect(upgrade).not.toHaveBeenCalled()
    finish.get("bot-b-one")?.()
    await vi.waitFor(() => expect(upgrade).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(availability).toEqual(["online", "busy", "online"]))
  })

  it("reports task and upgrade failures even if the thrown errors have no message", async () => {
    const { server, relayUrl } = await startServer()
    const task = assignedTask("Run locally")
    vi.spyOn(Providers, "run").mockReturnValue(
      Effect.fail(new Providers.ProviderRunError({ provider: "codex", message: "" })),
    )
    vi.spyOn(Upgrades, "upgrade").mockRejectedValue(new Error())
    const failures: Array<SocketEvent> = []
    server.once("connection", (socket) => {
      socket.on("message", (message) => {
        const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(message.toString()))
        if (event._tag === "Authenticate") sendConnected(socket)
        if (event._tag === "DeviceHello") {
          socket.send(JSON.stringify({ _tag: "TaskAssigned", task }))
          socket.send(JSON.stringify({ _tag: "OperationAssigned", operation: upgradeOperation }))
        }
        if (event._tag === "TaskFailed" || event._tag === "OperationFailed") failures.push(event)
      })
    })
    run(relayUrl)
    await vi.waitFor(
      () =>
        expect(failures).toEqual([
          { _tag: "TaskFailed", taskId: task.id, error: "Task failed without an error message" },
          {
            _tag: "OperationFailed",
            operationId: upgradeOperation.id,
            error: "Upgrade failed without an error message",
          },
        ]),
      { timeout: 5_000 },
    )
  })

  it("leaves the result of an upgrade that restarts this worker to its replacement", async () => {
    const { server, relayUrl } = await startServer()
    const disconnected = Promise.withResolvers<void>()
    const restart = Promise.withResolvers<UpgradeResult>()
    const upgrade = vi.spyOn(Upgrades, "upgrade").mockImplementation(() => restart.promise)
    const events: Array<string> = []
    server.once("connection", (socket) => {
      socket.once("close", () => disconnected.resolve())
      socket.on("message", (message) => {
        const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(message.toString()))
        events.push(event._tag)
        if (event._tag === "Authenticate") sendConnected(socket)
        if (event._tag !== "DeviceHello") return
        const operation = DeviceOperation.make({
          id: OperationId.make(crypto.randomUUID()),
          kind: "upgrade",
          status: "assigned",
          targetDeviceId: event.device.id,
          requestedVersion: "latest",
          restart: true,
          createdAt: now(),
          updatedAt: now(),
        })
        socket.send(JSON.stringify({ _tag: "OperationAssigned", operation }))
        socket.send(JSON.stringify({ _tag: "OperationAssigned", operation }))
      })
    })
    const { controller, stopped } = run(relayUrl)
    await vi.waitFor(() =>
      expect(events.filter((tag) => tag === "OperationAccepted")).toHaveLength(2),
    )
    expect(upgrade).toHaveBeenCalledOnce()
    restart.reject(new Error("systemctl --user restart failed: killed with SIGTERM"))
    await new Promise((resolve) => setImmediate(resolve))
    controller.abort()
    await Promise.all([stopped, disconnected.promise])
    expect(events).not.toContain("OperationFailed")
  })

  it("replays unsettled results but leaves new work for the replacement after an upgrade", async () => {
    const { server, relayUrl } = await startServer()
    const upgrade = vi.spyOn(Upgrades, "upgrade").mockResolvedValue({
      ...upgradeResult,
      services_restarted: [],
    })
    const task = assignedTask("Finish before upgrading")
    const next = assignedTask("For the replacement")
    const child = Task.make({
      ...assignedTask("Help the running task"),
      parentTaskId: task.id,
      provider: "grok-bot",
      botId: BotId.make("helper"),
    })
    const parent = Promise.withResolvers<Providers.RunResult>()
    const provider = vi
      .spyOn(Providers, "run")
      .mockReturnValue(Effect.promise(() => parent.promise))
    const helper = vi.spyOn(Grok, "runGrokBot").mockResolvedValue({ result: "Ready" })
    const retry = DeviceOperation.make({
      ...upgradeOperation,
      id: OperationId.make(crypto.randomUUID()),
    })
    const reports: Array<string> = []
    const replies: Array<string> = []
    const nextEvents: Array<SocketEvent["_tag"]> = []
    const closed = Promise.withResolvers<number>()
    server.on("connection", (socket) => {
      const send = (event: SocketEvent) => socket.send(JSON.stringify(event))
      socket.on("message", (message) => {
        const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(message.toString()))
        if (event._tag === "Authenticate") sendConnected(socket)
        if (event._tag === "DeviceHello" && reports.length === 0) {
          send({ _tag: "TaskAssigned", task })
          send({ _tag: "OperationAssigned", operation: upgradeOperation })
          send({ _tag: "TaskAssigned", task: assignedTask("Queued behind the running task") })
          send({ _tag: "TaskAssigned", task: child })
        }
        if ("taskId" in event && event.taskId === next.id) nextEvents.push(event._tag)
        if (event._tag === "TaskFinished") {
          if (event.taskId === child.id) {
            send({ _tag: "TaskSettled", taskId: child.id })
            parent.resolve({ result: "Done" })
            return
          }
          replies.push(event.result)
          if (event.taskId !== task.id) send({ _tag: "TaskSettled", taskId: event.taskId })
        }
        if (event._tag === "OperationFinished") {
          reports.push(event.result)
          if (reports.length === 1) return socket.close()
          socket.once("close", closed.resolve)
          // On reconnect the relay can dispatch before acknowledging the replay.
          send({ _tag: "TaskAssigned", task: next })
          send({ _tag: "OperationSettled", operationId: upgradeOperation.id })
          send({ _tag: "OperationAssigned", operation: retry })
          send({ _tag: "CancelTask", taskId: next.id })
        }
        if (event._tag === "TaskCancelled") {
          send({ _tag: "TaskSettled", taskId: event.taskId })
          send({ _tag: "TaskSettled", taskId: task.id })
        }
      })
    })
    const { stopped } = run(relayUrl, undefined, undefined, { exitOnUpgrade: true })
    await expect(closed.promise).resolves.toBe(1000)
    await stopped
    expect(reports).toEqual([expect.stringContaining("supervisor"), reports[0]])
    expect(replies).toEqual(["Done", "Done"])
    expect(nextEvents).toEqual(["TaskCancelled"])
    expect(upgrade).toHaveBeenCalledOnce()
    expect(provider).toHaveBeenCalledOnce()
    expect(helper).toHaveBeenCalledOnce()
  }, 10_000)

  it("skips an abandoned queued upgrade after the active upgrade exits", async () => {
    const { server, relayUrl } = await startServer()
    const firstUpgrade = Promise.withResolvers<UpgradeResult>()
    const queued = Promise.withResolvers<void>()
    const upgrade = vi
      .spyOn(Upgrades, "upgrade")
      .mockImplementationOnce(() => firstUpgrade.promise)
      .mockRejectedValue(new Error("test upgrade"))
    const operation = (requestedVersion: string) =>
      DeviceOperation.make({
        id: OperationId.make(crypto.randomUUID()),
        kind: "upgrade",
        status: "assigned",
        targetDeviceId: DeviceId.make("11111111-1111-4111-8111-111111111111"),
        requestedVersion,
        restart: false,
        createdAt: now(),
        updatedAt: now(),
      })
    const active = operation("1.0.0")
    const abandoned = operation("1.0.1")
    const replacement = operation("1.0.2")
    vi.spyOn(console, "error").mockImplementation((message) => {
      if (message === "Relay error: Queue sent") queued.resolve()
    })
    server.once("connection", (socket) => {
      socket.on("message", (message) => {
        const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(message.toString()))
        const assign = (operation: DeviceOperation) =>
          socket.send(JSON.stringify({ _tag: "OperationAssigned", operation }))
        if (event._tag === "Authenticate") sendConnected(socket)
        if (event._tag === "DeviceHello") assign(active)
        if (event._tag !== "OperationAccepted" || event.operationId !== active.id) return
        assign(abandoned)
        socket.send(JSON.stringify({ _tag: "OperationSettled", operationId: abandoned.id }))
        assign(replacement)
        socket.send(JSON.stringify({ _tag: "Error", code: "test", message: "Queue sent" }))
      })
    })
    run(relayUrl)
    await queued.promise
    expect(upgrade).toHaveBeenCalledOnce()
    firstUpgrade.reject(new Error("active upgrade exited"))
    await vi.waitFor(() => expect(upgrade).toHaveBeenCalledTimes(2))
    expect(upgrade).toHaveBeenLastCalledWith(expect.objectContaining({ target: "1.0.2" }))
  })

  it.each([1, 8, 12])(
    "finishes each of %i ordinary Bot assignments exactly once without disconnecting",
    async (count) => {
      const { server, relayUrl } = await startServer()
      const bots = Array.from({ length: count }, (_, index) => ({
        id: BotId.make(`bot-${index}`),
        name: `Bot ${index}`,
      }))
      vi.spyOn(Grok, "discoverGrokBots").mockResolvedValue(bots)
      vi.spyOn(Grok, "runGrokBot").mockResolvedValue({ result: "ready" })
      const finished: Array<string> = []
      const assigned: Array<string> = []
      let disconnected = false
      server.once("connection", (socket) => {
        socket.once("close", () => {
          disconnected = true
        })
        socket.once("message", () => sendConnected(socket))
        socket.on("message", (message) => {
          const event = JSON.parse(message.toString()) as { _tag: string; taskId?: string }
          if (event._tag === "TaskFinished" && event.taskId !== undefined) {
            finished.push(event.taskId)
          }
          if (event._tag !== "DeviceHello") {
            return
          }
          for (const bot of bots) {
            const id = makeTaskId()
            assigned.push(id)
            socket.send(
              JSON.stringify({
                _tag: "TaskAssigned",
                task: Task.make({
                  id,
                  threadId: makeThreadId(),
                  targetDeviceId: DeviceId.make("11111111-1111-4111-8111-111111111111"),
                  prompt: "hello",
                  provider: "grok-bot",
                  botId: bot.id,
                  status: "assigned",
                  createdAt: now(),
                  updatedAt: now(),
                }),
              }),
            )
          }
        })
      })
      run(relayUrl, "/fake/gateway.json")
      await vi.waitFor(() => expect(finished).toHaveLength(bots.length))
      expect(finished.toSorted()).toEqual(assigned.toSorted())
      expect(disconnected).toBe(false)
    },
  )

  it("rejects relay frames larger than the shared socket budget", async () => {
    const { server, relayUrl } = await startServer()
    const closed = new Promise<number>((resolve) => {
      server.once("connection", (socket) => {
        socket.once("message", () => socket.send(Buffer.alloc(maxSocketPayloadBytes + 1)))
        socket.once("close", resolve)
      })
    })

    run(relayUrl)

    await expect(closed).resolves.toBe(1009)
  })
})

const upgradeResult: UpgradeResult = {
  upgraded: true,
  from_version: "1.2.2",
  installed_version: "1.2.3",
  requested_version: "1.2.3",
  package_manager: "npm",
  services_restarted: ["systemd-user:cohall-device.service"],
  services_pending_restart: [],
  resumed_after_restart: false,
  dry_run: false,
}
const upgradeOperation = DeviceOperation.make({
  id: OperationId.make("66666666-6666-4666-8666-666666666666"),
  kind: "upgrade",
  status: "assigned",
  targetDeviceId: DeviceId.make("11111111-1111-4111-8111-111111111111"),
  requestedVersion: "1.2.3",
  restart: true,
  createdAt: now(),
  updatedAt: now(),
})

it("maps a typed upgrade operation to the built-in upgrader", async () => {
  let received: UpgradeOptions | undefined

  await expect(
    performDeviceOperation(upgradeOperation, "1.2.2", {
      runUpgrade: (options) => {
        received = options
        return Promise.resolve(upgradeResult)
      },
      exitOnUpgrade: true,
    }),
  ).resolves.toEqual({ result: JSON.stringify(upgradeResult), exitAfterAck: false })
  expect(received).toEqual({
    currentVersion: "1.2.2",
    target: "1.2.3",
    restart: true,
    dryRun: false,
    delegated: true,
    verifyEntrypoint: true,
  })
})

it.each([
  { restarted: ["systemd-user:cohall-relay.service"], told: true },
  { restarted: ["launchd:com.cohall.device"], told: false },
])(
  "says when an upgraded worker keeps running its old version after restarting $restarted",
  async ({ restarted, told }) => {
    const { result, exitAfterAck } = await performDeviceOperation(upgradeOperation, "1.2.2", {
      runUpgrade: () => Promise.resolve({ ...upgradeResult, services_restarted: restarted }),
    })
    expect(result.includes("still runs 1.2.2")).toBe(told)
    expect(exitAfterAck).toBe(false)
  },
)

it("keeps a supervised worker running when the owner requests --no-restart", async () => {
  const { result, exitAfterAck } = await performDeviceOperation(
    { ...upgradeOperation, restart: false },
    "1.2.2",
    {
      runUpgrade: () => Promise.resolve({ ...upgradeResult, services_restarted: [] }),
      exitOnUpgrade: true,
    },
  )
  expect(exitAfterAck).toBe(false)
  expect(result).toContain("still runs 1.2.2")
})
