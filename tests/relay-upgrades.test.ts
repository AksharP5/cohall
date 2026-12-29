import { testDevice } from "../apps/relay/src/test-fixtures.ts"
import { startRelay, stop } from "../apps/relay/src/test-process.ts"
import { RelayClient } from "../packages/client/src/index.ts"
import { version } from "../packages/protocol/src/index.ts"
import { Effect } from "effect"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { WebSocket } from "ws"

it("explains which legacy devices block an all-device upgrade and resumes work after abandonment", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-upgrades-"))
  const token = "legacy-upgrade-owned-test-token".padEnd(64, "0")
  const { relay, baseUrl } = await startRelay(directory, token)
  let worker: WebSocket | undefined
  try {
    const client = RelayClient.make({ baseUrl, token })
    worker = new WebSocket(`${baseUrl.replace("http", "ws")}/ws/device`)
    await once(worker, "open")
    const connected = once(worker, "message")
    worker.send(JSON.stringify({ _tag: "Authenticate", token }))
    await connected
    const device = testDevice({
      name: "legacy-worker",
      version: "0.4.10",
    })
    worker.send(JSON.stringify({ _tag: "DeviceHello", device }))
    await vi.waitFor(async () => {
      expect((await Effect.runPromise(client.devices()))[0]?.status).toBe("online")
    })

    const error = await Effect.runPromise(
      Effect.flip(client.createUpgradeOperations({ target: "latest", restart: true })),
    )

    expect(error).toMatchObject({
      status: 409,
      message: expect.stringContaining("Upgrade locally first: legacy-worker (0.4.10)"),
    })

    const closed = once(worker, "close")
    worker.close()
    await closed
    await vi.waitFor(async () =>
      expect((await Effect.runPromise(client.devices()))[0]?.status).toBe("offline"),
    )

    worker = new WebSocket(`${baseUrl.replace("http", "ws")}/ws/device`)
    await once(worker, "open")
    const reauthenticated = once(worker, "message")
    worker.send(JSON.stringify({ _tag: "Authenticate", token }))
    await reauthenticated
    const events: Array<unknown> = []
    worker.on("message", (message) => events.push(JSON.parse(message.toString())))
    worker.send(JSON.stringify({ _tag: "DeviceHello", device: { ...device, version } }))
    await vi.waitFor(async () =>
      expect((await Effect.runPromise(client.devices()))[0]).toMatchObject({
        status: "online",
        version,
      }),
    )

    await expect(Effect.runPromise(client.previewDeviceUpgrade())).resolves.toMatchObject([
      { id: device.id, version },
    ])
    const [operation] = await Effect.runPromise(
      client.createUpgradeOperations({ target: "latest", restart: true }),
    )
    if (operation === undefined) throw new Error("Expected an upgrade operation")
    expect(operation.status).toBe("assigned")
    for (const target of [undefined, device.id]) {
      await expect(Effect.runPromise(client.previewDeviceUpgrade(target))).rejects.toMatchObject({
        status: 409,
        message: expect.stringContaining(
          "legacy-worker already has an upgrade operation in progress",
        ),
      })
    }
    expect(await Effect.runPromise(client.getOperation(operation.id))).toEqual(operation)
    const task = await Effect.runPromise(
      client.createTask({ targetDeviceId: device.id, prompt: "Run after the upgrade" }),
    )
    expect(task.status).toBe("queued")

    expect(await Effect.runPromise(client.abandonOperation(operation.id))).toMatchObject({
      status: "failed",
    })
    expect(await Effect.runPromise(client.getOperation(operation.id))).toMatchObject({
      status: "failed",
    })
    await vi.waitFor(() =>
      expect(events).toContainEqual(
        expect.objectContaining({
          _tag: "TaskAssigned",
          task: expect.objectContaining({ id: task.id }),
        }),
      ),
    )
  } finally {
    worker?.terminate()
    await stop(relay)
    await rm(directory, { recursive: true, force: true })
  }
})
