import { type Device, SocketEvent } from "@cohall/protocol"
import { Schema } from "effect"
import { once } from "node:events"
import { WebSocket } from "ws"

export const connectTestWorker = async (
  url: string,
  token: string,
  device: Device,
  replay?: SocketEvent,
) => {
  const socket = new WebSocket(url.replace("http", "ws") + "/ws/device")
  const events: SocketEvent[] = []
  const send = (event: SocketEvent) => socket.send(JSON.stringify(event))
  socket.on("message", (message) => {
    const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(message.toString()))
    if (event._tag === "Connected") {
      send({ _tag: "DeviceHello", device })
      if (replay !== undefined) send(replay)
      return
    }
    events.push(event)
  })
  await once(socket, "open")
  send({ _tag: "Authenticate", token })
  const waitForEvent = async (matches: (event: SocketEvent) => boolean) => {
    const signal = AbortSignal.timeout(5_000)
    while (true) {
      const event = events.find(matches)
      if (event !== undefined) return event
      await once(socket, "message", { signal })
    }
  }
  return { socket, events, send, waitForEvent }
}
