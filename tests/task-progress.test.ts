import { testDevice } from "../apps/relay/src/test-fixtures.ts"
import { startRelay, stop } from "../apps/relay/src/test-process.ts"
import { RelayClient, exchangePairing } from "../packages/client/src/index.ts"
import { AnswerTaskInput, TaskProgress } from "../packages/protocol/src/index.ts"
import { Effect, Schema } from "effect"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { execa } from "execa"
import { expect, it, vi } from "vitest"
import { WebSocket } from "ws"

it("reports progress through CLI and MCP only for the authenticated target worker", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-progress-api-"))
  const token = "progress-test-owner-token".padEnd(64, "0")
  const { relay, baseUrl: relayUrl } = await startRelay(directory, token, {
    env: { ...process.env, COHALL_CONFIG: join(directory, "missing.json") },
  })
  const owner = RelayClient.make({ baseUrl: relayUrl, token })
  const mcp = new Client({ name: "progress-test", version: "1.0.0" })
  let socket: WebSocket | undefined
  try {
    const pairing = await Effect.runPromise(
      owner.createPairing({ label: "Progress worker", roles: ["client", "device"] }),
    )
    const paired = await Effect.runPromise(exchangePairing(relayUrl, { token: pairing.token }))
    const clientCredential = paired.credentials.find(
      (credential) => credential.session.role === "client",
    )
    const deviceCredential = paired.credentials.find(
      (credential) => credential.session.role === "device",
    )
    const deviceId = deviceCredential?.session.deviceId
    if (clientCredential === undefined || deviceCredential === undefined || deviceId === undefined)
      throw new Error("Missing worker credentials")
    const device = testDevice({
      id: deviceId,
      name: "progress-worker",
      capabilities: [{ id: "task-clarification", label: "Clarification" }],
    })
    socket = new WebSocket(`${relayUrl.replace("http", "ws")}/ws/device`)
    await once(socket, "open")
    const connected = once(socket, "message")
    socket.send(JSON.stringify({ _tag: "Authenticate", token: deviceCredential.token }))
    await connected
    socket.send(JSON.stringify({ _tag: "DeviceHello", device }))
    await vi.waitFor(
      async () => {
        expect(
          (await Effect.runPromise(owner.devices())).some((item) => item.id === deviceId),
        ).toBe(true)
      },
      { timeout: 5_000 },
    )
    const assigned = once(socket, "message")
    const task = await Effect.runPromise(
      owner.createTask({ prompt: "Build", targetDeviceId: deviceId }),
    )
    await assigned
    socket.send(JSON.stringify({ _tag: "TaskAccepted", taskId: task.id }))
    await vi.waitFor(
      async () => {
        expect((await Effect.runPromise(owner.getTask(task.id))).status).toBe("running")
      },
      { timeout: 5_000 },
    )
    const environment = {
      COHALL_CONFIG: join(directory, "missing.json"),
      COHALL_RELAY_URL: relayUrl,
      COHALL_CLIENT_TOKEN: clientCredential.token,
      COHALL_TASK_ID: task.id,
    }
    const { stdout } = await execa(
      process.execPath,
      ["bin/cohall.js", "progress", "--message", "Running tests"],
      { env: environment },
    )
    const cliNote = Schema.decodeUnknownSync(TaskProgress)(JSON.parse(stdout))
    expect(cliNote.note).toBe("Running tests")
    expect((await Effect.runPromise(owner.traceTask(task.id))).progress).toEqual(cliNote)
    const otherPairing = await Effect.runPromise(
      owner.createPairing({ label: "Other worker", roles: ["client", "device"] }),
    )
    const other = await Effect.runPromise(exchangePairing(relayUrl, { token: otherPairing.token }))
    const otherClient = other.credentials.find((credential) => credential.session.role === "client")
    if (otherClient === undefined) throw new Error("Missing other client")
    const worker = new Client({ name: "device-only", version: "1.0.0" })
    const { runId } = await Effect.runPromise(owner.getTask(task.id))
    if (runId === undefined) throw new Error("Missing current turn")
    const workerEnv = {
      COHALL_RELAY_URL: relayUrl,
      COHALL_CONFIG: environment.COHALL_CONFIG,
      COHALL_DATA_DIR: join(directory, "worker"),
      COHALL_TASK_ID: task.id,
      COHALL_DEVICE_TOKEN: deviceCredential.token,
    }
    await expect(
      execa(process.execPath, ["bin/cohall.js", "request-input", "--question", "Missing turn?"], {
        env: workerEnv,
        extendEnv: false,
      }),
    ).rejects.toMatchObject({ stderr: expect.stringContaining("No client credential") })
    try {
      await worker.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: ["bin/cohall.js", "mcp"],
          env: { ...workerEnv, COHALL_TASK_RUN_ID: runId },
          stderr: "pipe",
        }),
      )
      expect((await worker.listTools()).tools.map((tool) => tool.name).sort()).toEqual([
        "task_progress",
        "task_request_input",
      ])
      const update = await worker.callTool({
        name: "task_progress",
        arguments: { note: "Installing" },
      })
      expect(update.isError).not.toBe(true)
      expect((await Effect.runPromise(owner.getTask(task.id))).progress?.note).toBe("Installing")
      const ask = await worker.callTool({
        name: "task_request_input",
        arguments: { question: "Which package?" },
      })
      expect(ask.isError).not.toBe(true)
      expect((await Effect.runPromise(owner.getTask(task.id))).clarifications).toMatchObject([
        { question: "Which package?" },
      ])
    } finally {
      await worker.close()
    }

    await mcp.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["bin/cohall.js", "mcp"],
        env: {
          ...environment,
          COHALL_CLIENT_TOKEN: otherClient.token,
          COHALL_DEVICE_TOKEN: deviceCredential.token,
        },
        stderr: "pipe",
      }),
    )
    const result = await mcp.callTool({
      name: "task_progress",
      arguments: { note: "Building package" },
    })
    expect(result.isError).not.toBe(true)
    const latest = (await Effect.runPromise(owner.getTask(task.id))).progress
    expect(latest?.note).toBe("Building package")

    const post = (credential: string, note: string) =>
      fetch(`${relayUrl}/api/tasks/${task.id}/progress`, {
        method: "POST",
        headers: { authorization: `Bearer ${credential}`, "content-type": "application/json" },
        body: JSON.stringify({ note }),
      })
    expect((await post(otherClient.token, "Wrong worker")).status).toBe(403)
    const reader = await Effect.runPromise(
      owner.createPairing({ label: "Reader", roles: ["client"] }),
    )
    const [unbound] = (await Effect.runPromise(exchangePairing(relayUrl, { token: reader.token })))
      .credentials
    if (!unbound) throw new Error("Missing client credential")
    expect((await post(unbound.token, "No worker")).status).toBe(403)
    const oversized = await post(clientCredential.token, "😀".repeat(257))
    expect(oversized.status).toBe(400)
    expect(await oversized.json()).toEqual({ error: expect.not.stringMatching(/^SchemaError/) })
    expect((await Effect.runPromise(owner.getTask(task.id))).progress).toEqual(latest)
    // Without an inherited turn ID, MCP looks up just the turn with its client credential.
    const turn = (token: string) =>
      fetch(`${relayUrl}/api/tasks/${task.id}?view=turn`, {
        headers: { authorization: `Bearer ${token}` },
      })
    expect((await turn(deviceCredential.token)).status).toBe(401)
    const current = await turn(otherClient.token)
    expect(await current.json()).toEqual({ id: task.id, runId })
    const question = await mcp.callTool({
      name: "task_request_input",
      arguments: { question: "Which package?" },
    })
    expect(question.isError).not.toBe(true)
    socket.send(JSON.stringify({ _tag: "TaskFinished", taskId: task.id, runId, result: "Waiting" }))
    await vi.waitFor(
      async () => {
        expect(await Effect.runPromise(owner.getTask(task.id))).toMatchObject({
          status: "needs_input",
          clarifications: [{ question: "Which package?" }],
        })
      },
      { timeout: 5_000 },
    )
    expect((await post(deviceCredential.token, "Too late")).status).toBe(409)

    const requestId = (await Effect.runPromise(owner.getTask(task.id))).clarifications?.[0]?.id
    if (!requestId) throw new Error("Missing question")
    const resumed = await Effect.runPromise(
      owner.answerTaskInput(
        task.id,
        Schema.decodeUnknownSync(AnswerTaskInput)({ requestId, answer: "The CLI" }),
      ),
    )
    if (!resumed.runId || resumed.runId === runId) throw new Error("Expected a new turn")
    socket.send(JSON.stringify({ _tag: "TaskAccepted", taskId: task.id, runId: resumed.runId }))
    await vi.waitFor(async () => {
      expect((await Effect.runPromise(owner.getTask(task.id))).status).toBe("running")
    })
    const progress = (turn: string, note: string) =>
      execa(process.execPath, ["bin/cohall.js", "progress", "--message", note], {
        env: { ...workerEnv, COHALL_TASK_RUN_ID: turn },
        extendEnv: false,
      })
    await progress(resumed.runId, "Building the CLI")
    await expect(progress(runId, "Still deciding")).rejects.toMatchObject({
      stderr: expect.stringContaining("current"),
    })
    expect((await Effect.runPromise(owner.traceTask(task.id))).progress?.note).toBe(
      "Building the CLI",
    )
  } finally {
    await mcp.close()
    socket?.terminate()
    await stop(relay)
    await rm(directory, { recursive: true, force: true })
  }
})
