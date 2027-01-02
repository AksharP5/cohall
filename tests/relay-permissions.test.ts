import { testDevice } from "../apps/relay/src/test-fixtures.ts"
import { startRelayServer } from "../apps/relay/src/main.ts"
import { RelayClient, exchangePairing } from "../packages/client/src/index.ts"
import {
  type CreatePairingInput,
  type CreateTaskInput,
  makeDeviceId,
  makeOperationId,
  SocketEvent,
} from "../packages/protocol/src/index.ts"
import { Effect, Schema } from "effect"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, onTestFinished, vi } from "vitest"
import { WebSocket } from "ws"

const run = Effect.runPromise
const fixture = async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-restrictions-"))
  const token = "permissions-owner".padEnd(64, "0")
  const open = (port: number) =>
    startRelayServer(
      {
        host: "127.0.0.1",
        port,
        token,
        dataDirectory: directory,
        databasePath: join(directory, "cohall.db"),
        allowRemote: false,
        historyTaskLimit: 1_000,
      },
      { quiet: true },
    )
  let relay = await open(0)
  const { port, baseUrl } = relay
  const owner = RelayClient.make({ baseUrl, token })
  const sockets: WebSocket[] = []
  onTestFinished(async () => {
    for (const socket of sockets) socket.terminate()
    await relay.shutdown()
    await rm(directory, { recursive: true, force: true })
  })
  const pair = async (input: CreatePairingInput) => {
    const invitation = await run(owner.createPairing(input))
    const result = await run(exchangePairing(baseUrl, { token: invitation.token }))
    return result.credentials.map((credential) => ({
      ...credential,
      relay: RelayClient.make({ baseUrl, token: credential.token }),
    }))
  }
  const worker = async (name: string, scope?: CreatePairingInput["scope"]) => {
    const [device, client] = await pair({
      label: name,
      ...(scope === undefined
        ? { roles: ["device"] as const }
        : { roles: ["device", "client"] as const, scope }),
    })
    if (device?.session.deviceId === undefined) throw new Error("Missing device")
    const id = device.session.deviceId
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/device`)
    sockets.push(socket)
    await once(socket, "open")
    const connected = once(socket, "message")
    socket.send(JSON.stringify({ _tag: "Authenticate", token: device.token }))
    await connected
    socket.send(
      JSON.stringify({
        _tag: "DeviceHello",
        device: testDevice({
          id,
          name,
          capabilities: [{ id: "task-attachments", label: "Files" }],
        }),
      }),
    )
    await vi.waitFor(async () =>
      expect(
        (await run(owner.deviceVersions())).some((d) => d.id === id && d.status === "online"),
      ).toBe(true),
    )
    return { id, device, client, socket }
  }
  const http = (credential: string, path: string, body?: unknown) =>
    fetch(`${baseUrl}/api/${path}`, {
      headers: { authorization: `Bearer ${credential}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
    })
  return {
    worker,
    owner,
    pair,
    http,
    token,
    restart: async () => {
      await relay.shutdown()
      relay = await open(port)
    },
  }
}

it("explains an empty routing scope without claiming the relay is empty", async () => {
  const { worker, pair } = await fixture()
  await worker("hidden")
  const [limited] = await pair({
    label: "limited",
    roles: ["client"],
    scope: { tasks: "own", targets: [makeDeviceId()] },
  })
  if (!limited) throw new Error("Missing client")
  await expect(run(limited.relay.createTask({ prompt: "Check" }))).rejects.toMatchObject({
    status: 409,
    message: expect.stringContaining("Run cohall device"),
  })
})

it("keeps a client's task history, files, mutations and routing scoped across a restart", async () => {
  const { worker, owner, pair, http, token, restart } = await fixture()
  const allowed = await worker("allowed")
  const hidden = await worker("private-worker")
  const scope = { tasks: "own", targets: [allowed.id] } as const
  const [limited] = await pair({ label: "limited", roles: ["client"], scope })
  const [full] = await pair({ label: "full", roles: ["client"] })
  if (!limited || !full) throw new Error("Missing clients")
  const client = limited.relay
  expect(limited.session.scope).toEqual(scope)
  expect((await run(client.deviceTargets("private-worker"))).map(({ id }) => id)).toEqual([
    allowed.id,
  ])
  expect(await run(allowed.device.relay.verifyDeviceCredential())).toMatchObject({
    device: { id: allowed.id, status: "online" },
  })
  await expect(run(allowed.device.relay.devices())).rejects.toMatchObject({ status: 401 })
  await expect(run(allowed.device.relay.createTask({ prompt: "no client" }))).rejects.toMatchObject(
    { status: 401 },
  )
  for (const route of [
    "devices",
    "devices/overview",
    "devices/overview?view=page",
    ...["full", "versions", "bots", "targets", "health"].map((view) => "devices/page?view=" + view),
  ]) {
    const response = await http(limited.token, route)
    expect(response.status).toBe(200)
    const body = await response.text()
    expect(body).toContain(allowed.id)
    expect(body).not.toContain(hidden.id)
  }
  for (const route of ["auth/sessions", "operations"])
    expect((await http(limited.token, route)).status).toBe(403)
  await expect(run(full.relay.getOperation(makeOperationId()))).rejects.toMatchObject({
    status: 403,
  })
  for (const invalid of [
    { roles: ["device"], scope },
    { roles: ["client"], scope: { tasks: "own", targets: [] } },
    { roles: ["client"], scope: { tasks: "own", target: [allowed.id] } },
  ]) {
    expect(
      (await http(token, "auth/pairings/restricted", { label: "bad", ...invalid })).status,
    ).toBe(400)
  }
  expect(
    (await http(token, "auth/pairings", { label: "bad", roles: ["client"], scope })).status,
  ).toBe(400)
  const foreign = await run(
    owner.createTask({
      prompt: "private prompt",
      targetDeviceId: allowed.id,
      attachments: [{ name: "secret.txt", data: "YWJj" }],
    }),
  )
  expect((await run(full.relay.getTask(foreign.id))).prompt).toBe("private prompt")
  for (const path of [
    "",
    "?wait=1",
    "?view=turn",
    "?view=status",
    "/trace",
    "/trace?wait=1",
    "/attachments",
    "/attachments/secret.txt",
  ]) {
    expect((await http(limited.token, "tasks/" + foreign.id + path)).status).toBe(404)
  }
  for (const action of ["progress", "cancel", "input", "answer"]) {
    expect((await http(limited.token, `tasks/${foreign.id}/${action}`, {})).status).toBe(404)
  }
  await expect(run(client.acknowledgeCompletion(foreign.id))).rejects.toMatchObject({ status: 404 })
  await expect(run(client.markCompletionSeen(foreign.id))).rejects.toMatchObject({ status: 404 })
  await expect(run(client.threadContext(foreign.threadId))).rejects.toMatchObject({ status: 404 })
  await expect(
    run(client.createTask({ prompt: "other", parentTaskId: foreign.id })),
  ).rejects.toMatchObject({ status: 404 })
  await expect(
    run(client.createTask({ prompt: "other", threadId: foreign.threadId })),
  ).rejects.toMatchObject({ status: 404 })
  await expect(
    run(client.createTask({ prompt: "other", targetDeviceId: hidden.id })),
  ).rejects.toMatchObject({ status: 403 })
  // The hidden worker is idle, and the only permitted worker is occupied.
  const own = await run(client.createTask({ prompt: "restricted prompt" }))
  expect(own.targetDeviceId).toBe(allowed.id)
  await run(
    full.relay.createTask({
      prompt: "another private prompt",
      threadId: own.threadId,
      targetDeviceId: hidden.id,
    }),
  )
  for (const view of [
    await run(client.threadContext(own.threadId)),
    await run(client.threadHistory(own.threadId)),
    await run(client.threadHistory(own.threadId, "preview")),
  ]) {
    expect(view.tasks.map((task) => task.id)).toEqual([own.id])
    expect(view.messages.map((message) => message.content)).toEqual(["restricted prompt"])
    expect(JSON.stringify(view)).not.toContain(hidden.id)
  }
  await restart()
  expect((await run(allowed.device.relay.verifyDeviceCredential())).device?.status).toBe("offline")
  expect((await run(owner.authSessions())).find((s) => s.id === limited.session.id)?.scope).toEqual(
    scope,
  )
  const summary = await run(client.usage())
  expect(summary).toMatchObject({
    retainedTasks: 1,
    devices: [{ deviceId: allowed.id, tasks: 1 }],
  })
  expect(await (await http(limited.token, "usage")).json()).toEqual(summary)
  await expect(run(client.getTask(foreign.id))).rejects.toMatchObject({ status: 404 })
  expect((await run(client.cancelTask(own.id))).status).toBe("cancelled")
  expect((await run(client.inbox())).items.map((task) => task.id)).toEqual([own.id])
  await run(owner.revokeAuthSession(limited.session.id))
  await expect(run(client.getTask(own.id))).rejects.toMatchObject({ status: 401 })
})

it("keeps provider continuations separate and lets a paired worker delegate an active child", async () => {
  const { worker, owner } = await fixture()
  const a = await worker("A")
  const b = await worker("B", { tasks: "own", targets: [a.id] })
  if (!b.client) throw new Error("Missing restricted client")
  const client = b.client.relay
  const turn = async (sender: typeof client, input: CreateTaskInput, session: string) => {
    const assigned = once(a.socket, "message")
    const task = await run(sender.createTask({ ...input, targetDeviceId: a.id }))
    const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(String((await assigned)[0])))
    if (event._tag !== "TaskAssigned") throw new Error("Expected assignment")
    const request = { taskId: task.id, runId: task.runId }
    a.socket.send(JSON.stringify({ _tag: "TaskAccepted", ...request }))
    a.socket.send(
      JSON.stringify({
        _tag: "TaskFinished",
        ...request,
        result: "done",
        providerSessionId: session,
      }),
    )
    await vi.waitFor(async () =>
      expect((await run(sender.getTask(task.id))).status).toBe("completed"),
    )
    return event.task
  }
  const root = await turn(client, { prompt: "restricted" }, "own-session")
  const original = (await run(client.threadContext(root.threadId, "target"))).thread
  const shared = await turn(owner, { threadId: root.threadId, prompt: "private" }, "other-session")
  expect(shared.providerSessionId).toBeUndefined()
  expect((await run(client.threadHistory(root.threadId))).thread).toEqual(original)
  const next = await turn(client, { threadId: root.threadId, prompt: "followup" }, "own-session")
  expect(next.providerSessionId).toBe("own-session")
  expect((await run(client.threadContext(root.threadId, "target"))).thread).toEqual({
    ...original,
    title: "restricted",
    updatedAt: (await run(client.getTask(next.id))).updatedAt,
  })
  const parent = await run(owner.createTask({ targetDeviceId: b.id, prompt: "parent only" }))
  b.socket.send(JSON.stringify({ _tag: "TaskAccepted", taskId: parent.id, runId: parent.runId }))
  await vi.waitFor(async () => expect((await run(owner.getTask(parent.id))).status).toBe("running"))
  const title = "child\0" + "𐐀".repeat(66)
  const child = await turn(
    client,
    { parentTaskId: parent.id, prompt: title + "more" },
    "child-session",
  )
  expect(child.threadId).toBe(parent.threadId)
  const context = await run(client.threadContext(parent.threadId))
  expect(context.thread.title).toBe(title)
  expect(JSON.stringify(context)).not.toContain("parent only")
  await expect(
    run(client.createTask({ prompt: "root", threadId: parent.threadId })),
  ).rejects.toMatchObject({ status: 404 })
})

it("lets a restricted worker's running agent delegate before the worker reconnects", async () => {
  const { worker, owner, restart } = await fixture()
  const a = await worker("A")
  const b = await worker("B", { tasks: "own" })
  if (!b.client) throw new Error("Missing restricted client")
  const client = b.client.relay
  const parent = await run(owner.createTask({ targetDeviceId: b.id, prompt: "parent" }))
  b.socket.send(JSON.stringify({ _tag: "TaskAccepted", taskId: parent.id, runId: parent.runId }))
  await vi.waitFor(async () => expect((await run(owner.getTask(parent.id))).status).toBe("running"))
  const waiting = await run(owner.createTask({ targetDeviceId: b.id, prompt: "not started" }))

  await restart()
  expect((await run(owner.getTask(parent.id))).status).toBe("queued")
  const child = await run(
    client.createTask({ prompt: "child", parentTaskId: parent.id, targetDeviceId: a.id }),
  )
  expect(child.threadId).toBe(parent.threadId)
  await expect(
    run(client.createTask({ prompt: "child", parentTaskId: waiting.id, targetDeviceId: a.id })),
  ).rejects.toMatchObject({ status: 404 })
})
