import { testDevice } from "../apps/relay/src/test-fixtures.ts"
import { startRelay, stop } from "../apps/relay/src/test-process.ts"
import { RelayClient, exchangePairing } from "../packages/client/src/index.ts"
import { BotId, TaskProgressInput } from "../packages/protocol/src/index.ts"
import { Effect } from "effect"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, onTestFinished, vi } from "vitest"
import { WebSocket } from "ws"

it("holds a task request until the worker finishes, the session is revoked, or the relay stops", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-held-wait-"))
  const token = "held-wait-owner-token".padEnd(64, "0")
  const { relay, baseUrl } = await startRelay(directory, token)
  onTestFinished(async () => {
    await stop(relay)
    await rm(directory, { recursive: true, force: true })
  })
  const owner = RelayClient.make({ baseUrl, token })
  const commands = RelayClient.makeForCommands({ baseUrl, token })
  const device = testDevice({
    name: "held-worker",
    providers: ["codex", "grok-bot"],
    bots: [{ id: BotId.make("research"), name: "Research" }],
  })
  const socket = new WebSocket(`${baseUrl.replace("http", "ws")}/ws/device`)
  onTestFinished(() => socket.terminate())
  await once(socket, "open")
  const connected = once(socket, "message")
  socket.send(JSON.stringify({ _tag: "Authenticate", token }))
  await connected
  socket.send(JSON.stringify({ _tag: "DeviceHello", device }))
  await vi.waitFor(async () =>
    expect((await Effect.runPromise(owner.devices()))[0]?.status).toBe("online"),
  )

  const invite = await Effect.runPromise(
    owner.createPairing({ label: "Laptop", roles: ["client"] }),
  )
  const [credential] = (await Effect.runPromise(exchangePairing(baseUrl, { token: invite.token })))
    .credentials
  if (credential === undefined) throw new Error("Expected a client credential")
  const client = RelayClient.make({ baseUrl, token: credential.token })

  const task = await Effect.runPromise(
    owner.createTask({ prompt: "Finish while a client waits", targetDeviceId: device.id }),
  )
  const observer = Effect.runPromise(client.getTaskStatus(task.id, 20))
  const full = Effect.runPromise(client.getTask(task.id, 20))
  const secondWait = Effect.runPromise(commands.getTaskStatus(task.id, 20))
  let answered = false
  const waiting = Effect.runPromise(owner.getTaskStatus(task.id, 20)).finally(
    () => (answered = true),
  )
  const run = { taskId: task.id, ...(task.runId === undefined ? {} : { runId: task.runId }) }
  socket.send(JSON.stringify({ _tag: "TaskAccepted", ...run }))
  await vi.waitFor(async () =>
    expect((await Effect.runPromise(owner.getTask(task.id))).status).toBe("running"),
  )
  const trace = await Effect.runPromise(owner.traceTask(task.id, { waitSeconds: 20 }))
  if (!trace.revision) throw new Error("Missing trace revision")
  expect(trace.targetDevice.bots).toEqual(device.bots)
  const commandTrace = await Effect.runPromise(commands.traceTask(task.id, { waitSeconds: 20 }))
  expect(commandTrace.targetDevice).not.toHaveProperty("bots")
  expect(commandTrace.revision).toBe(trace.revision)
  expect(await Effect.runPromise(owner.traceTask(task.id))).not.toHaveProperty("revision")
  const update = Effect.runPromise(commands.waitForTraceChange(task.id, trace.revision, 20))
  const fullUpdate = Effect.runPromise(client.waitForTraceChange(task.id, trace.revision, 20))
  const [idle, snapshot] = await Promise.all([
    Effect.runPromise(owner.waitForTraceChange(task.id, trace.revision, 1)),
    Effect.runPromise(owner.traceTask(task.id, { waitSeconds: 1, after: trace.revision })),
  ])
  expect(idle).toBeNull()
  expect(snapshot).toEqual(trace)
  const note = TaskProgressInput.fields.note.make("Building")
  const progress = await Effect.runPromise(owner.reportTaskProgress(task.id, { note }))
  const [received, withBots] = await Promise.all([update, fullUpdate])
  if (received === null) throw new Error("Missed trace update")
  expect(received.progress).toEqual(progress)
  expect(received.targetDevice).toEqual(commandTrace.targetDevice)
  expect(withBots).toEqual({ ...received, targetDevice: trace.targetDevice })
  expect(received.revision).not.toBe(trace.revision)
  await expect(Effect.runPromise(owner.getTaskStatus(task.id))).resolves.toMatchObject({
    status: "running",
    progress,
  })
  expect(answered).toBe(false)
  const result = "Done".repeat(20_000)
  socket.send(JSON.stringify({ _tag: "TaskFinished", ...run, result }))
  const [ownStatus, otherStatus, details, repeated] = await Promise.all([
    waiting,
    observer,
    full,
    secondWait,
  ])
  expect(ownStatus).toMatchObject({ status: "completed", result, inboxPending: true })
  expect(repeated).toEqual(ownStatus)
  expect(otherStatus).toEqual({ ...ownStatus, inboxPending: false })
  expect(details).toMatchObject({ status: "completed", prompt: task.prompt, result })
  await Effect.runPromise(owner.markCompletionSeen(task.id))
  expect((await Effect.runPromise(owner.getTaskStatus(task.id, 20))).inboxPending).toBe(false)
  await expect(Effect.runPromise(owner.getTask(task.id, 60))).rejects.toMatchObject({ status: 400 })

  const open = await Effect.runPromise(
    owner.createTask({ prompt: "Never finishes", targetDeviceId: device.id }),
  )
  const { revision } = await Effect.runPromise(client.traceTask(open.id, { waitSeconds: 2 }))
  if (!revision) throw new Error("Missing trace revision")
  const rejected = Promise.all([
    expect(Effect.runPromise(client.getTask(open.id, 20))).rejects.toMatchObject({ status: 401 }),
    expect(Effect.runPromise(client.getTaskStatus(open.id, 20))).rejects.toMatchObject({
      status: 401,
    }),
    expect(
      Effect.runPromise(client.traceTask(open.id, { waitSeconds: 20, after: revision })),
    ).rejects.toMatchObject({ status: 401 }),
    expect(
      Effect.runPromise(client.waitForTraceChange(open.id, revision, 20)),
    ).rejects.toMatchObject({
      status: 401,
    }),
  ])
  const held = Effect.runPromise(owner.getTask(open.id, 20))
  await Effect.runPromise(owner.devices())
  await Effect.runPromise(owner.revokeAuthSession(credential.session.id))
  await Effect.runPromise(Effect.promise(() => rejected).pipe(Effect.timeout("5 seconds")))

  const exited = once(relay, "exit", { signal: AbortSignal.timeout(2_000) })
  relay.kill("SIGTERM")
  await expect(held).resolves.toMatchObject({ status: "assigned" })
  await exited
})
