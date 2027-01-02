import * as fc from "fast-check"
import { DatabaseSync } from "node:sqlite"
import { createServer } from "node:http"
import { type AddressInfo } from "node:net"
import { Effect } from "effect"
import { expect, it, onTestFinished, vi } from "vitest"
import { connectionProblem, exchangePairing, make, transport } from "./index.ts"
import {
  AttachmentName,
  AuthSession,
  maxAttachmentBytes,
  Bot,
  BotId,
  Device,
  DeviceId,
  DevicePage,
  DeviceOverview,
  RequestTaskInput,
  TaskTrace,
  TaskProgressInput,
  Timestamp,
  TaskRequestId,
  makeAuthSessionId,
  makeDeviceId,
  makeOperationId,
  makeTaskId,
  makeThreadId,
  maxDevicePageResponseBytes,
  now,
  relayStorageUnavailable,
} from "@cohall/protocol"
import { Schema } from "effect"

const pageDevice = (index: number, name: string) =>
  Device.make({
    id: DeviceId.make(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`),
    name,
    hostname: "localhost",
    platform: "linux",
    architecture: "x64",
    status: "online",
    providers: ["grok-bot"],
    capabilities: [],
    workspaces: [],
    version: "0.9.0",
    lastSeenAt: now(),
  })

it("never falls back to a fleet upgrade when an older relay lacks the single-device route", async () => {
  const paths: string[] = []
  const server = createServer((request, response) => {
    paths.push(`${request.method} ${request.url}`)
    response.writeHead(404).end(JSON.stringify({ error: "Route not found" }))
  })
  onTestFinished(() => {
    server.close()
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  const client = make({ baseUrl: `http://127.0.0.1:${port}`, token: "test" })
  const id = makeDeviceId()
  await expect(Effect.runPromise(client.previewDeviceUpgrade(id))).rejects.toThrow(
    "Upgrade the relay first",
  )
  await expect(
    Effect.runPromise(client.createUpgradeOperations({ target: "latest", restart: true }, id)),
  ).rejects.toThrow("Upgrade the relay first")
  expect(paths).toEqual([
    `GET /api/operations/devices/${id}/upgrade`,
    `POST /api/operations/devices/${id}/upgrade`,
  ])
})

it("reads compact device status without fetching full rosters and rejects unsupported relays", async () => {
  const overview = DeviceOverview.make({
    ...pageDevice(1, "worker"),
    queued: 2,
    active: 1,
    needsInput: 1,
    cancelling: 0,
  })
  const fetch = vi.spyOn(transport, "send").mockResolvedValue(Response.json([overview]))
  try {
    const client = make({ baseUrl: "http://relay.test", token: "test" })
    expect(await Effect.runPromise(client.deviceOverview())).toEqual([overview])
    expect(fetch.mock.calls[0]?.[0]).toBe("http://relay.test/api/devices/overview?view=page")
    fetch.mockResolvedValue(Response.json({ error: "Route not found" }, { status: 404 }))
    await expect(Effect.runPromise(client.deviceOverview())).rejects.toThrow("upgrade the relay")
    expect(fetch).toHaveBeenCalledTimes(2)
  } finally {
    fetch.mockRestore()
  }
})

it("reuses only a confirmed snapshot of the same watch and refreshes after a bad validator", async () => {
  const etag = 'W/"current"'
  const requests: Array<string | undefined> = []
  const server = createServer((request, response) => {
    const tag = request.headers["if-none-match"]
    requests.push(tag)
    if (tag) {
      response.writeHead(304, { etag: requests.length === 4 ? 'W/"other"' : etag }).end()
      return
    }
    response.writeHead(200, { etag }).end(JSON.stringify({ devices: [] }))
  })
  onTestFinished(() => {
    server.close()
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  const client = make({ baseUrl: `http://127.0.0.1:${port}`, token: "test" })
  const watch = client.deviceOverview("watch")
  expect(await Effect.runPromise(watch)).toEqual([])
  expect(await Effect.runPromise(watch)).toEqual([])
  expect(await Effect.runPromise(client.deviceOverview())).toEqual([])
  await expect(Effect.runPromise(watch)).rejects.toMatchObject({ status: 304 })
  expect(await Effect.runPromise(watch)).toEqual([])
  expect(requests).toEqual([undefined, etag, undefined, etag, undefined])
})

it("does not let an ordinary first-page ETag hide changes on later watch pages", async () => {
  const first = DeviceOverview.make({
    ...pageDevice(1, "first"),
    queued: 0,
    active: 0,
    needsInput: 0,
    cancelling: 0,
  })
  const last = { ...first, id: makeDeviceId(), name: "last" }
  let queued = 0
  const server = createServer((request, response) => {
    if (request.url?.includes("after=")) {
      response.end(JSON.stringify({ devices: [{ ...last, queued }] }))
      return
    }
    response.setHeader("etag", '"page-one"')
    if (request.headers["if-none-match"]) response.writeHead(304).end()
    else response.end(JSON.stringify({ devices: [first], nextCursor: first.id }))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const { port } = server.address() as AddressInfo
  const watch = make({ baseUrl: `http://127.0.0.1:${port}`, token: "test" }).deviceOverview("watch")
  expect(await Effect.runPromise(watch)).toEqual([first, last])
  queued = 1
  expect(await Effect.runPromise(watch)).toEqual([first, { ...last, queued: 1 }])
})

it("explains why the relay could not be reached", async () => {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  await new Promise<void>((resolve) => server.close(() => resolve()))
  const client = make({ baseUrl: `http://127.0.0.1:${port}`, token: "test" })
  await expect(Effect.runPromise(client.devices())).rejects.toThrow(
    `Cannot reach the relay at http://127.0.0.1:${port}: connect ECONNREFUSED 127.0.0.1:${port}`,
  )
})

it("explains why every address of a relay host refused the connection", async () => {
  const refused = ["::1", "127.0.0.1"].map(
    (address) => new Error(`connect ECONNREFUSED ${address}:8787`),
  )
  const fetch = vi
    .spyOn(transport, "send")
    .mockRejectedValue(new TypeError("fetch failed", { cause: new AggregateError(refused) }))
  try {
    const client = make({ baseUrl: "http://localhost:8787", token: "test" })
    await expect(Effect.runPromise(client.devices())).rejects.toThrow(
      "Cannot reach the relay at http://localhost:8787: connect ECONNREFUSED ::1:8787; connect ECONNREFUSED 127.0.0.1:8787",
    )
  } finally {
    fetch.mockRestore()
  }
})

it("says how to replace a credential the relay no longer accepts", async () => {
  const fetch = vi
    .spyOn(transport, "send")
    .mockResolvedValue(Response.json({ error: "Unauthorized" }, { status: 401 }))
  try {
    const client = make({ baseUrl: "http://relay.test", token: "revoked" })
    await expect(Effect.runPromise(client.inbox())).rejects.toMatchObject({
      status: 401,
      message: expect.stringMatching(/expired or been revoked.*cohall join.*restart/),
    })
    for (const ownerRequest of [
      Effect.asVoid(client.createPairing({ label: "Laptop", roles: ["client"] })),
      Effect.asVoid(client.operations()),
      Effect.asVoid(client.forgetDevice(makeDeviceId())),
    ]) {
      fetch.mockResolvedValueOnce(Response.json({ error: "Unauthorized" }, { status: 401 }))
      await expect(Effect.runPromise(ownerRequest)).rejects.toMatchObject({
        message: expect.stringMatching(/owner token.*COHALL_TOKEN/),
      })
    }
  } finally {
    fetch.mockRestore()
  }
})

it("does not quote credential fragments from bad headers or malformed pairing replies", async () => {
  const requests: Array<string | undefined> = []
  const server = createServer((request, response) => {
    requests.push(request.url)
    if (request.headers.authorization === "Bearer from-file") {
      response.end("[]")
      return
    }
    response.end('{"token":private-value}')
  })
  onTestFinished(() => {
    server.close()
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  const baseUrl = `http://127.0.0.1:${port}`
  const client = make({ baseUrl, token: "private-value\nother" })
  const invalidCredential = {
    message: "Invalid Cohall credential. Check for whitespace or invalid header characters.",
  }
  await expect(Effect.runPromise(client.inbox())).rejects.toMatchObject(invalidCredential)
  await expect(Effect.runPromise(client.createTask({ prompt: "Build" }))).rejects.toMatchObject(
    invalidCredential,
  )
  await expect(
    Effect.runPromise(exchangePairing(baseUrl, { token: "example" })),
  ).rejects.toMatchObject({
    message: "Relay returned invalid JSON",
  })
  expect(requests).toEqual(["/api/auth/pair"])
  const fromFile = make({ baseUrl, token: "from-file\r\n" })
  await expect(Effect.runPromise(fromFile.authSessions())).resolves.toEqual([])
})

it("keeps echoed credentials out of relay errors, including pairing and HTTP reason phrases", async () => {
  const authorizations: Array<string | undefined> = []
  const server = createServer(async (request, response) => {
    const header = request.headers.authorization
    authorizations.push(header)
    if (request.url === "/api/auth/pair") {
      let body = ""
      for await (const chunk of request) body += chunk
      response.writeHead(401).end(JSON.stringify({ error: `Rejected ${body}` }))
      return
    }
    if (request.url === "/api/operations") {
      response.writeHead(502, `Upstream failed for ${header}`).end()
      return
    }
    response.writeHead(403).end(JSON.stringify({ error: `Access denied for ${header}` }))
  })
  onTestFinished(() => {
    server.close()
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  const baseUrl = `http://127.0.0.1:${port}`
  const client = make({ baseUrl, token: "private-value\n" })
  await expect(Effect.runPromise(client.devices())).rejects.toMatchObject({
    status: 403,
    message: "Relay returned HTTP 403",
  })
  await expect(Effect.runPromise(client.operations())).rejects.toMatchObject({
    status: 502,
    message: "Relay returned HTTP 502",
  })
  await expect(
    Effect.runPromise(exchangePairing(baseUrl, { token: "pairing-secret" })),
  ).rejects.toMatchObject({ status: 401, message: "Relay returned HTTP 401" })
  expect(authorizations).toEqual(["Bearer private-value", "Bearer private-value", undefined])
})

it("reports a redirect as a relay configuration error", async () => {
  const requests: Array<string | undefined> = []
  const server = createServer((request, response) => {
    requests.push(request.url)
    if (request.url === "/api/auth/pair") {
      response.writeHead(307, { location: "/relay/api/auth/pair" }).end()
      return
    }
    response.end(JSON.stringify({ credentials: [] }))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  try {
    const { port } = server.address() as AddressInfo
    const pairing = exchangePairing(`http://127.0.0.1:${port}`, { token: "test" })
    await expect(Effect.runPromise(pairing)).rejects.toMatchObject({
      status: 307,
      message: "Relay returned HTTP 307. Use the final relay address in your Cohall configuration.",
    })
    expect(requests).toEqual(["/api/auth/pair"])
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

it("keeps messages but drops duplicate task text and routing fields from legacy thread responses", async () => {
  const threadId = makeThreadId()
  const createdAt = now()
  const thread = { id: threadId, title: "Review", createdAt, updatedAt: createdAt }
  const target = { targetDeviceId: makeDeviceId(), provider: "grok-bot", botId: "review" }
  const task = {
    ...target,
    id: makeTaskId(),
    threadId,
    status: "completed",
    createdAt,
    updatedAt: createdAt,
  }
  const messages = [
    {
      id: crypto.randomUUID(),
      threadId,
      role: "agent",
      authorName: "Reviewer",
      content: "Done",
      createdAt,
    },
  ]
  const server = createServer((_, response) => {
    response.end(
      JSON.stringify({
        thread,
        messages,
        truncated: false,
        latestRootTask: target,
        tasks: [{ ...task, prompt: "Review", context: "Project notes", result: "Done" }],
      }),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  onTestFinished(() => server[Symbol.asyncDispose]())
  const { port } = server.address() as AddressInfo
  const client = make({ baseUrl: `http://127.0.0.1:${port}`, token: "test" })
  await expect(Effect.runPromise(client.threadHistory(threadId))).resolves.toEqual({
    thread,
    messages,
    tasks: [task],
    truncated: false,
  })

  const other = makeThreadId()
  for (const read of [client.threadHistory(other), client.threadContext(other, "target")]) {
    await expect(Effect.runPromise(read)).rejects.toMatchObject({
      message: expect.stringContaining(`different thread than ${other}`),
    })
  }
})

it("assembles large device pages and restores name ordering", async () => {
  const description =
    "A research assistant for planning, documentation, review, and implementation. "
      .repeat(7)
      .slice(0, 512)
  const bots = Array.from({ length: 256 }, (_, index) =>
    Bot.make({ id: BotId.make(`agent-${index}`), name: `Agent ${index}`, description }),
  )
  const devices = Array.from({ length: 15 }, (_, index) =>
    Device.make({
      ...pageDevice(index + 1, `machine-${String(15 - index).padStart(2, "0")}`),
      bots,
    }),
  )
  const firstCursor = devices[13]?.id
  if (firstCursor === undefined) throw new Error("Missing first-page cursor")
  const first = DevicePage.make({ devices: devices.slice(0, 14), nextCursor: firstCursor })
  const second = DevicePage.make({ devices: devices.slice(14) })
  expect(Buffer.byteLength(JSON.stringify(devices))).toBeGreaterThan(2 * 1024 * 1024)
  expect(Buffer.byteLength(JSON.stringify(first))).toBeLessThan(2 * 1024 * 1024)

  const paths: Array<string> = []
  const fetch = vi.spyOn(transport, "send").mockImplementation(async (input) => {
    const url = new URL(String(input))
    paths.push(`${url.pathname}${url.search}`)
    if (url.pathname !== "/api/devices/page") throw new Error("Unexpected legacy request")
    return Response.json(url.searchParams.get("after") === null ? first : second)
  })
  try {
    const client = make({ baseUrl: "http://relay.test", token: "test" })
    const result = await Effect.runPromise(client.devices())
    expect(result.map((device) => device.name)).toEqual(
      Array.from({ length: 15 }, (_, index) => `machine-${String(index + 1).padStart(2, "0")}`),
    )
    const fullPages = [
      "/api/devices/page?limit=256&large=1",
      `/api/devices/page?limit=256&large=1&after=${firstCursor}`,
    ]
    expect(paths).toEqual(fullPages)
    // Older paginated relays ignore the view and send full rows on every page.
    const targets = await Effect.runPromise(client.deviceTargets("machine-01/Agent 2"))
    expect(targets.map(({ id }) => id)).toEqual(result.map(({ id }) => id))
    expect(targets[0]?.bots?.[0]).toEqual({ id: "agent-0", name: "Agent 0" })
    expect(paths.slice(2)).toEqual([
      "/api/devices/page?view=targets&large=1",
      `/api/devices/page?view=targets&large=1&after=${firstCursor}`,
    ])
    expect(
      fetch.mock.calls.map(([, init]) => new Headers(init?.headers).get("Cohall-Target")),
    ).toEqual([null, null, "machine-01%2FAgent%202", "machine-01%2FAgent%202"])
    // Relays that validate views but predate the health view still support full pages.
    fetch.mockResolvedValueOnce(Response.json({ error: "Unknown device view" }, { status: 400 }))
    const health = await Effect.runPromise(client.deviceHealth())
    expect(health.map(({ id }) => id)).toEqual(result.map(({ id }) => id))
    expect(health[0]).not.toHaveProperty("bots")
    expect(paths.slice(4)).toEqual(fullPages)
  } finally {
    fetch.mockRestore()
  }
})

it("preserves the legacy SQLite device order for every page partition", async () => {
  const db = new DatabaseSync(":memory:")
  db.exec("CREATE TABLE devices (id TEXT, name TEXT)")
  const insert = db.prepare("INSERT INTO devices VALUES (?, ?)")
  const ordered = db.prepare("SELECT id FROM devices ORDER BY name COLLATE NOCASE, id")
  let pages: DevicePage[] = []
  const fetch = vi
    .spyOn(transport, "send")
    .mockImplementation(async () => Response.json(pages.shift()))
  const client = make({ baseUrl: "http://relay.test", token: "test" })
  try {
    const name = fc
      .array(fc.constantFrom("A", "a", "B", "b", "é", "É", "水", "\0"), {
        minLength: 1,
        maxLength: 12,
      })
      .map((chars) => chars.join(""))
    await fc.assert(
      fc.asyncProperty(
        fc.array(name, { minLength: 1, maxLength: 25 }),
        fc.integer({ min: 1, max: 16 }),
        async (names, pageSize) => {
          db.exec("DELETE FROM devices")
          const devices = names.map((name, index) => pageDevice(index, name))
          for (const device of devices) insert.run(device.id, device.name)
          pages = []
          for (let start = 0; start < devices.length; start += pageSize) {
            const batch = devices.slice(start, start + pageSize)
            const last = batch.at(-1)
            pages.push(
              DevicePage.make({
                devices: batch,
                ...(last && start + pageSize < devices.length && { nextCursor: last.id }),
              }),
            )
          }
          expect((await Effect.runPromise(client.devices())).map((device) => device.id)).toEqual(
            ordered.all().map((row) => row.id),
          )
        },
      ),
      { examples: [[["a\0z", "A\0a"], 1]] },
    )
  } finally {
    fetch.mockRestore()
    db.close()
  }
})

it("falls back to the full legacy list only when the page route is missing", async () => {
  const devices = [pageDevice(1, "Zulu"), pageDevice(2, "Alpha")]
  const paths: Array<string> = []
  const fetch = vi.spyOn(transport, "send").mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname
    paths.push(path)
    return path === "/api/devices/page"
      ? Response.json({ error: "Route not found" }, { status: 404 })
      : Response.json(devices)
  })
  try {
    const client = make({ baseUrl: "http://relay.test", token: "test" })
    expect(await Effect.runPromise(client.devices())).toEqual(devices)
    expect(paths).toEqual(["/api/devices/page", "/api/devices"])
    const versions = await Effect.runPromise(client.deviceVersions())
    expect(versions).toEqual(
      devices.map(({ id, name, version, status }) => ({ id, name, version, status })),
    )
  } finally {
    fetch.mockRestore()
  }
})

it("does not hide a page failure by requesting the legacy list", async () => {
  const fetch = vi
    .spyOn(transport, "send")
    .mockResolvedValue(Response.json({ error: "Unavailable" }, { status: 500 }))
  try {
    const client = make({ baseUrl: "http://relay.test", token: "test" })
    await expect(Effect.runPromise(client.devices())).rejects.toMatchObject({ status: 500 })
    expect(fetch).toHaveBeenCalledTimes(1)
  } finally {
    fetch.mockRestore()
  }
})

it("rejects a page that repeats the previous cursor", async () => {
  const first = pageDevice(1, "Alpha")
  const second = pageDevice(2, "Beta")
  const pages = [
    DevicePage.make({ devices: [first], nextCursor: first.id }),
    DevicePage.make({ devices: [first, second], nextCursor: second.id }),
  ]
  const fetch = vi
    .spyOn(transport, "send")
    .mockImplementation(async () => Response.json(pages.shift()))
  try {
    const client = make({ baseUrl: "http://relay.test", token: "test" })
    await expect(Effect.runPromise(client.devices())).rejects.toMatchObject({
      message: "Relay device page did not advance",
    })
  } finally {
    fetch.mockRestore()
  }
})

it("accepts an empty terminal page if devices disappear between requests", async () => {
  const first = pageDevice(1, "Alpha")
  const pages = [
    DevicePage.make({ devices: [first], nextCursor: first.id }),
    DevicePage.make({ devices: [] }),
  ]
  const fetch = vi
    .spyOn(transport, "send")
    .mockImplementation(async () => Response.json(pages.shift()))
  try {
    const client = make({ baseUrl: "http://relay.test", token: "test" })
    expect(await Effect.runPromise(client.devices())).toEqual([first])
  } finally {
    fetch.mockRestore()
  }
})

it("rejects a later device page over its response limit", async () => {
  const first = pageDevice(1, "Alpha")
  const page = JSON.stringify(DevicePage.make({ devices: [] }))
  const oversized = `${page}${" ".repeat(maxDevicePageResponseBytes + 1 - Buffer.byteLength(page))}`
  const responses = [
    Response.json(DevicePage.make({ devices: [first], nextCursor: first.id })),
    new Response(oversized),
  ]
  const fetch = vi.spyOn(transport, "send").mockImplementation(async () => {
    const response = responses.shift()
    if (response === undefined) throw new Error("Unexpected page request")
    return response
  })
  try {
    const client = make({ baseUrl: "http://relay.test", token: "test" })
    await expect(Effect.runPromise(client.devices())).rejects.toMatchObject({
      message: "Relay response exceeded 3 MiB",
    })
    expect(fetch).toHaveBeenCalledTimes(2)
  } finally {
    fetch.mockRestore()
  }
})

const largeTrace = () => {
  const at = now()
  const device = Schema.decodeUnknownSync(Device)({
    id: makeDeviceId(),
    name: "target",
    hostname: "localhost",
    platform: "linux",
    architecture: "x64",
    status: "online",
    providers: ["codex"],
    capabilities: [
      { id: "task-clarification", label: "Clarification", detail: "\0".repeat(512) },
      ...Array.from({ length: 63 }, (_, index) => ({
        id: `cap${index}`,
        label: "x",
        detail: "\0".repeat(512),
      })),
    ],
    workspaces: Array.from({ length: 64 }, () => ({
      path: "\\".repeat(4096),
      label: "\0".repeat(256),
    })),
    version: "0.9.0",
    lastSeenAt: at,
  })
  const bots = Array.from({ length: 256 }, (_, index) => ({
    id: `bot${index}`,
    name: "x",
    description: "\0".repeat(512),
  }))
  const trace = Schema.decodeUnknownSync(TaskTrace)({
    taskId: makeTaskId(),
    threadId: makeThreadId(),
    status: "completed",
    provider: "codex",
    targetDevice: { ...device, bots },
    createdAt: at,
    updatedAt: at,
    completedAt: at,
    events: [],
    truncated: false,
    clarifications: Array.from({ length: 10 }, () => ({
      id: crypto.randomUUID(),
      question: `q${"\0".repeat(4095)}`,
      at,
      answer: { text: `a${"\0".repeat(4095)}`, at },
    })),
  })
  expect(Buffer.byteLength(JSON.stringify({ _tag: "DeviceHello", device }))).toBeLessThan(
    1024 * 1024,
  )
  expect(
    Buffer.byteLength(
      JSON.stringify({ _tag: "DeviceHeartbeat", deviceId: device.id, status: "online", bots }),
    ),
  ).toBeLessThan(1024 * 1024)
  return trace
}

it("reads a completed trace built from accepted device updates and clarification rounds", async () => {
  const trace = largeTrace()
  const payload = JSON.stringify(trace)
  expect(Buffer.byteLength(payload)).toBeGreaterThan(2 * 1024 * 1024)
  expect(Buffer.byteLength(payload)).toBeLessThan(4 * 1024 * 1024)
  const fetch = vi.spyOn(transport, "send").mockResolvedValue(new Response(payload))
  try {
    const client = make({ baseUrl: "http://relay.test", token: "test" })
    const received = await Effect.runPromise(client.traceTask(trace.taskId))
    expect(received.taskId).toBe(trace.taskId)
    expect(received.status).toBe("completed")
    expect(received.clarifications).toHaveLength(10)
    expect(received.targetDevice.bots).toHaveLength(256)
  } finally {
    fetch.mockRestore()
  }
})

it("enforces the route's byte limit independently of the last response chunk", async () => {
  const trace = largeTrace()
  const client = make({ baseUrl: "http://relay.test", token: "test" })
  const fetch = vi.spyOn(transport, "send")
  try {
    for (const { value, read, mib } of [
      { value: trace, read: () => Effect.runPromise(client.traceTask(trace.taskId)), mib: 4 },
      { value: [], read: () => Effect.runPromise(client.deviceOverview()), mib: 2 },
    ]) {
      const json = Buffer.from(JSON.stringify(value))
      const limit = mib * 1024 * 1024
      for (const delta of [-1, 0, 1]) {
        const bytes = Buffer.alloc(limit + delta, " ")
        json.copy(bytes)
        for (const split of [1, json.length, bytes.length - 1]) {
          fetch.mockResolvedValueOnce(
            new Response(
              new ReadableStream({
                start(controller) {
                  controller.enqueue(bytes.subarray(0, split))
                  controller.enqueue(bytes.subarray(split))
                  controller.close()
                },
              }),
            ),
          )
          if (delta > 0)
            await expect(read()).rejects.toMatchObject({
              message: `Relay response exceeded ${mib} MiB`,
            })
          else await expect(read()).resolves.toEqual(value)
        }
      }
    }
  } finally {
    fetch.mockRestore()
  }
})

it("keeps the network cause when any response stream breaks after partial delivery", async () => {
  const baseUrl = "http://relay.test"
  const client = make({ baseUrl, token: "test" })
  const operations = {
    deviceOverview: () => Effect.runPromise(client.deviceOverview()),
    readAttachment: () =>
      Effect.runPromise(client.readAttachment(makeTaskId(), AttachmentName.make("test.txt"))),
    exchangePairing: () => Effect.runPromise(exchangePairing(baseUrl, { token: "test" })),
  }
  const fetch = vi.spyOn(transport, "send")
  try {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ maxLength: 4096 }),
        fc.string({ minLength: 1 }),
        async (prefix, reason) => {
          for (const [name, read] of Object.entries(operations)) {
            let sent = false
            fetch.mockResolvedValueOnce(
              new Response(
                new ReadableStream({
                  pull(controller) {
                    if (sent) throw new TypeError("terminated", { cause: new Error(reason) })
                    sent = true
                    controller.enqueue(prefix)
                  },
                }),
              ),
            )
            await expect(read()).rejects.toMatchObject({
              _tag: "RelayClient.RequestError",
              operation: `RelayClient.${name}`,
              message: `terminated: ${reason}`,
            })
          }
        },
      ),
    )
  } finally {
    fetch.mockRestore()
  }
})

it("rejects malformed UTF-8 in JSON responses", async () => {
  const payload = Buffer.from(JSON.stringify([pageDevice(1, "Label")]))
  payload[payload.indexOf("Label")] = 0xff
  const fetch = vi
    .spyOn(transport, "send")
    .mockImplementation(async (input) =>
      new URL(String(input)).pathname === "/api/devices/page"
        ? Response.json({ error: "Route not found" }, { status: 404 })
        : new Response(payload),
    )
  try {
    const client = make({ baseUrl: "http://relay.test", token: "test" })
    await expect(Effect.runPromise(client.devices())).rejects.toMatchObject({
      _tag: "RelayClient.DecodeError",
      message: "Relay returned invalid UTF-8",
    })
  } finally {
    fetch.mockRestore()
  }
})

it.each(
  ["getTask", "exchangePairing", "readAttachment"].flatMap((operation) =>
    [200, 503].map((status) => ({ operation, status })),
  ),
)(
  "closes a partial $status $operation response when its caller cancels",
  async ({ status, operation }) => {
    const headersReceived = Promise.withResolvers<void>()
    const originalSend = transport.send
    const send = vi.spyOn(transport, "send")
    let responseClosed = false
    const server = createServer((_request, response) => {
      response.once("close", () => {
        responseClosed = true
      })
      response.writeHead(status, { "content-type": "application/json" })
      response.write("{")
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const controller = new AbortController()
    try {
      const address = server.address()
      if (address === null || typeof address === "string") throw new Error("Missing test port")
      send.mockImplementation(async (...arguments_) => {
        const response = await originalSend(...arguments_)
        headersReceived.resolve()
        return response
      })
      const baseUrl = `http://127.0.0.1:${address.port}`
      const client = make({ baseUrl, token: "test" })
      const options = { signal: controller.signal }
      const running =
        operation === "getTask"
          ? Effect.runPromise(client.getTask(makeTaskId()), options)
          : operation === "readAttachment"
            ? Effect.runPromise(
                client.readAttachment(makeTaskId(), AttachmentName.make("data.bin")),
                options,
              )
            : Effect.runPromise(exchangePairing(baseUrl, { token: "test" }), options)
      const rejected = expect(running).rejects.toBeDefined()
      await headersReceived.promise
      await new Promise<void>((resolve) => setImmediate(resolve))
      controller.abort()
      await rejected
      await vi.waitFor(() => expect(responseClosed).toBe(true))
    } finally {
      controller.abort()
      send.mockRestore()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  },
)

it.each([
  {
    name: "a rejected pairing",
    status: 503,
    body: JSON.stringify({ error: "Pairing unavailable" }),
    error: {
      _tag: "RelayClient.RequestError",
      message: "Pairing unavailable",
      status: 503,
    },
  },
  {
    name: "an oversized pairing response",
    status: 200,
    body: " ".repeat(2 * 1024 * 1024 + 1),
    error: { _tag: "RelayClient.DecodeError", message: "Relay response exceeded 2 MiB" },
  },
])("preserves the error for $name", async ({ status, body, error }) => {
  const fetch = vi.spyOn(transport, "send").mockResolvedValue(new Response(body, { status }))
  try {
    await expect(
      Effect.runPromise(exchangePairing("http://relay.test", { token: "test" })),
    ).rejects.toMatchObject({ operation: "RelayClient.exchangePairing", ...error })
  } finally {
    fetch.mockRestore()
  }
})

it("refuses progress, clarification, and keyed submissions against older relays", async () => {
  let posted = false
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json")
    if (request.url === "/api/health") {
      response.end(JSON.stringify({ ok: true }))
      return
    }
    posted = true
    response.writeHead(404).end("{}")
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  try {
    const address = server.address()
    if (address === null || typeof address === "string") throw new Error("Missing test port")
    const client = make({ baseUrl: `http://127.0.0.1:${address.port}`, token: "test" })
    await expect(
      Effect.runPromise(
        client.createTask({
          requestId: TaskRequestId.make(crypto.randomUUID()),
          prompt: "Build",
        }),
      ),
    ).rejects.toMatchObject({ message: "Upgrade the Cohall relay before using task request IDs" })
    await expect(
      Effect.runPromise(
        client.reportTaskProgress(
          makeTaskId(),
          Schema.decodeUnknownSync(TaskProgressInput)({ note: "Testing" }),
        ),
      ),
    ).rejects.toMatchObject({
      message: "Upgrade the Cohall relay before reporting task progress",
    })
    await expect(
      Effect.runPromise(
        client.requestTaskInput(
          makeTaskId(),
          Schema.decodeUnknownSync(RequestTaskInput)({
            runId: crypto.randomUUID(),
            question: "Which branch?",
          }),
        ),
      ),
    ).rejects.toMatchObject({
      message: "Upgrade the Cohall relay before requesting clarification",
    })
    expect(posted).toBe(false)
    await expect(
      Effect.runPromise(
        client.createTask({
          prompt: "Deadline",
          expiresAt: Timestamp.make("2100-01-01T00:00:00Z"),
        }),
      ),
    ).rejects.toMatchObject({ message: "Upgrade the Cohall relay before using task deadlines" })
    expect(posted).toBe(false)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

it.each([true, false])(
  "waits out an unavailable relay when it can recognise a repeated task (%s)",
  async (taskIdempotency) => {
    const submitted: Array<unknown> = []
    const server = createServer(async (request, response) => {
      response.setHeader("content-type", "application/json")
      if (request.url === "/api/health") {
        response.end(JSON.stringify({ ok: true, taskIdempotency }))
        return
      }
      let body = ""
      for await (const chunk of request) body += String(chunk)
      submitted.push(JSON.parse(body))
      if (submitted.length === 3) {
        response.writeHead(409).end(JSON.stringify({ error: "Reached the relay" }))
        return
      }
      response.writeHead(503).end(JSON.stringify({ error: relayStorageUnavailable }))
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
    const { port } = server.address() as AddressInfo
    const onOutage = vi.fn()
    const client = make({ baseUrl: `http://127.0.0.1:${port}`, token: "test", onOutage })
    await expect(Effect.runPromise(client.createTask({ prompt: "Build" }))).rejects.toMatchObject({
      message: taskIdempotency ? "Reached the relay" : relayStorageUnavailable,
    })
    expect(submitted).toHaveLength(taskIdempotency ? 3 : 1)
    expect(onOutage).toHaveBeenCalledTimes(taskIdempotency ? 2 : 1)
    expect(new Set(submitted.map((task) => JSON.stringify(task))).size).toBe(1)
  },
)

it("rejects files before submitting to a relay without attachment support", async () => {
  let created = false
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json")
    if (request.url === "/api/health") {
      response.end(JSON.stringify({ ok: true, version: "0.6.2" }))
      return
    }
    created = true
    response.writeHead(500).end("{}")
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  try {
    const port = (server.address() as AddressInfo).port
    const client = make({ baseUrl: `http://127.0.0.1:${port}`, token: "test" })
    await expect(
      Effect.runPromise(
        client.createTask({
          prompt: "Inspect",
          attachments: [{ name: "image.png", data: Buffer.from("image").toString("base64") }],
        }),
      ),
    ).rejects.toMatchObject({ message: "Upgrade the Cohall relay before sending file attachments" })
    expect(created).toBe(false)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

it("returns the same attachment bytes for every chunking and rejects empty or oversized files", async () => {
  let chunks: Uint8Array[] = []
  const server = createServer((_request, response) => {
    for (const chunk of chunks) response.write(chunk)
    response.end()
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  const client = make({ baseUrl: `http://127.0.0.1:${port}`, token: "test" })
  const read = () =>
    Effect.runPromise(client.readAttachment(makeTaskId(), AttachmentName.make("data.bin")))
  try {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.uint8Array({ maxLength: 1024 }), { minLength: 1, maxLength: 12 }),
        async (parts) => {
          chunks = parts
          const bytes = Buffer.concat(parts)
          if (bytes.length === 0)
            await expect(read()).rejects.toMatchObject({ _tag: "RelayClient.DecodeError" })
          else expect(Buffer.from(await read())).toEqual(bytes)
        },
      ),
    )
    for (const size of [0, maxAttachmentBytes, maxAttachmentBytes + 1]) {
      const bytes = Buffer.alloc(size, 127)
      chunks = [bytes.subarray(0, size - 1), bytes.subarray(size - 1)]
      if (size === maxAttachmentBytes) expect(Buffer.from(await read()).equals(bytes)).toBe(true)
      else await expect(read()).rejects.toMatchObject({ _tag: "RelayClient.DecodeError" })
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

const relayAnswering = async (
  finish: typeof onTestFinished,
  replies: ReadonlyArray<readonly [number, unknown]>,
  health = {},
) => {
  const requests: Array<string> = []
  const server = createServer((request, response) => {
    request.resume()
    response.setHeader("content-type", "application/json")
    if (request.url === "/api/health") {
      response.end(JSON.stringify(health))
      return
    }
    const [status, reply] = replies[requests.length] ?? [500, { error: "Unexpected request" }]
    requests.push(`${request.method} ${request.url}`)
    response.writeHead(status).end(JSON.stringify(reply))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  finish(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const { port } = server.address() as AddressInfo
  return { client: make({ baseUrl: `http://127.0.0.1:${port}`, token: "test" }), requests, server }
}
const restarting = [503, { error: "Restarting" }] as const
const notRunning = [409, { error: "Task must be running to report progress" }] as const

it("combines task counts across usage pages and preserves the original report order", async ({
  onTestFinished,
}) => {
  const first = {
    id: pageDevice(1, "Zulu").id,
    name: "Zulu",
    counts: [
      { provider: "codex", status: "completed", tasks: 4 },
      { provider: "codex", status: "needs_input", tasks: 1 },
    ],
  }
  const last = {
    id: pageDevice(2, "alpha").id,
    name: "alpha",
    counts: [
      { provider: "claude-code", status: "completed", tasks: 2 },
      { provider: "codex", status: "queued", tasks: 3 },
    ],
  }
  const { client, requests } = await relayAnswering(onTestFinished, [
    [200, { devices: [first], nextCursor: first.id }],
    [200, { devices: [last] }],
  ])
  expect(await Effect.runPromise(client.usage())).toMatchObject({
    retainedTasks: 10,
    byStatus: { completed: 6, needs_input: 1, queued: 3 },
    byProvider: [
      { provider: "codex", tasks: 8 },
      { provider: "claude-code", tasks: 2 },
    ],
    devices: [
      { deviceName: "alpha", tasks: 5, byStatus: { completed: 2, queued: 3 } },
      { deviceName: "Zulu", tasks: 5, byProvider: [{ provider: "codex", tasks: 5 }] },
    ],
  })
  expect(requests[1]).toContain(`after=${first.id}`)
})

it("lists restricted sessions with full device lists beyond the general response limit", async ({
  onTestFinished,
}) => {
  const targets = [makeDeviceId(), ...Array.from({ length: 255 }, () => makeDeviceId())] as const
  const timestamp = now()
  const sessions = Array.from({ length: 215 }, (_, index) =>
    AuthSession.make({
      id: makeAuthSessionId(),
      label: `Worker ${index}`,
      role: "client",
      scope: { tasks: "own", targets },
      createdAt: timestamp,
      expiresAt: timestamp,
      lastSeenAt: timestamp,
    }),
  )
  const { client } = await relayAnswering(onTestFinished, [[200, sessions]])
  const listed = await Effect.runPromise(client.authSessions())
  expect(listed).toHaveLength(sessions.length)
  expect(listed.at(-1)).toEqual(sessions.at(-1))
})

it("keeps queued upgrades and long installer errors in the same report", async ({
  onTestFinished,
}) => {
  const timestamp = now()
  const upgrades = Array.from({ length: 50 }, () => ({
    id: makeOperationId(),
    targetDeviceId: makeDeviceId(),
    kind: "upgrade",
    requestedVersion: "latest",
    restart: true,
    createdAt: timestamp,
    updatedAt: timestamp,
  }))
  const error = "无法下载".repeat(4_096)
  const report = [
    ...upgrades.map((item) => ({ ...item, id: makeOperationId(), status: "queued" })),
    ...upgrades.map((item) => ({ ...item, status: "failed", completedAt: timestamp, error })),
  ]
  const { client } = await relayAnswering(onTestFinished, [[200, report]])
  await expect(Effect.runPromise(client.operations())).resolves.toEqual(report)
})

it("looks up an upgrade in the recent list only when the relay lacks the lookup route", async ({
  onTestFinished,
}) => {
  const recent = {
    id: makeOperationId(),
    targetDeviceId: makeDeviceId(),
    kind: "upgrade",
    status: "queued",
    requestedVersion: "latest",
    restart: true,
    createdAt: now(),
    updatedAt: now(),
  }
  const missing = makeOperationId()
  const legacy = [404, { error: "Route not found" }] as const
  const { client } = await relayAnswering(onTestFinished, [
    legacy,
    [200, [{ ...recent, id: makeOperationId() }, recent]],
    legacy,
    [200, [recent]],
    [404, { error: `Unknown device operation ${missing}` }],
  ])
  await expect(Effect.runPromise(client.getOperation(recent.id))).resolves.toEqual(recent)
  await expect(Effect.runPromise(client.getOperation(missing))).rejects.toThrow("Upgrade the relay")
  await expect(Effect.runPromise(client.getOperation(missing))).rejects.toThrow(
    "Unknown device operation",
  )
})

it("explains that an older relay cannot clear the whole inbox", async ({ onTestFinished }) => {
  const { client, requests } = await relayAnswering(onTestFinished, [
    [404, { error: "Route not found" }],
  ])
  await expect(Effect.runPromise(client.clearInbox())).rejects.toThrow(
    "Upgrade the relay to clear the inbox in one command",
  )
  expect(requests).toEqual(["POST /api/inbox/ack"])
})

it("explains that an older relay cannot list tasks", async ({ onTestFinished }) => {
  const { client, requests } = await relayAnswering(onTestFinished, [
    [404, { error: "Route not found" }],
  ])
  await expect(Effect.runPromise(client.listTasks({ active: true }))).rejects.toThrow(
    "Upgrade the relay to list tasks",
  )
  expect(requests).toEqual(["GET /api/tasks?active=1"])
})

it("uses version pages for an all-device preview on older relays", async ({ onTestFinished }) => {
  const { id, name, status, version } = pageDevice(1, "Laptop")
  const device = { id, name, status, version }
  const { client, requests } = await relayAnswering(onTestFinished, [
    [404, { error: "Route not found" }],
    [200, { devices: [device] }],
  ])
  await expect(Effect.runPromise(client.previewDeviceUpgrade())).resolves.toEqual([device])
  expect(requests).toEqual([
    "GET /api/operations/upgrades",
    "GET /api/devices/page?view=versions&large=1",
  ])
})

it("reads consecutive device pages over one relay connection", async ({ onTestFinished }) => {
  const first = pageDevice(1, "Alpha")
  const second = pageDevice(2, "Beta")
  const { client, server } = await relayAnswering(onTestFinished, [
    [200, { devices: [first], nextCursor: first.id }],
    [200, { devices: [second] }],
  ])
  let connections = 0
  server.on("connection", () => connections++)
  expect(await Effect.runPromise(client.devices())).toEqual([first, second])
  expect(connections).toBe(1)
})

it.concurrent("delivers a worker's update through a relay restart", async ({ onTestFinished }) => {
  const progress = { note: "Halfway", at: now() }
  const { client, requests } = await relayAnswering(onTestFinished, [restarting, [200, progress]], {
    taskProgress: true,
  })
  const update = client.reportTaskProgress(
    makeTaskId(),
    Schema.decodeUnknownSync(TaskProgressInput)({ note: progress.note }),
  )
  expect(await Effect.runPromise(update)).toEqual(progress)
  expect(requests).toHaveLength(2)
})

it.concurrent("reads the inbox through a relay restart", async ({ onTestFinished }) => {
  const { client, requests } = await relayAnswering(onTestFinished, [
    restarting,
    [200, { items: [], hasMore: false }],
  ])
  await Effect.runPromise(client.inbox())
  expect(requests).toHaveLength(2)
})

it.concurrent("finds the current turn after a restart so the worker can ask a question", async ({
  onTestFinished,
}) => {
  const turn = { id: makeTaskId(), runId: crypto.randomUUID() }
  const { client } = await relayAnswering(onTestFinished, [restarting, [200, turn]])
  expect(await Effect.runPromise(client.getTaskTurn(turn.id))).toEqual(turn)
})

it.each([
  ["a task that is not running", { taskProgress: true }, "Task must be running", 1],
  ["a relay without progress support", {}, "Upgrade the Cohall relay", 0],
])("reports %s without waiting", async (_case, health, message, sent) => {
  const { client, requests } = await relayAnswering(onTestFinished, [notRunning], health)
  const update = client.reportTaskProgress(
    makeTaskId(),
    Schema.decodeUnknownSync(TaskProgressInput)({ note: "Halfway" }),
  )
  await expect(Effect.runPromise(update)).rejects.toThrow(message)
  expect(requests).toHaveLength(sent)
})

it("warns that a task may be running when the relay's reply is lost", async ({
  onTestFinished,
}) => {
  const { client } = await relayAnswering(onTestFinished, [[502, { error: "Bad gateway" }]])
  await expect(
    Effect.runPromise(client.createTask({ prompt: "Deploy", targetDeviceId: makeDeviceId() })),
  ).rejects.toThrow("Bad gateway. The relay may have accepted this task. Check cohall tasks")
})

it.each([
  [502, "Upstream connection failed: ECONNREFUSED"],
  [503, "Service Unavailable"],
])(
  "keeps the lost submission warning after a proxy's %i and a rejected retry",
  async (status, error) => {
    const { client, requests } = await relayAnswering(
      onTestFinished,
      [
        [status, { error }],
        [401, { error: "Session expired" }],
      ],
      { taskIdempotency: true },
    )
    await expect(Effect.runPromise(client.createTask({ prompt: "Deploy" }))).rejects.toMatchObject({
      status: 401,
      message: expect.stringContaining("Session expired. The relay may have accepted this task"),
    })
    expect(requests).toHaveLength(2)
  },
)

it("warns without resubmitting when an accepted task cannot be decoded", async ({
  onTestFinished,
}) => {
  const { client, requests } = await relayAnswering(onTestFinished, [[201, {}]], {
    taskIdempotency: true,
  })
  await expect(Effect.runPromise(client.createTask({ prompt: "Deploy" }))).rejects.toMatchObject({
    _tag: "RelayClient.DecodeError",
    message: expect.stringContaining("Check cohall tasks or the list_tasks tool"),
  })
  expect(requests).toHaveLength(1)
})

it("does not accept a different thread's result after submitting a follow-up", async ({
  onTestFinished,
}) => {
  const threadId = makeThreadId()
  const reply = {
    id: makeTaskId(),
    threadId: makeThreadId(),
    targetDeviceId: makeDeviceId(),
    provider: "codex",
    status: "completed",
    prompt: "Continue",
    result: "Unrelated answer",
    createdAt: now(),
    updatedAt: now(),
  }
  const { client, requests } = await relayAnswering(onTestFinished, [[201, reply]])
  await expect(
    Effect.runPromise(client.createTask({ threadId, prompt: "Continue" })),
  ).rejects.toMatchObject({
    message: expect.stringMatching(/different thread.*Check cohall tasks/),
  })
  expect(requests).toHaveLength(1)
})

it.each([
  "connect ECONNREFUSED 127.0.0.1:8787",
  "relay.test did not connect within 10 seconds",
  "certificate has expired",
])("doesn't claim a task may be running after %s", async (reason) => {
  const send = vi
    .spyOn(transport, "send")
    .mockRejectedValue(new TypeError("fetch failed", { cause: new Error(reason) }))
  onTestFinished(() => void send.mockRestore())
  const client = make({ baseUrl: "https://relay.test", token: "test" })
  vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout"] })
  onTestFinished(() => void vi.useRealTimers())
  let message: string | undefined
  void Effect.runPromise(
    client.createTask({ prompt: "Deploy", targetDeviceId: makeDeviceId() }),
  ).catch((cause: Error) => {
    message = cause.message
  })
  while (message === undefined) await vi.advanceTimersByTimeAsync(1_000)
  expect(message).toBe(`Cannot reach the relay at https://relay.test: ${reason}`)
})

it("caches confirmed relay capabilities across calls while rechecking unconfirmed ones", async ({
  onTestFinished,
}) => {
  let healthCalls = 0
  let upgraded = false
  const timestamp = now()
  const taskId = makeTaskId()
  const server = createServer((request, response) => {
    request.resume()
    response.setHeader("content-type", "application/json")
    if (request.url === "/api/health") {
      healthCalls += 1
      response.end(
        JSON.stringify(
          upgraded
            ? {
                ok: true,
                taskIdempotency: true,
                taskDeadlines: true,
                taskProgress: true,
                taskClarification: true,
              }
            : { ok: true, taskProgress: true },
        ),
      )
      return
    }
    if (request.url?.endsWith("/progress")) {
      response.end(JSON.stringify({ note: "Working", at: timestamp }))
      return
    }
    response.writeHead(201).end(
      JSON.stringify({
        id: taskId,
        threadId: makeThreadId(),
        targetDeviceId: makeDeviceId(),
        provider: "codex",
        status: "queued",
        prompt: "Build",
        createdAt: timestamp,
        updatedAt: timestamp,
      }),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  onTestFinished(() => {
    server.closeAllConnections()
    return new Promise<void>((resolve) => server.close(() => resolve()))
  })
  const { port } = server.address() as AddressInfo
  const client = make({ baseUrl: `http://127.0.0.1:${port}`, token: "test" })

  for (let count = 0; count < 10; count += 1) {
    await Effect.runPromise(
      client.reportTaskProgress(
        taskId,
        Schema.decodeUnknownSync(TaskProgressInput)({ note: `Step ${count}` }),
      ),
    )
  }
  expect(healthCalls).toBe(1)

  // Missing flags are not cached so an upgraded relay is picked up without restarting the client.
  await expect(
    Effect.runPromise(
      client.createTask({
        prompt: "Deadline",
        expiresAt: Timestamp.make("2100-01-01T00:00:00Z"),
      }),
    ),
  ).rejects.toMatchObject({ message: "Upgrade the Cohall relay before using task deadlines" })
  expect(healthCalls).toBe(2)

  upgraded = true
  await Effect.runPromise(
    client.createTask({
      prompt: "Deadline",
      requestId: TaskRequestId.make(crypto.randomUUID()),
      expiresAt: Timestamp.make("2100-01-01T00:00:00Z"),
    }),
  )
  await Effect.runPromise(
    client.createTask({
      prompt: "Deadline 2",
      requestId: TaskRequestId.make(crypto.randomUUID()),
      expiresAt: Timestamp.make("2100-01-01T00:00:00Z"),
    }),
  )
  expect(healthCalls).toBe(3)
})

it("mentions a proxy that Node was not told to use", () => {
  onTestFinished(() => void vi.unstubAllEnvs())
  const refused = new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND") })
  const problem = (url: string) => connectionProblem(url, refused)
  vi.stubEnv("NODE_USE_ENV_PROXY", undefined)
  vi.stubEnv("HTTPS_PROXY", "http://proxy.example:3128")
  expect(problem("https://relay.test")).toContain("set NODE_USE_ENV_PROXY=1")
  expect(problem("http://relay.test")).not.toContain("NODE_USE_ENV_PROXY")
  vi.stubEnv("NODE_USE_ENV_PROXY", "1")
  expect(problem("https://relay.test")).not.toContain("NODE_USE_ENV_PROXY")
})
