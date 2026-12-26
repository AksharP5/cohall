import type { AuthSessionId, DeviceId, SocketEvent, Timestamp } from "@cohall/protocol"
import { WebSocket } from "ws"

export interface ConnectionData {
  processing: Promise<void>
  stageDeadline: ReturnType<typeof setTimeout> | undefined
  probeDeadline: ReturnType<typeof setTimeout> | undefined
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

const probeTimeoutMs = 5_000

export const settleProbe = (socket: ConnectionSocket): void => {
  clearTimeout(socket.data.probeDeadline)
  socket.data.probeDeadline = undefined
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

  attach(socket: ConnectionSocket, principal: Principal): boolean {
    if (socket.readyState !== WebSocket.OPEN) return false
    if (principal.sessionId === undefined) {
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
      socket.close(4003, "Session expired")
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
    if (socket.data.stageDeadline !== undefined) {
      clearTimeout(socket.data.stageDeadline)
      socket.data.stageDeadline = undefined
    }
    return true
  }

  pendingConnections(): number {
    return this.#principals.size - this.#deviceIds.size
  }

  detach(socket: ConnectionSocket): DeviceId | undefined {
    settleProbe(socket)
    if (socket.data.stageDeadline !== undefined) {
      clearTimeout(socket.data.stageDeadline)
    }
    const principal = this.#principals.get(socket)
    this.#principals.delete(socket)
    this.#ownerSockets.delete(socket)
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
        socket.close(4003, "Session revoked")
      }
    }
  }

  closeDevice(deviceId: DeviceId): void {
    for (const [socket, principal] of this.#principals) {
      if (principal.boundDeviceId === deviceId || this.#deviceIds.get(socket) === deviceId) {
        socket.close(4003, "Device forgotten")
      }
    }
  }

  hasDevice(deviceId: DeviceId): boolean {
    return this.#devices.get(deviceId)?.readyState === WebSocket.OPEN
  }

  openChannel(
    deviceId: DeviceId,
  ): { readonly send: (event: SocketEvent) => SendOutcome } | undefined {
    const socket = this.#devices.get(deviceId)
    if (socket?.readyState !== WebSocket.OPEN || !this.isAuthorized(socket)) {
      return undefined
    }
    return {
      send: (event: SocketEvent): SendOutcome => {
        if (socket.readyState !== WebSocket.OPEN) {
          return "not_sent"
        }
        try {
          socket.send(JSON.stringify(event))
          return "sent"
        } catch {
          // The worker might have received the assignment. Reconcile on reconnect before
          // the next queued task can take its slot.
          socket.terminate()
          return "uncertain"
        }
      },
    }
  }

  sendToDevice(deviceId: DeviceId, event: SocketEvent, beforeSend?: () => void): boolean {
    const socket = this.#devices.get(deviceId)
    if (socket?.readyState !== WebSocket.OPEN || !this.isAuthorized(socket)) {
      return false
    }
    const payload = JSON.stringify(event)
    // Persist dispatch without yielding between the live-connection check and the send attempt.
    beforeSend?.()
    try {
      socket.send(payload)
      return true
    } catch {
      return false
    }
  }
}
