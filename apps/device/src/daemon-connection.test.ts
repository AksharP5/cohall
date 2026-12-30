import { DeviceId, now } from "@cohall/protocol"
import { Effect } from "effect"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import type { Duplex } from "node:stream"
import { afterEach, expect, it, vi } from "vitest"
import { WebSocket, WebSocketServer } from "ws"
import { DeviceConfiguration } from "./config.ts"
import { runDaemon } from "./daemon.ts"

const realSetTimeout = setTimeout
const realClearTimeout = clearTimeout
const cleanups: Array<() => Promise<void>> = []

const waitFor = async <A>(promise: Promise<A>): Promise<A> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = realSetTimeout(() => reject(new Error("Timed out waiting for socket event")), 2_000)
      }),
    ])
  } finally {
    realClearTimeout(timer)
  }
}

const startRelay = async (
  stall?: "upgrade" | "authentication" | "pongs" | { code: number; reason: string },
) => {
  const server = createServer()
  const websocketServer = new WebSocketServer({ noServer: true, autoPong: stall !== "pongs" })
  const sockets = new Set<Duplex>()
  const firstAttempt = Promise.withResolvers<void>()
  const firstAuthentication = Promise.withResolvers<void>()
  const firstClosed = Promise.withResolvers<void>()
  const firstConnected = Promise.withResolvers<WebSocket>()
  const reconnected = Promise.withResolvers<void>()
  const controller = new AbortController()
  let attempts = 0
  let daemon: Promise<void> | undefined
  cleanups.push(async () => {
    controller.abort()
    for (const socket of websocketServer.clients) socket.terminate()
    for (const socket of sockets) socket.destroy()
    await daemon
    await Promise.all([
      new Promise<void>((resolve) => websocketServer.close(() => resolve())),
      new Promise<void>((resolve) => server.close(() => resolve())),
    ])
  })
  server.on("upgrade", (request, socket, head) => {
    attempts += 1
    sockets.add(socket)
    socket.on("error", () => {})
    socket.once("close", () => sockets.delete(socket))
    if (attempts === 1) {
      firstAttempt.resolve()
      socket.once("close", () => firstClosed.resolve())
      if (stall === "upgrade") {
        socket.once("end", () => socket.destroy())
        socket.resume()
        return
      }
    }
    websocketServer.handleUpgrade(request, socket, head, (connection) => {
      const first = attempts === 1
      connection.on("message", (raw) => {
        const event: unknown = JSON.parse(raw.toString())
        if (typeof event !== "object" || event === null || !("_tag" in event)) return
        if (event._tag === "Authenticate") {
          if (first) firstAuthentication.resolve()
          if (typeof stall === "object") {
            connection.close(stall.code, stall.reason)
            return
          }
          if (first && stall === "authentication") return
          connection.send(
            JSON.stringify({ _tag: "Connected", serverVersion: "test", connectedAt: now() }),
          )
        }
        if (event._tag === "DeviceHello") {
          if (first) firstConnected.resolve(connection)
          else reconnected.resolve()
        }
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (address === null || typeof address === "string") throw new Error("Missing relay address")
  daemon = Effect.runPromise(
    runDaemon(
      DeviceConfiguration.make({
        relayUrl: `http://127.0.0.1:${address.port}`,
        token: "device-token",
        id: DeviceId.make("11111111-1111-4111-8111-111111111111"),
        name: "test-device",
        workspaces: [process.cwd()],
      }),
    ),
    { signal: controller.signal },
  ).catch(() => {})
  await waitFor(firstAttempt.promise)
  return {
    websocketServer,
    firstAuthentication: firstAuthentication.promise,
    firstClosed: firstClosed.promise,
    firstConnected: firstConnected.promise,
    reconnected: reconnected.promise,
    attempts: () => attempts,
    stop: async () => {
      controller.abort()
      await daemon
    },
  }
}

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()))
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it.each(["upgrade", "authentication"] as const)(
  "retries a stalled %s without waiting for the peer to close",
  async (phase) => {
    vi.useFakeTimers({
      toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    })
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const relay = await startRelay(phase)
    if (phase === "authentication") {
      await waitFor(relay.firstAuthentication)
      const socket = relay.websocketServer.clients.values().next().value
      if (socket === undefined) throw new Error("Missing authenticated socket")
      const pong = new Promise<void>((resolve) => socket.once("pong", () => resolve()))
      socket.ping()
      await waitFor(pong)
    }
    await vi.advanceTimersByTimeAsync(10_000)
    await waitFor(relay.firstClosed)
    await new Promise<void>((resolve) => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(2_000)
    await waitFor(relay.reconnected)
    expect(relay.attempts()).toBe(2)
    expect(errors.mock.calls).toEqual([
      ["Cannot reach the relay: it did not answer within 10 seconds"],
    ])
  },
)

it.each([
  [4003, "Authentication failed", true],
  [4008, "Device limit reached", true],
  [1001, "Server restarting", false],
] as const)("reports application close %i once across retries", async (code, reason, rejected) => {
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
  })
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined)
  const relay = await startRelay({ code, reason })
  await waitFor(relay.firstClosed)
  for (let attempt = 2; attempt <= 3; attempt += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(2_000)
    await vi.waitFor(() => expect(relay.attempts()).toBe(attempt))
  }
  await relay.stop()
  expect(errors.mock.calls).toEqual(
    rejected ? [[`Relay connection closed: ${reason} (${code})`]] : [],
  )
})

it("explains an outage once, even when each retry fails differently, and stays quiet when stopped", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined)
  let attempts = 0
  const server = createServer()
  server.on("upgrade", (_request, socket) => {
    attempts += 1
    socket.on("error", () => {})
    socket.end(`HTTP/1.1 ${attempts % 2 === 1 ? "502 Bad Gateway" : "503 Unavailable"}\r\n\r\n`)
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const { port } = server.address() as AddressInfo
  const controller = new AbortController()
  const daemon = Effect.runPromise(
    runDaemon(
      DeviceConfiguration.make({
        relayUrl: `http://127.0.0.1:${port}`,
        token: "device-token",
        id: DeviceId.make("11111111-1111-4111-8111-111111111111"),
        name: "test-device",
        workspaces: [process.cwd()],
      }),
    ),
    {
      signal: controller.signal,
    },
  ).catch(() => undefined)
  await vi.waitFor(() => expect(attempts).toBeGreaterThan(2), { timeout: 10_000 })
  controller.abort()
  await daemon
  expect(errors.mock.calls).toEqual([["Cannot reach the relay: Unexpected server response: 502"]])
})

it("says when it connects and when an outage ends, but not on every reconnect", async () => {
  const lines: Array<string> = []
  vi.spyOn(console, "error").mockImplementation((line: string) => void lines.push(line))
  vi.spyOn(console, "log").mockImplementation((line: string) => void lines.push(line))
  const relay = new WebSocketServer({ noServer: true })
  const server = createServer()
  let attempts = 0
  server.on("upgrade", (request, socket, head) => {
    attempts += 1
    if (attempts === 2) {
      socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n")
      return
    }
    relay.handleUpgrade(request, socket, head, (client) => {
      client.once("message", () => {
        client.send(
          JSON.stringify({ _tag: "Connected", serverVersion: "test", connectedAt: now() }),
        )
        client.once("message", () => client.close(1001))
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const relayUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const controller = new AbortController()
  const daemon = Effect.runPromise(
    runDaemon(
      DeviceConfiguration.make({
        relayUrl,
        token: "device-token",
        id: DeviceId.make("11111111-1111-4111-8111-111111111111"),
        name: "test-device",
        workspaces: [process.cwd()],
      }),
    ),
    { signal: controller.signal },
  ).catch(() => undefined)
  cleanups.push(async () => {
    controller.abort()
    await daemon
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  await vi.waitFor(() => expect(attempts).toBeGreaterThan(4), { timeout: 15_000 })
  expect(lines).toEqual([
    `Connected to ${relayUrl} as test-device`,
    "Cannot reach the relay: Unexpected server response: 502",
    `Connected to ${relayUrl} as test-device`,
  ])
}, 20_000)

it("replaces a silent connection within seconds", async () => {
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
  })
  const relay = await startRelay("pongs")
  await waitFor(relay.firstConnected)
  await vi.advanceTimersByTimeAsync(16_000)
  await waitFor(relay.firstClosed)
  await new Promise<void>((resolve) => setImmediate(resolve))
  await vi.advanceTimersByTimeAsync(2_000)
  await waitFor(relay.reconnected)
  expect(relay.attempts()).toBe(2)
})

it("gives a result on a slow uplink time to arrive before replacing the connection", async () => {
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
  })
  const relay = await startRelay("pongs")
  const socket = await waitFor(relay.firstConnected)
  const settled = new Promise<void>((resolve) =>
    socket.on("message", (raw) => {
      if (raw.toString().includes('"TaskCancelled"')) resolve()
    }),
  )
  const taskId = "22222222-2222-4222-8222-222222222222"
  socket.send(JSON.stringify({ _tag: "CancelTask", taskId }))
  await waitFor(settled)
  await vi.advanceTimersByTimeAsync(40_000)
  expect(socket.readyState).toBe(WebSocket.OPEN)
  await vi.advanceTimersByTimeAsync(10_000)
  await waitFor(relay.firstClosed)
})

it.each([
  ["waking from sleep", 120_000],
  ["its clock moving back an hour", -3_600_000],
])("reconnects within seconds of %s", async (_case, clockChange) => {
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
  })
  const relay = await startRelay()
  await waitFor(relay.firstConnected)
  vi.setSystemTime(Date.now() + clockChange)
  await vi.advanceTimersByTimeAsync(2_000)
  await waitFor(relay.firstClosed)
  await new Promise<void>((resolve) => setImmediate(resolve))
  await vi.advanceTimersByTimeAsync(2_000)
  await waitFor(relay.reconnected)
  expect(relay.attempts()).toBe(2)
})

it("keeps a healthy connection open and clears its watchdog on shutdown", async () => {
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
  })
  const relay = await startRelay()
  const socket = await waitFor(relay.firstConnected)
  for (let elapsed = 0; elapsed < 60; elapsed += 6) {
    const pinged = new Promise<void>((resolve) => socket.once("ping", () => resolve()))
    await vi.advanceTimersByTimeAsync(6_000)
    await waitFor(pinged)
    // The worker's next frame shows it has read the pong.
    const pong = new Promise<void>((resolve) => socket.once("pong", () => resolve()))
    socket.ping()
    await waitFor(pong)
    expect(socket.readyState).toBe(WebSocket.OPEN)
    expect(relay.attempts()).toBe(1)
  }
  await relay.stop()
  await waitFor(relay.firstClosed)
  await vi.advanceTimersByTimeAsync(120_000)
  expect(relay.attempts()).toBe(1)
  expect(vi.getTimerCount()).toBe(0)
})
