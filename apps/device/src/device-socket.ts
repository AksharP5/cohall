import { maxSocketPayloadBytes } from "@cohall/protocol"
import { globalAgent } from "node:https"
import { WebSocket, type ClientOptions } from "ws"

/** Opens the connection a worker holds to its relay. */
export const openDeviceSocket = (
  relayUrl: string,
  options: Pick<ClientOptions, "allowSynchronousEvents" | "handshakeTimeout">,
): WebSocket => {
  const url = new URL(relayUrl)
  const secure = url.protocol === "https:"
  url.protocol = secure ? "wss:" : "ws:"
  url.pathname = "/ws/device"
  return new WebSocket(url, {
    ...options,
    maxPayload: maxSocketPayloadBytes,
    perMessageDeflate: false,
    // Without an agent, ws connects directly. Only Node's own agents know the proxy settings.
    ...(secure && process.env.NODE_USE_ENV_PROXY === "1" ? { agent: globalAgent } : {}),
  })
}
