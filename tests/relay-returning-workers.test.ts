import { testDevice } from "../apps/relay/src/test-fixtures.ts"
import { RelayClient, exchangePairing } from "../packages/client/src/index.ts"
import { Device } from "../packages/protocol/src/index.ts"
import { availablePort, startRelay, stop } from "./relay-fixture.ts"
import { Effect } from "effect"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { describe, expect, it, onTestFinished, vi } from "vitest"
import { WebSocket } from "ws"

describe.each(["paired", "owner"] as const)("a worker using a %s credential", (kind) => {
  it("gets back in when its lost connection still looks open, but never evicts a live one", async () => {
    const directory = await mkdtemp(join(tmpdir(), "cohall-returning-workers-"))
    const port = await availablePort()
    const owner = "returning-workers-owner-token".padEnd(64, "0")
    const baseUrl = `http://127.0.0.1:${port}`
    const relay = startRelay(directory, port, owner)
    const sockets: Array<WebSocket> = []
    onTestFinished(async () => {
      for (const socket of sockets) socket.terminate()
      await stop(relay)
      await rm(directory, { recursive: true, force: true })
    })
    await vi.waitFor(async () => expect((await fetch(`${baseUrl}/api/health`)).ok).toBe(true), {
      timeout: 10_000,
    })
    const client = RelayClient.make({ baseUrl, token: owner })
    let token = owner
    let device = testDevice()
    if (kind === "paired") {
      const pairing = await Effect.runPromise(
        client.createPairing({ label: "Worker", roles: ["device"] }),
      )
      const [credential] = (
        await Effect.runPromise(exchangePairing(baseUrl, { token: pairing.token }))
      ).credentials
      if (credential?.session.deviceId === undefined)
        throw new Error("Expected a device credential")
      token = credential.token
      device = Device.make({ ...device, id: credential.session.deviceId })
    }
    const connect = async () => {
      const socket = new WebSocket(`${baseUrl.replace("http", "ws")}/ws/device`)
      sockets.push(socket)
      const refused = new Promise<boolean>((resolve) => {
        socket.once("close", () => resolve(true))
        socket.on("message", (message) => {
          const event = JSON.parse(message.toString())
          if (event._tag === "Connected") {
            socket.send(JSON.stringify({ _tag: "DeviceHello", device }))
            // Only a registered worker gets an answer about an operation it does not own.
            socket.send(JSON.stringify({ _tag: "OperationAccepted", operationId: randomUUID() }))
          }
          if (event._tag === "Error") resolve(false)
        })
      })
      await once(socket, "open")
      socket.send(JSON.stringify({ _tag: "Authenticate", token }))
      return { socket, refused: await refused }
    }

    const lost = await connect()
    expect(lost.refused).toBe(false)
    // A paused socket answers nothing, like a laptop that lost its network.
    lost.socket.pause()
    const returned = await vi.waitFor(
      async () => {
        const attempt = await connect()
        expect(attempt.refused).toBe(false)
        return attempt.socket
      },
      { timeout: 12_000, interval: 500 },
    )

    expect((await connect()).refused).toBe(true)
    await sleep(6_000)
    expect((await connect()).refused).toBe(true)
    expect(returned.readyState).toBe(WebSocket.OPEN)
    expect(await Effect.runPromise(client.devices())).toMatchObject([{ status: "online" }])
  }, 30_000)
})
