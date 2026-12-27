import { testDevice } from "../apps/relay/src/test-fixtures.ts"
import { RelayClient, exchangePairing } from "../packages/client/src/index.ts"
import { availablePort, startRelay, stop } from "./relay-fixture.ts"
import { Effect } from "effect"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { WebSocket } from "ws"

it.concurrent.for(["paired", "owner"] as const)(
  "a worker using a %s credential can replace a lost connection but never a live one",
  async (kind, { onTestFinished }) => {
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
    const worker = async () => {
      if (kind === "owner") return { token: owner, device: testDevice() }
      const pairing = await Effect.runPromise(
        client.createPairing({ label: "Worker", roles: ["device"] }),
      )
      const [credential] = (
        await Effect.runPromise(exchangePairing(baseUrl, { token: pairing.token }))
      ).credentials
      if (credential?.session.deviceId === undefined)
        throw new Error("Expected a device credential")
      return { token: credential.token, device: testDevice({ id: credential.session.deviceId }) }
    }
    const connect = async (
      { token, device }: Awaited<ReturnType<typeof worker>>,
      autoPong = true,
    ) => {
      const socket = new WebSocket(`${baseUrl.replace("http", "ws")}/ws/device`, { autoPong })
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

    const healthy = await worker()
    const silent = await worker()
    const live = await connect(healthy)
    const lost = await connect(silent, false)
    expect(live.refused).toBe(false)
    expect(lost.refused).toBe(false)

    // Start the live probe first so it has passed its deadline when the silent peer is evicted.
    const closed = once(lost.socket, "close", { signal: AbortSignal.timeout(12_000) })
    expect((await connect(healthy)).refused).toBe(true)
    expect((await connect(silent)).refused).toBe(true)
    await closed

    expect((await connect(silent)).refused).toBe(false)
    expect((await connect(healthy)).refused).toBe(true)
    expect(live.socket.readyState).toBe(WebSocket.OPEN)
    expect(await Effect.runPromise(client.devices())).toMatchObject([
      { status: "online" },
      { status: "online" },
    ])
  },
)
