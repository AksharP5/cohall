import { describe, expect, it, onTestFinished } from "vitest"
import { Schema } from "effect"
import { startRelay, stop } from "./test-process.ts"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { Database } from "./database.ts"
import {
  BotId,
  makeDeviceId,
  makeAuthSessionId,
  makeTaskId,
  now,
  AuthSession,
  AttachmentName,
  CreateTaskInput,
  maxAttachmentBytes,
} from "@cohall/protocol"
import {
  canReadTaskAttachments,
  dispatchPendingQueue,
  maxTaskRequestBodyBytes,
  relayListenOptions,
  socketByteLength,
  startRelayServer,
} from "./main.ts"

const configuration = { host: "127.0.0.1", port: 8787 }

it("accepts a schema-valid task with maximum escaped text and two maximum files", () => {
  const data = Buffer.alloc(maxAttachmentBytes).toString("base64")
  const task = Schema.decodeUnknownSync(CreateTaskInput)({
    prompt: "\0".repeat(131_072),
    context: "\0".repeat(131_072),
    title: "\0".repeat(256),
    workspace: "\0".repeat(4_096),
    attachments: [
      { name: AttachmentName.make("first.txt"), data },
      { name: AttachmentName.make("second.txt"), data },
    ],
  })

  expect(Buffer.byteLength(JSON.stringify(task))).toBeLessThan(maxTaskRequestBodyBytes)
})

it("measures raw WebSocket frame byte length across Buffer, Buffer[], and ArrayBuffer inputs", () => {
  expect(socketByteLength(Buffer.from("hello"))).toBe(5)
  expect(socketByteLength([Buffer.from("hel"), Buffer.from("lo!")])).toBe(6)
  expect(socketByteLength(new ArrayBuffer(12))).toBe(12)
})

describe("relay listener", () => {
  it("uses the configured host and port without socket activation", () => {
    expect(relayListenOptions(configuration, {}, 100)).toEqual(configuration)
    expect(relayListenOptions(configuration, { LISTEN_PID: "99", LISTEN_FDS: "1" }, 100)).toEqual(
      configuration,
    )
  })

  it("accepts the systemd socket while the relay service restarts", () => {
    expect(
      relayListenOptions(
        configuration,
        { LISTEN_PID: "100", LISTEN_FDS: "1", LISTEN_FDNAMES: "cohall-relay" },
        100,
      ),
    ).toEqual({ fd: 3 })
    expect(
      relayListenOptions(
        configuration,
        {
          LISTEN_PID: "100",
          LISTEN_FDS: "2",
          LISTEN_FDNAMES: "metrics:cohall-relay",
        },
        100,
      ),
    ).toEqual({ fd: 4 })
  })

  it("rejects an ambiguous set of inherited sockets", () => {
    expect(() =>
      relayListenOptions(
        configuration,
        { LISTEN_PID: "100", LISTEN_FDS: "2", LISTEN_FDNAMES: "one:two" },
        100,
      ),
    ).toThrow("none was named cohall-relay")
  })
})

it("limits device file reads to its target tasks", () => {
  const targetDeviceId = makeDeviceId()
  const task = { targetDeviceId }
  const session = (role: "client" | "device", deviceId = targetDeviceId) =>
    AuthSession.make({
      id: makeAuthSessionId(),
      label: role,
      role,
      deviceId,
      createdAt: now(),
      lastSeenAt: now(),
      expiresAt: now(),
    })
  expect(canReadTaskAttachments("owner", task)).toBe(true)
  expect(canReadTaskAttachments(session("client", makeDeviceId()), task)).toBe(true)
  expect(canReadTaskAttachments(session("device"), task)).toBe(true)
  expect(canReadTaskAttachments(session("device", makeDeviceId()), task)).toBe(false)
})

it("tells a storage failure apart from a bad credential and names a full disk", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-auth-storage-"))
  const owner = "storage-failure-owner-token".padEnd(64, "0")
  const { relay, baseUrl } = await startRelay(directory, owner, {
    args: [fileURLToPath(new URL("main.ts", import.meta.url))],
  })
  onTestFinished(async () => {
    try {
      await stop(relay)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
  const request = (path: string, token: string, body?: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const invite = (await (
    await request("/api/auth/pairings", owner, { label: "Client", roles: ["client"] })
  ).json()) as { readonly token: string }
  const database = new Database(join(directory, "cohall.db"))
  onTestFinished(() => database.close())

  expect((await request("/api/auth/pair", "", {})).status).toBe(400)
  expect((await request("/api/auth/pair", "", { token: "cohall_pair_invalid" })).status).toBe(401)
  const whileSessionsAreMissing = async (check: () => Promise<void>) => {
    database.exec("ALTER TABLE auth_sessions RENAME TO unavailable_sessions")
    await check()
    database.exec("ALTER TABLE unavailable_sessions RENAME TO auth_sessions")
  }
  await whileSessionsAreMissing(async () =>
    expect((await request("/api/auth/pair", "", { token: invite.token })).status).toBe(503),
  )
  const pairResponse = await request("/api/auth/pair", "", { token: invite.token })
  expect(pairResponse.status).toBe(201)
  const paired = (await pairResponse.json()) as {
    readonly credentials: ReadonlyArray<{ readonly token: string }>
  }
  const token = paired.credentials[0]?.token
  if (token === undefined) throw new Error("Expected a client credential")
  await whileSessionsAreMissing(async () =>
    expect((await request("/api/inbox", token)).status).toBe(503),
  )
  expect((await request("/api/inbox", token)).status).toBe(200)

  database.exec(`CREATE TRIGGER full_disk BEFORE INSERT ON auth_pairings
    BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`)
  const refused = await request("/api/auth/pairings", owner, { label: "Next", roles: ["client"] })
  expect(refused.status).toBe(507)
  expect(await refused.json()).toEqual({
    error: "The relay's disk is full. Free up space on the relay computer, then try again.",
  })

  const oversized = await fetch(`${baseUrl}/api/auth/pair`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "x".repeat(70 * 1024),
  })
  expect(oversized.status).toBe(413)
  expect(oversized.headers.get("connection")).toBe("close")
})

it("retries transient task read failures before advancing a slot and only skips disappeared rows", async () => {
  const cliFirst = makeTaskId()
  const cliSecond = makeTaskId()
  const missing = makeTaskId()
  const botTask = makeTaskId()
  const pending = (
    id: ReturnType<typeof makeTaskId>,
    provider: "codex" | "grok-bot" = "codex",
    botId?: ReturnType<typeof BotId.make>,
  ) => ({
    id,
    provider,
    ...(botId === undefined ? {} : { botId }),
  })

  // Transient read error on head: retries once and dispatches the head without jumping the queue.
  let cliFirstReads = 0
  const dispatchedAfterRetry: Array<string> = []
  const retryOutcome = await dispatchPendingQueue({
    tasks: [pending(cliFirst), pending(cliSecond)],
    hasDevice: () => true,
    loadTask: async (id) => {
      if (id === cliFirst && cliFirstReads++ === 0) return { _tag: "Unavailable" }
      return { _tag: "Task", task: id }
    },
    dispatchTask: async (id) => {
      dispatchedAfterRetry.push(id)
      return { task: id, slotOccupied: true }
    },
  })
  expect(dispatchedAfterRetry).toEqual([cliFirst])
  expect(retryOutcome.hadUnavailable).toBe(false)

  // Persistent storage failure blocks only that slot and requests a retry; a missing head is skipped; independent slots proceed.
  const dispatchedPersistent: Array<string> = []
  const persistentOutcome = await dispatchPendingQueue({
    tasks: [
      pending(missing),
      pending(cliFirst),
      pending(cliSecond),
      pending(botTask, "grok-bot", BotId.make("research")),
    ],
    hasDevice: () => true,
    loadTask: async (id) => {
      if (id === missing) return { _tag: "Missing" }
      if (id === cliFirst) return { _tag: "Unavailable" }
      return { _tag: "Task", task: id }
    },
    dispatchTask: async (id) => {
      dispatchedPersistent.push(id)
      return { task: id, slotOccupied: true }
    },
  })
  expect(dispatchedPersistent).toEqual([botTask])
  expect(persistentOutcome.hadUnavailable).toBe(true)
  expect(persistentOutcome.dispatched.get(botTask)).toBe(botTask)

  // A claim failure inside dispatchTask also marks the scan unavailable without letting later work jump ahead.
  const dispatchedAfterClaimError: Array<string> = []
  const claimErrorOutcome = await dispatchPendingQueue({
    tasks: [
      pending(cliFirst),
      pending(cliSecond),
      pending(botTask, "grok-bot", BotId.make("research")),
    ],
    hasDevice: () => true,
    loadTask: async (id) => ({ _tag: "Task", task: id }),
    dispatchTask: async (id) => {
      if (id === cliFirst) throw new Error("storage unavailable")
      dispatchedAfterClaimError.push(id)
      return { task: id, slotOccupied: true }
    },
  })
  expect(dispatchedAfterClaimError).toEqual([botTask])
  expect(claimErrorOutcome.hadUnavailable).toBe(true)
  expect(claimErrorOutcome.claimError).toBeInstanceOf(Error)
})

it("starts and shuts down an in-process relay server cleanly on an ephemeral port", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-relay-inproc-"))
  const relay = await startRelayServer(
    {
      host: "127.0.0.1",
      port: 0,
      token: "in-process-relay-token".padEnd(64, "0"),
      dataDirectory: directory,
      databasePath: join(directory, "cohall.db"),
      allowRemote: false,
      historyTaskLimit: 1_000,
    },
    { quiet: true },
  )
  onTestFinished(async () => {
    await relay.shutdown()
    await rm(directory, { recursive: true, force: true })
  })
  expect(relay.port).toBeGreaterThan(0)
  const response = await fetch(`${relay.baseUrl}/api/health`)
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ ok: true })
  await relay.shutdown()
  await expect(fetch(`${relay.baseUrl}/api/health`)).rejects.toThrow()
})
