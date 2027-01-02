import { AuthSessionId, DeviceId, SocketEvent, Timestamp, makeTaskId } from "@cohall/protocol"
import { expect, it, vi } from "vitest"
import { WebSocket } from "ws"
import { Hub, closeSocket, sendSocketEvent, type ConnectionSocket } from "./hub.ts"

const socket = (): ConnectionSocket =>
  ({
    readyState: WebSocket.OPEN,
    ping: () => {},
    data: {
      processing: Promise.resolve(),
      stageDeadline: undefined,
      probeDeadline: undefined,
      preAuthFrameReceived: false,
      queuedMessages: 0,
      closed: false,
    },
  }) as unknown as ConnectionSocket

it.each([WebSocket.CLOSING, WebSocket.CLOSED])(
  "does not retain authentication results for a disconnected socket (state %i)",
  (state) => {
    const hub = new Hub()
    const connection = socket()
    Object.defineProperty(connection, "readyState", { value: state })
    expect(hub.attach(connection, {})).toBe(false)
    expect(hub.pendingConnections()).toBe(0)
  },
)

it("permits only one socket per device session", () => {
  const hub = new Hub()
  const sessionId = AuthSessionId.make("11111111-1111-4111-8111-111111111111")
  const first = socket()
  const second = socket()
  expect(hub.attach(first, { sessionId })).toBe(true)
  expect(hub.attach(second, { sessionId })).toBe(false)
  hub.detach(first)
  expect(hub.attach(second, { sessionId })).toBe(true)
})

it("closes a forgotten worker even if it has authenticated but not registered yet", () => {
  const hub = new Hub()
  const pending = socket()
  const other = socket()
  const deviceId = DeviceId.make(crypto.randomUUID())
  pending.close = vi.fn()
  other.close = vi.fn()
  hub.attach(pending, {
    sessionId: AuthSessionId.make(crypto.randomUUID()),
    boundDeviceId: deviceId,
  })
  hub.attach(other, {
    sessionId: AuthSessionId.make(crypto.randomUUID()),
    boundDeviceId: DeviceId.make(crypto.randomUUID()),
  })

  hub.closeDevice(deviceId)
  expect(pending.close).toHaveBeenCalledWith(4003, "Device forgotten")
  expect(other.close).not.toHaveBeenCalled()
})

it("rejects a revoked socket before its close handshake finishes", () => {
  const hub = new Hub()
  const sessionId = AuthSessionId.make("11111111-1111-4111-8111-111111111111")
  const deviceId = DeviceId.make("22222222-2222-4222-8222-222222222222")
  const connection = socket()
  connection.close = () => {
    Object.defineProperty(connection, "readyState", { value: WebSocket.CLOSING })
  }
  hub.attach(connection, { sessionId })
  hub.registerDevice(deviceId, connection)
  expect(hub.isAuthorized(connection)).toBe(true)

  hub.closeSession(sessionId)
  hub.updateSessionExpiry(connection, Timestamp.make("2100-01-01T00:00:00.000Z"))

  expect(hub.isAuthorized(connection)).toBe(false)
  expect(hub.detach(connection)).toBe(deviceId)
})

it.each([WebSocket.OPEN, WebSocket.CLOSING, WebSocket.CLOSED])(
  "dispatches to the affected socket only while open and keeps its peer available (state %i)",
  (state) => {
    const hub = new Hub()
    const affected = socket()
    const peer = socket()
    const first = DeviceId.make(crypto.randomUUID())
    const second = DeviceId.make(crypto.randomUUID())
    const event = SocketEvent.make({ _tag: "CancelTask", taskId: makeTaskId() })
    for (const [id, connection] of [
      [first, affected],
      [second, peer],
    ] as const) {
      hub.attach(connection, {})
      hub.registerDevice(id, connection)
      connection.send = vi.fn()
    }
    Object.defineProperty(affected, "readyState", { value: state })
    expect(hub.isAuthorized(affected)).toBe(state === WebSocket.OPEN)
    expect(hub.sendToDevice(first, event)).toBe(state === WebSocket.OPEN)
    if (state === WebSocket.OPEN) expect(affected.send).toHaveBeenCalledOnce()
    else expect(affected.send).not.toHaveBeenCalled()
    hub.detach(affected)
    expect(hub.sendToDevice(second, event)).toBe(true)
    expect(peer.send).toHaveBeenCalledOnce()
  },
)

it("keeps a renewed socket authorized beyond its original expiry and enforces the new deadline", () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  try {
    vi.setSystemTime("2030-03-31T00:00:00.000Z")
    const hub = new Hub()
    const connection = socket()
    connection.close = vi.fn()
    const sessionId = AuthSessionId.make("11111111-1111-4111-8111-111111111111")
    hub.attach(connection, {
      sessionId,
      expiresAt: Timestamp.make("2030-04-01T00:00:00.000Z"),
    })
    hub.updateSessionExpiry(connection, Timestamp.make("2030-06-29T00:00:00.000Z"))
    vi.setSystemTime("2030-04-02T00:00:00.000Z")
    expect(hub.isAuthorized(connection)).toBe(true)
    expect(hub.sessionId(connection)).toBe(sessionId)
    vi.setSystemTime("2030-06-29T00:00:00.000Z")
    expect(hub.isAuthorized(connection)).toBe(false)
    expect(connection.close).toHaveBeenCalledWith(4003, "Session expired")
  } finally {
    vi.useRealTimers()
  }
})

it("bounds owner sockets and accepts one registration per socket", () => {
  const hub = new Hub()
  const owners = Array.from({ length: 17 }, socket)
  expect(owners.slice(0, 16).every((connection) => hub.attach(connection, {}))).toBe(true)
  const first = owners[0]
  const overflow = owners[16]
  if (first === undefined || overflow === undefined) {
    throw new Error("Expected owner socket fixtures")
  }
  expect(hub.attach(overflow, {})).toBe(false)

  const deviceId = DeviceId.make("22222222-2222-4222-8222-222222222222")
  expect(hub.pendingConnections()).toBe(16)
  expect(hub.registerDevice(deviceId, first)).toBe(true)
  expect(hub.registerDevice(deviceId, first)).toBe(false)
  expect(hub.pendingConnections()).toBe(15)
})

it.each(["channel", "device", "reply"] as const)(
  "allows a replacement worker after a failed %s send",
  (path) => {
    const hub = new Hub()
    const deviceId = DeviceId.make(crypto.randomUUID())
    const connection = socket()
    connection.send = () => {
      throw new Error("Disconnected during send")
    }
    connection.terminate = () => {
      Object.defineProperty(connection, "readyState", { value: WebSocket.CLOSING })
    }
    hub.attach(connection, {})
    hub.registerDevice(deviceId, connection)
    const event = SocketEvent.make({ _tag: "CancelTask", taskId: makeTaskId() })
    if (path === "channel") expect(hub.openChannel(deviceId)?.send(event)).toBe("uncertain")
    else if (path === "device") expect(hub.sendToDevice(deviceId, event)).toBe(false)
    else
      expect(sendSocketEvent(connection, { _tag: "TaskSettled", taskId: makeTaskId() })).toBe(
        "uncertain",
      )
    expect(hub.hasDevice(deviceId)).toBe(false)

    const replacement = socket()
    replacement.send = vi.fn()
    hub.attach(replacement, {})
    expect(hub.registerDevice(deviceId, replacement)).toBe(true)
    expect(hub.sendToDevice(deviceId, event)).toBe(true)
    expect(replacement.send).toHaveBeenCalledWith(JSON.stringify(event))
  },
)

it("releases owner and pending caps when sockets are closing and force-terminates silent closes", () => {
  vi.useFakeTimers()
  try {
    const hub = new Hub()
    const owners = Array.from({ length: 16 }, () => {
      const connection = socket()
      connection.close = () => {
        Object.defineProperty(connection, "readyState", { value: WebSocket.CLOSING })
      }
      connection.terminate = vi.fn(() => {
        Object.defineProperty(connection, "readyState", { value: WebSocket.CLOSED })
      })
      return connection
    })
    expect(owners.every((connection) => hub.attach(connection, {}))).toBe(true)
    expect(hub.pendingConnections()).toBe(16)

    const stalled = owners[0]!
    closeSocket(stalled, 4003, "Device registration timeout", 2_000)
    expect(stalled.readyState).toBe(WebSocket.CLOSING)
    expect(hub.pendingConnections()).toBe(15)

    const replacement = socket()
    expect(hub.attach(replacement, {})).toBe(true)
    expect(hub.pendingConnections()).toBe(16)

    vi.advanceTimersByTime(1_999)
    expect(stalled.terminate).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(stalled.terminate).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})
