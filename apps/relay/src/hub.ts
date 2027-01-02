import type { AuthSessionId, DeviceId, SocketEvent, Timestamp } from "@cohall/protocol"
import { WebSocket } from "ws"

export interface ConnectionData {
  processing: Promise<void>
  stageDeadline: ReturnType<typeof setTimeout> | undefined
  probeDeadline: ReturnType<typeof setTimeout> | undefined
  closeDeadline?: ReturnType<typeof setTimeout> | undefined
  preAuthFrameReceived: boolean
  queuedMessages: number
  closed: boolean
}

export type ConnectionSocket = WebSocket & { data: ConnectionData }

interface Principal {
  readonly sessionId?: AuthSessionId
  readonly boundDeviceId?: DeviceId
  readonly expiresAt?: Timestamp
}

export type SendOutcome = "sent" | "not_sent" | "uncertain"

export const sendSocketEvent = (
  socket: ConnectionSocket,
  event: SocketEvent | string,
): SendOutcome => {
  if (socket.readyState !== WebSocket.OPEN) return "not_sent"
  try {
    socket.send(typeof event === "string" ? event : JSON.stringify(event))
    return "sent"
  } catch {
    // The worker may have received the event. Reconcile pending work on reconnect.
    socket.terminate()
    return "uncertain"
  }
}

const probeTimeoutMs = 5_000
const closeGraceMs = 2_000

export const settleProbe = (socket: ConnectionSocket): void => {
  clearTimeout(socket.data.probeDeadline)
  socket.data.probeDeadline = undefined
}

export const clearCloseDeadline = (socket: ConnectionSocket): void => {
  if (socket.data.closeDeadline === undefined) return
  clearTimeout(socket.data.closeDeadline)
  socket.data.closeDeadline = undefined
}

// A peer that ignores Close frames otherwise keeps ws waiting 30s before releasing the socket.
export const closeSocket = (
  socket: ConnectionSocket,
  code: number,
  reason: string,
  graceMs = closeGraceMs,
): void => {
  if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
    socket.close(code, reason)
  }
  if (
    socket.data.closeDeadline === undefined &&
    socket.readyState !== WebSocket.CLOSED &&
    typeof socket.terminate === "function"
  ) {
    const deadline = setTimeout(() => {
      socket.data.closeDeadline = undefined
      if (socket.readyState !== WebSocket.CLOSED) socket.terminate()
    }, graceMs)
    deadline.unref?.()
    socket.data.closeDeadline = deadline
  }
}

// A worker that lost power or its network leaves an open socket that would lock out its return.
const probe = (socket: ConnectionSocket): void => {
  if (socket.data.probeDeadline !== undefined) return
  socket.data.probeDeadline = setTimeout(() => socket.terminate(), probeTimeoutMs)
  socket.ping()
}

export class Hub {
  readonly #principals = new Map<ConnectionSocket, Principal>()
  readonly #devices = new Map<DeviceId, ConnectionSocket>()
  readonly #deviceIds = new Map<ConnectionSocket, DeviceId>()
  readonly #sessions = new Map<AuthSessionId, ConnectionSocket>()
  readonly #ownerSockets = new Set<ConnectionSocket>()
  readonly #pending = new Set<ConnectionSocket>()

  attach(socket: ConnectionSocket, principal: Principal): boolean {
    if (socket.readyState !== WebSocket.OPEN) return false
    if (principal.sessionId === undefined) {
      if (this.#ownerSockets.size >= 16) {
        for (const existing of this.#ownerSockets) {
          if (existing.readyState !== WebSocket.OPEN) this.#ownerSockets.delete(existing)
        }
      }
      if (this.#ownerSockets.size >= 16) {
        return false
      }
      this.#ownerSockets.add(socket)
    } else {
      const existing = this.#sessions.get(principal.sessionId)
      if (existing !== undefined && existing.readyState === WebSocket.OPEN) {
        probe(existing)
        return false
      }
      this.#sessions.set(principal.sessionId, socket)
    }
    this.#principals.set(socket, principal)
    this.#pending.add(socket)
    if (socket.data.stageDeadline !== undefined) {
      clearTimeout(socket.data.stageDeadline)
      socket.data.stageDeadline = undefined
    }
    return true
  }

  isAuthorized(socket: ConnectionSocket): boolean {
    if (socket.readyState !== WebSocket.OPEN) {
      return false
    }
    const principal = this.#principals.get(socket)
    if (principal === undefined) {
      return false
    }
    if (principal.expiresAt !== undefined && Date.parse(principal.expiresAt) <= Date.now()) {
      closeSocket(socket, 4003, "Session expired")
      return false
    }
    return true
  }

  boundDeviceId(socket: ConnectionSocket): DeviceId | undefined {
    return this.#principals.get(socket)?.boundDeviceId
  }

  sessionId(socket: ConnectionSocket): AuthSessionId | undefined {
    return this.#principals.get(socket)?.sessionId
  }

  updateSessionExpiry(socket: ConnectionSocket, expiresAt: Timestamp): void {
    const principal = this.#principals.get(socket)
    if (principal !== undefined) {
      this.#principals.set(socket, { ...principal, expiresAt })
    }
  }

  registerDevice(deviceId: DeviceId, socket: ConnectionSocket): boolean {
    if (this.#deviceIds.has(socket)) {
      return false
    }
    const previous = this.#devices.get(deviceId)
    if (previous !== undefined && previous !== socket && previous.readyState === WebSocket.OPEN) {
      probe(previous)
      return false
    }
    this.#devices.set(deviceId, socket)
    this.#deviceIds.set(socket, deviceId)
    this.#pending.delete(socket)
    if (socket.data.stageDeadline !== undefined) {
      clearTimeout(socket.data.stageDeadline)
      socket.data.stageDeadline = undefined
    }
    return true
  }

  pendingConnections(): number {
    for (const socket of this.#pending) {
      if (socket.readyState !== WebSocket.OPEN) this.#pending.delete(socket)
    }
    return this.#pending.size
  }

  detach(socket: ConnectionSocket): DeviceId | undefined {
    settleProbe(socket)
    clearCloseDeadline(socket)
    if (socket.data.stageDeadline !== undefined) {
      clearTimeout(socket.data.stageDeadline)
    }
    const principal = this.#principals.get(socket)
    this.#principals.delete(socket)
    this.#ownerSockets.delete(socket)
    this.#pending.delete(socket)
    if (principal?.sessionId !== undefined && this.#sessions.get(principal.sessionId) === socket) {
      this.#sessions.delete(principal.sessionId)
    }
    const deviceId = this.#deviceIds.get(socket)
    this.#deviceIds.delete(socket)
    if (deviceId === undefined || this.#devices.get(deviceId) !== socket) {
      return undefined
    }
    this.#devices.delete(deviceId)
    return deviceId
  }

  deviceId(socket: ConnectionSocket): DeviceId | undefined {
    return this.#deviceIds.get(socket)
  }

  closeSession(sessionId: AuthSessionId): void {
    for (const [socket, principal] of this.#principals) {
      if (principal.sessionId === sessionId) {
        closeSocket(socket, 4003, "Session revoked")
      }
    }
  }

  closeDevice(deviceId: DeviceId): void {
    for (const [socket, principal] of this.#principals) {
      if (principal.boundDeviceId === deviceId || this.#deviceIds.get(socket) === deviceId) {
        closeSocket(socket, 4003, "Device forgotten")
      }
    }
  }

  hasDevice(deviceId: DeviceId): boolean {
    return this.#devices.get(deviceId)?.readyState === WebSocket.OPEN
  }

  openChannel(
    deviceId: DeviceId,
  ): { readonly send: (event: SocketEvent | string) => SendOutcome } | undefined {
    const socket = this.#devices.get(deviceId)
    if (socket?.readyState !== WebSocket.OPEN || !this.isAuthorized(socket)) {
      return undefined
    }
    return { send: (event) => sendSocketEvent(socket, event) }
  }

  sendToDevice(deviceId: DeviceId, event: SocketEvent): boolean {
    return this.openChannel(deviceId)?.send(event) === "sent"
  }
}
