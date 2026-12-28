import { RelayClient, RelayRequestError } from "@cohall/client"
import { SocketEvent } from "@cohall/protocol"
import { Effect, Schema } from "effect"
import { WebSocket } from "ws"
import {
  StoredConfiguration,
  devicePairingMismatch,
  isLoopback,
  normalizeRelayUrl,
  configurationForUpdate,
} from "./config.ts"
import { restartDeviceService, type DeviceServiceRestart } from "./service.ts"

const websocketUrl = (relayUrl: string): string => {
  const url = new URL(relayUrl)
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  url.pathname = "/ws/device"
  return url.toString()
}

const verifyClientCredential = (relayUrl: string, token: string): Promise<void> =>
  Effect.runPromise(RelayClient.make({ baseUrl: relayUrl, token }).verifyClientCredential())

const verifyLegacyDeviceCredential = (relayUrl: string, token: string): Promise<void> =>
  new Promise((resolvePromise, reject) => {
    const socket = new WebSocket(websocketUrl(relayUrl), {
      handshakeTimeout: 10_000,
      maxPayload: 1024 * 1024,
      perMessageDeflate: false,
    })
    let settled = false
    const finish = (error?: Error): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timeout)
      socket.terminate()
      if (error === undefined) {
        resolvePromise()
        return
      }
      reject(error)
    }
    const timeout = setTimeout(
      () => finish(new Error("Timed out while verifying the device credential")),
      10_000,
    )
    socket.once("open", () => {
      socket.send(JSON.stringify(SocketEvent.make({ _tag: "Authenticate", token })))
    })
    socket.on("message", (data) => {
      try {
        const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(data.toString()) as unknown)
        if (event._tag === "Connected") {
          finish()
        } else if (event._tag === "Error") {
          finish(new Error(event.message))
        }
      } catch {
        finish(new Error("New relay returned an invalid device response"))
      }
    })
    socket.once("error", (cause) => finish(cause))
    socket.once("close", () => finish(new Error("New relay rejected the stored device credential")))
  })

const verifyDeviceCredential = (relayUrl: string, token: string) =>
  Effect.runPromise(
    RelayClient.make({ baseUrl: relayUrl, token })
      .verifyDeviceCredential()
      .pipe(Effect.map(({ deviceId }) => deviceId)),
  ).catch((cause: unknown) => {
    // Older relays can reject device HTTP authentication before checking for a missing route.
    if (cause instanceof RelayRequestError && (cause.status === 401 || cause.status === 404)) {
      return verifyLegacyDeviceCredential(relayUrl, token)
    }
    throw cause
  })

export interface RelaySwitchResult {
  readonly updated: boolean
  readonly relay_url: string
  readonly verified_roles: ReadonlyArray<"client" | "device">
  readonly service: DeviceServiceRestart
  readonly warning?: string
}

export const switchRelay = async (options: {
  readonly relayUrl: string
  readonly restart: boolean
  readonly allowHttp?: boolean
  readonly verifyClient?: (relayUrl: string, token: string) => Promise<void>
  readonly verifyDevice?: typeof verifyDeviceCredential
  readonly restartService?: () => Promise<DeviceServiceRestart>
}): Promise<RelaySwitchResult> => {
  if (process.env.COHALL_RELAY_URL !== undefined) {
    throw new Error("Unset COHALL_RELAY_URL before changing the stored relay URL")
  }
  const profile = await configurationForUpdate()
  const configuration = profile.current
  if (configuration === undefined) {
    throw new Error("This user has no stored Cohall configuration")
  }
  const relayUrl = normalizeRelayUrl(options.relayUrl)
  const parsedRelayUrl = new URL(relayUrl)
  if (
    parsedRelayUrl.protocol === "http:" &&
    !isLoopback(parsedRelayUrl) &&
    options.allowHttp !== true
  ) {
    throw new Error(
      "Refusing to send stored credentials over remote HTTP. Use HTTPS, or --allow-http only on an independently encrypted private network.",
    )
  }
  const clientTokens = [configuration.clientToken, process.env.COHALL_CLIENT_TOKEN].filter(
    (token): token is string => token !== undefined,
  )
  const activeToken = process.env.COHALL_DEVICE_TOKEN ?? configuration.deviceToken
  const activeId = process.env.COHALL_DEVICE_ID ?? configuration.deviceId
  const deviceTokens = [configuration.deviceToken, activeToken].filter(
    (token): token is string => token !== undefined,
  )
  if (clientTokens.length === 0 && deviceTokens.length === 0) {
    throw new Error("This configuration has no client or device credentials to verify")
  }
  const roles: Array<"client" | "device"> = []
  if (clientTokens.length > 0) {
    for (const token of new Set(clientTokens)) {
      await (options.verifyClient ?? verifyClientCredential)(relayUrl, token)
    }
    roles.push("client")
  }
  if (deviceTokens.length > 0) {
    for (const token of new Set(deviceTokens)) {
      const boundId = await (options.verifyDevice ?? verifyDeviceCredential)(relayUrl, token)
      if (boundId === undefined) continue
      if (
        (token === configuration.deviceToken && boundId !== configuration.deviceId) ||
        (token === activeToken && boundId !== activeId)
      )
        throw new Error(devicePairingMismatch)
    }
    roles.push("device")
  }
  const updated = configuration.relayUrl !== relayUrl
  if (updated) {
    await profile.update(async () => ({
      configuration: Schema.decodeUnknownSync(StoredConfiguration)({ ...configuration, relayUrl }),
    }))
  } else {
    await profile.check()
  }
  let service: DeviceServiceRestart = { running: false, restarted: false }
  let warning: string | undefined
  if (options.restart && deviceTokens.length > 0) {
    service = await (options.restartService ?? restartDeviceService)().catch((cause: unknown) => {
      warning = `Relay URL is saved, but the device service could not restart: ${cause instanceof Error ? cause.message : String(cause)}. Retry cohall relay use ${relayUrl} to restart an active worker.`
      return { running: true, restarted: false }
    })
  }
  return {
    updated,
    relay_url: relayUrl,
    verified_roles: roles,
    service,
    ...(warning === undefined ? {} : { warning }),
  }
}
