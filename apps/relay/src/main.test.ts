import { describe, expect, it, onTestFinished, vi } from "vitest"
import { Schema } from "effect"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:net"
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

it("reports a storage failure while checking a credential as unavailable, not unauthorized", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-auth-storage-"))
  const server = createServer().listen(0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  await new Promise((resolve) => server.close(resolve))
  if (address === null || typeof address === "string") throw new Error("Expected a TCP port")
  const owner = "storage-failure-owner-token".padEnd(64, "0")
  const relay = spawn(process.execPath, [fileURLToPath(new URL("main.ts", import.meta.url))], {
    env: {
      ...process.env,
      COHALL_RELAY_HOST: "127.0.0.1",
      COHALL_RELAY_PORT: String(address.port),
      COHALL_DATA_DIR: directory,
      COHALL_TOKEN: owner,
    },
    stdio: "ignore",
  })
  const exited = once(relay, "exit")
  onTestFinished(async () => {
    try {
      if (relay.exitCode === null && relay.signalCode === null) {
        relay.kill("SIGTERM")
        await exited
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
  const baseUrl = `http://127.0.0.1:${address.port}`
  const request = (path: string, token: string, body?: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  await vi.waitFor(async () => expect((await fetch(`${baseUrl}/api/health`)).ok).toBe(true), {
    timeout: 10_000,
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
})

it("retries transient task read failures before advancing a slot and only skips disappeared rows", async () => {
  const deviceId = makeDeviceId()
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
    targetDeviceId: deviceId,
    status: "queued" as const,
    provider,
    ...(botId === undefined ? {} : { botId }),
  })

  // Transient read error on head: retries once and dispatches the head without jumping the queue.
  let cliFirstReads = 0
  const dispatchedAfterRetry: Array<string> = []
  const retryOutcome = await dispatchPendingQueue({
    tasks: [pending(cliFirst), pending(cliSecond)],
    hasDevice: () => true,
    sendCancellation: () => undefined,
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
    sendCancellation: () => undefined,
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
    sendCancellation: () => undefined,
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
