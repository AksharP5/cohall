import { makeDeadlineDue } from "../apps/relay/src/test-fixtures.ts"
import { startRelay, stop } from "../apps/relay/src/test-process.ts"
import { RelayClient, exchangePairing } from "../packages/client/src/index.ts"
import {
  AttachmentName,
  Device,
  BotId,
  CreateTaskInput,
  DeviceId,
  Task,
  TaskId,
  TaskRunId,
  TaskTrace,
  ThreadId,
  Timestamp,
  taskDeadlineError,
  type AuthSession,
  type PairingResult,
} from "../packages/protocol/src/index.ts"
import { TaskResult } from "../apps/device/src/delegation.ts"
import { StoredConfiguration } from "../apps/device/src/config.ts"
import { Effect, Schedule, Schema } from "effect"
import { Client as McpClient } from "@modelcontextprotocol/sdk/client/index.js"
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import { execFile, spawn, type ChildProcess } from "node:child_process"
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { createServer as createHttpServer } from "node:http"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { promisify } from "node:util"
import { describe, expect, it, type TestContext } from "vitest"

const baseEnvironment = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith("COHALL_")),
)
const executeFile = promisify(execFile)
const root = process.cwd()

const runCohall = async (
  args: ReadonlyArray<string>,
  env: NodeJS.ProcessEnv = baseEnvironment,
): Promise<string> => {
  const result = await executeFile("node", ["bin/cohall.js", ...args], {
    cwd: root,
    env,
    maxBuffer: 1024 * 1024,
  })
  return result.stdout
}

const setup = async ({ onTestFinished }: TestContext) => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-delegation-"))
  const children: Array<ChildProcess> = []
  onTestFinished(async () => {
    await Promise.all(children.map(stop))
    await rm(directory, { recursive: true, force: true })
  })
  const startDevice = (env: NodeJS.ProcessEnv) => {
    children.push(spawn("node", ["bin/cohall.js", "device"], { cwd: root, env, stdio: "ignore" }))
  }
  const startTestRelay = async (ownerToken: string) => {
    const { relay, baseUrl: relayUrl } = await startRelay(join(directory, "relay"), ownerToken, {
      env: {
        ...baseEnvironment,
        COHALL_RELAY_KEY_DIR: process.env.COHALL_RELAY_KEY_DIR,
        COHALL_CONFIG: join(directory, "relay-config.json"),
      },
    })
    children.push(relay)
    return { owner: RelayClient.make({ baseUrl: relayUrl, token: ownerToken }), relayUrl }
  }
  return { directory, startDevice, startTestRelay }
}

const mcpTransport = (configPath: string, relayUrl: string, token: string) =>
  new StdioClientTransport({
    command: "node",
    args: ["bin/cohall.js", "mcp"],
    cwd: root,
    env: {
      PATH: process.env.PATH ?? "",
      COHALL_CONFIG: configPath,
      COHALL_RELAY_URL: relayUrl,
      COHALL_CLIENT_TOKEN: token,
    },
    stderr: "ignore",
  })

const callMcpTask = async (mcp: McpClient, name: string, args: Record<string, unknown>) => {
  const response = CallToolResultSchema.parse(await mcp.callTool({ name, arguments: args }))
  expect(response.isError).not.toBe(true)
  const text = response.content.find((part) => part.type === "text")?.text
  if (typeof text !== "string") throw new Error("Missing MCP task JSON")
  return Schema.decodeUnknownSync(TaskResult)(JSON.parse(text))
}

const workerCredentials = ({ credentials }: PairingResult) => {
  const clientCredential = credentials.find(({ session }) => session.role === "client")
  const deviceCredential = credentials.find(({ session }) => session.role === "device")
  const deviceId = deviceCredential?.session.deviceId
  if (!clientCredential || !deviceCredential || !deviceId)
    throw new Error("Missing paired worker credentials")
  return { clientCredential, deviceCredential, deviceId }
}

const pollUntil = <A, E>(read: Effect.Effect<A, E>, until: (value: A) => boolean, seconds = 10) =>
  Effect.runPromise(
    read.pipe(
      Effect.repeat({ until, schedule: Schedule.spaced("50 millis") }),
      Effect.timeout(`${seconds} seconds`),
    ),
  )

describe.concurrent("headless Cohall", () => {
  it("lists multiple bots and targets them through the CLI and MCP", async (ctx) => {
    const { directory } = await setup(ctx)
    const configPath = join(directory, "config.json")
    const timestamp = Timestamp.make("2026-08-09T12:00:00.000Z")
    const device = Device.make({
      id: DeviceId.make("11111111-1111-4111-8111-111111111111"),
      name: "cloud",
      hostname: "cloud.local",
      platform: "linux",
      architecture: "x64",
      status: "online",
      providers: ["codex", "grok-bot"],
      bots: [
        { id: BotId.make("research-id"), name: "Research" },
        { id: BotId.make("writer-id"), name: "Writer" },
      ],
      capabilities: [],
      workspaces: [],
      version: "1.0.0",
      lastSeenAt: timestamp,
    })
    const requests: Array<CreateTaskInput> = []
    let botsUnavailable = false
    const server = createHttpServer(async (request, response) => {
      response.setHeader("content-type", "application/json")
      if (request.url === "/api/devices") {
        response.end(JSON.stringify([{ ...device, botsUnavailable }]))
        return
      }
      if (request.url !== "/api/tasks?view=status" || request.method !== "POST") {
        response.writeHead(404).end()
        return
      }
      let body = ""
      for await (const chunk of request) body += String(chunk)
      const input = Schema.decodeUnknownSync(CreateTaskInput)(JSON.parse(body))
      requests.push(input)
      response.end(
        JSON.stringify(
          Task.make({
            id: TaskId.make("22222222-2222-4222-8222-222222222222"),
            threadId: ThreadId.make("33333333-3333-4333-8333-333333333333"),
            targetDeviceId: device.id,
            provider: "codex",
            status: "queued",
            createdAt: timestamp,
            updatedAt: timestamp,
            ...input,
          }),
        ),
      )
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address()
    if (address === null || typeof address === "string")
      throw new Error("Missing HTTP test address")
    const relayUrl = `http://127.0.0.1:${address.port}`
    const environment = {
      ...baseEnvironment,
      COHALL_CONFIG: configPath,
      COHALL_RELAY_URL: relayUrl,
      COHALL_CLIENT_TOKEN: "bot-test-token",
    }
    const cli = (...args: Array<string>) => runCohall(args, environment)
    const mcp = new McpClient({ name: "bot-test", version: "1.0.0" })
    try {
      const gatewayPath = join(directory, "gateway.json")
      await cli(
        "configure",
        "--grok-gateway",
        relative(process.cwd(), gatewayPath),
        "--providers",
        "codex,grok-bot",
      )
      await cli("configure", "--name", "cloud")
      expect(JSON.parse(await cli("config"))).toMatchObject({
        grok_gateway: gatewayPath,
        providers: ["codex", "grok-bot"],
        device_name: "cloud",
      })
      const bots: unknown = JSON.parse(await cli("bots"))
      expect(bots).toEqual([
        {
          id: "research-id",
          name: "Research",
          device_id: device.id,
          device_name: "cloud",
          status: "online",
          target: `@${device.id}/research-id`,
        },
        {
          id: "writer-id",
          name: "Writer",
          device_id: device.id,
          device_name: "cloud",
          status: "online",
          target: `@${device.id}/writer-id`,
        },
      ])
      const sent = Schema.decodeUnknownSync(TaskResult)(
        JSON.parse(await cli("send", "@Research", "Find a project", "--no-wait")),
      )
      expect(sent).toMatchObject({ provider: "grok-bot", bot_id: "research-id" })
      expect(requests.at(-1)).toMatchObject({
        provider: "grok-bot",
        botId: "research-id",
        targetDeviceId: device.id,
      })
      await mcp.connect(mcpTransport(configPath, relayUrl, "bot-test-token"))
      expect(await mcp.callTool({ name: "list_bots", arguments: {} })).toMatchObject({
        content: [{ type: "text", text: JSON.stringify(bots) }],
      })
      const parent = "44444444-4444-4444-8444-444444444444"
      const delegated = await mcp.callTool({
        name: "delegate",
        arguments: {
          prompt: "Write an outline",
          target: "@cloud/Writer",
          parent_task_id: parent,
          wait: false,
        },
      })
      expect(delegated.isError).not.toBe(true)
      expect(requests.at(-1)).toMatchObject({
        provider: "grok-bot",
        botId: "writer-id",
        parentTaskId: parent,
      })
      const tools = (await mcp.listTools()).tools
      expect(
        tools.find((tool) => tool.name === "delegate")?.inputSchema.properties?.provider,
      ).not.toHaveProperty("default")

      botsUnavailable = true
      const { stdout, stderr } = await executeFile("node", ["bin/cohall.js", "bots"], {
        cwd: root,
        env: environment,
      })
      const cached: unknown = JSON.parse(stdout)
      expect(cached).toMatchObject([
        { id: "research-id", status: "online", gateway_unavailable: true },
        { id: "writer-id", status: "online", gateway_unavailable: true },
      ])
      const warning = expect.stringContaining("gateway unavailable on cloud")
      expect(stderr).toEqual(warning)
      expect(await mcp.callTool({ name: "list_bots" })).toMatchObject({
        content: [{ text: JSON.stringify(cached) }, { text: warning }],
      })
    } finally {
      await mcp.close()
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error === undefined ? resolve() : reject(error))),
      )
    }
  })

  it("pairs, delegates through every provider, resumes, cancels, and revokes", async (ctx) => {
    const { directory, startDevice, startTestRelay } = await setup(ctx)
    const bin = join(directory, "bin")
    const fakeLog = join(directory, "provider-args.log")
    const configPath = join(directory, "config", "config.json")
    await mkdir(bin, { recursive: true })
    await writeFile(
      join(bin, "codex"),
      `#!/usr/bin/env bash
prompt=$(cat)
printf 'codex thread=%s config=%s args=%s\n' "$COHALL_THREAD_ID" "$COHALL_CONFIG" "$*" >> "$PROVIDER_FAKE_LOG"
if [[ -n "$COHALL_TOKEN$COHALL_CLIENT_TOKEN$COHALL_DEVICE_TOKEN" ]]; then exit 86; fi
if [[ "$prompt" == *LONG_RUNNING* ]]; then sleep 20; fi
if [[ "$prompt" == *USAGE_LIMIT* ]]; then
  printf '%s\n' '{"type":"thread.started","thread_id":"33333333-3333-4333-8333-333333333333"}'
  printf '%s\n' '{"type":"turn.failed","error":{"message":"Usage limit reached"}}'
  exit 1
fi
if [[ "$prompt" == *NOISY_STDERR* ]]; then head -c 70000 /dev/zero >&2; fi
if [[ "$prompt" == *ATTACHMENT_HANDOFF* ]]; then
  input_dir="$(printf '%s\n' "$prompt" | sed -n 's/^Input directory: //p' | head -n 1)"
  output_dir="$(printf '%s\n' "$prompt" | sed -n 's/^Output directory: //p' | head -n 1)"
  [[ "$(cat "$input_dir/report.txt")" == draft ]] || exit 90
  printf report > "$output_dir/report.txt"
fi
if [[ "$prompt" == *OVERSIZED_EVENT* ]]; then
  printf '%s' '{"type":"item.completed","item":{"type":"command_execution","text":"'
  head -c 1048576 /dev/zero | tr '\\0' x
  printf '%s\n' '"}}'
fi
printf '%s\n' '{"type":"thread.started","thread_id":"22222222-2222-4222-8222-222222222222"}'
if [[ "$prompt" == *NOISY_STDOUT* ]]; then
  printf -v padding '%0500d' 0
  for ((index = 0; index < 2500; index += 1)); do
    printf '{"type":"item.completed","item":{"type":"command_execution","text":"%s"}}\n' "$padding"
  done
fi
printf '%s\n' '{"type":"item.completed","item":{"type":"agent_message","text":"Codex completed the delegated work."}}'
`,
    )
    await writeFile(
      join(bin, "claude"),
      `#!/usr/bin/env bash
cat >/dev/null
printf 'claude thread=%s args=%s\n' "$COHALL_THREAD_ID" "$*" >> "$PROVIDER_FAKE_LOG"
printf '%s\n' '{"result":"Claude completed the delegated work.","session_id":"33333333-3333-4333-8333-333333333333"}'
`,
    )
    await writeFile(
      join(bin, "opencode"),
      `#!/usr/bin/env bash
prompt="$(cat)"
if [[ -z "$prompt" ]]; then exit 87; fi
printf 'opencode thread=%s args=%s\n' "$COHALL_THREAD_ID" "$*" >> "$PROVIDER_FAKE_LOG"
if [[ "$prompt" == *OPEN_CODE_ERROR* ]]; then
  printf '%s\n' '{"type":"error","sessionID":"44444444-4444-4444-8444-444444444444","error":{"name":"ProviderAuthError","data":{"message":"OpenAI API key is missing."}}}'
  exit 0
fi
printf '%s\n' '{"type":"text","sessionID":"44444444-4444-4444-8444-444444444444","part":{"text":"OpenCode completed the delegated work."}}'
`,
    )
    await Promise.all(["codex", "claude", "opencode"].map((name) => chmod(join(bin, name), 0o755)))
    await writeFile(join(bin, "chromium"), "#!/bin/sh\nexit 1\n", { mode: 0o755 })

    const ownerToken = "integration-owner-token".padEnd(64, "0")
    const skill = await runCohall(["skill"])
    expect(skill).toContain("# Cohall")
    expect(skill).toContain("cohall delegate")
    expect(skill).toContain("cohall inbox")
    expect(await runCohall([])).toContain("cohall join")
    expect(await runCohall(["device", "--help"])).toContain("cohall device")
    expect(await runCohall(["delegate", "--help"])).toContain("cohall delegate")
    expect(await runCohall(["upgrade", "--help"])).toContain("cohall upgrade")

    const { owner, relayUrl } = await startTestRelay(ownerToken)

    const ownerEnvironment = {
      ...baseEnvironment,
      COHALL_CONFIG: join(directory, "owner.json"),
      COHALL_RELAY_URL: relayUrl,
      COHALL_TOKEN: ownerToken,
    }
    const pairingJson: unknown = JSON.parse(
      await runCohall(["pair", "--label", "Test machine"], ownerEnvironment),
    )
    const pairing = Schema.decodeUnknownSync(Schema.Struct({ pairing_token: Schema.String }))(
      pairingJson,
    )
    const paired = await Effect.runPromise(
      exchangePairing(relayUrl, { token: pairing.pairing_token }),
    )
    expect(paired.credentials.map((credential) => credential.session.role).sort()).toEqual([
      "client",
      "device",
    ])
    const { clientCredential, deviceCredential, deviceId } = workerCredentials(paired)
    expect(clientCredential.token).not.toBe(deviceCredential.token)
    expect(clientCredential.session.deviceId).toBe(deviceId)
    await expect(
      Effect.runPromise(
        RelayClient.make({ baseUrl: relayUrl, token: deviceCredential.token }).devices(),
      ),
    ).rejects.toMatchObject({ status: 401 })
    await expect(
      Effect.runPromise(exchangePairing(relayUrl, { token: pairing.pairing_token })),
    ).rejects.toMatchObject({
      status: 401,
    })

    const joinPairing = await Effect.runPromise(
      owner.createPairing({
        label: "CLI join",
        roles: ["client", "device"],
        scope: { tasks: "own" },
      }),
    )
    const pairingTokenPath = join(directory, "pairing-token")
    await writeFile(pairingTokenPath, joinPairing.token, { mode: 0o600 })
    await runCohall(
      ["join", "--token-file", pairingTokenPath, "--relay", relayUrl, "--client-only"],
      {
        ...baseEnvironment,
        COHALL_CONFIG: configPath,
      },
    )
    expect((await stat(configPath)).mode & 0o777).toBe(0o600)
    const saved = JSON.parse(await readFile(configPath, "utf8")) as Record<string, unknown>
    expect(saved.clientToken).toBeTypeOf("string")
    expect(saved).not.toHaveProperty("deviceToken")
    const issued = (await Effect.runPromise(owner.authSessions())).filter(
      (session) => session.label === "CLI join",
    )
    expect(issued).toMatchObject([{ role: "client", scope: { tasks: "own" } }])
    expect(issued[0]).not.toHaveProperty("deviceId")
    await expect(
      runCohall(["devices"], {
        ...baseEnvironment,
        COHALL_CONFIG: configPath,
        COHALL_RELAY_URL: "http://127.0.0.1:1",
      }),
    ).rejects.toMatchObject({ stderr: expect.stringContaining("No client credential") })
    await runCohall(["configure", "--name", "same-relay"], {
      ...baseEnvironment,
      COHALL_CONFIG: configPath,
    })
    expect(JSON.parse(await readFile(configPath, "utf8"))).toHaveProperty("clientToken")
    await runCohall(["configure", "--relay", "http://127.0.0.1:1"], {
      ...baseEnvironment,
      COHALL_CONFIG: configPath,
    })
    const moved = JSON.parse(await readFile(configPath, "utf8")) as Record<string, unknown>
    expect(moved).not.toHaveProperty("clientToken")
    expect(moved).not.toHaveProperty("deviceToken")

    const client = RelayClient.make({ baseUrl: relayUrl, token: clientCredential.token })
    startDevice({
      ...baseEnvironment,
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      PROVIDER_FAKE_LOG: fakeLog,
      COHALL_CONFIG: configPath,
      COHALL_DEVICE_ID: deviceId,
      COHALL_DEVICE_NAME: "test-device",
      COHALL_DEVICE_WORKSPACES: root,
      COHALL_RELAY_URL: relayUrl,
      COHALL_DEVICE_TOKEN: deviceCredential.token,
      COHALL_TOKEN: ownerToken,
      COHALL_CLIENT_TOKEN: clientCredential.token,
      COHALL_SANDBOX: "workspace-write",
    })
    const known = await pollUntil(client.devices(), (devices) =>
      devices.some((device) => device.id === deviceId && device.status === "online"),
    )
    const advertised = known.find((value) => value.id === deviceId)
    expect(advertised?.providers).toEqual(["codex", "claude-code", "opencode"])
    const browser = advertised?.capabilities.find(({ id }) => id === "browser-session")
    expect(browser?.label).toContain("sign-in unverified")

    const cliEnvironment = {
      ...baseEnvironment,
      COHALL_CONFIG: join(directory, "client.json"),
      COHALL_RELAY_URL: relayUrl,
      COHALL_CLIENT_TOKEN: clientCredential.token,
    }
    const cli = (...args: Array<string>) => runCohall(args, cliEnvironment)
    const delegate = async (...args: Array<string>) =>
      Schema.decodeUnknownSync(TaskResult)(
        JSON.parse(await cli("delegate", "--target", "test-device", "--workspace", root, ...args)),
      )
    const waitForTerminal = (id: TaskId) => Effect.runPromise(client.getTask(id, 10))
    const listed: unknown = JSON.parse(await cli("devices"))
    expect(Schema.decodeUnknownSync(Schema.Array(Device))(listed)).toHaveLength(1)

    const mcp = new McpClient({ name: "cohall-test", version: "0.2.0" })
    ctx.onTestFinished(() => mcp.close())
    await mcp.connect(
      mcpTransport(join(directory, "mcp-client.json"), relayUrl, clientCredential.token),
    )
    const tools = (await mcp.listTools()).tools
    expect(tools.map((tool) => tool.name)).toEqual([
      "task_request_input",
      "task_answer",
      "task_progress",
      "list_devices",
      "list_bots",
      "delegate",
      "list_tasks",
      "completion_inbox",
      "acknowledge_completion",
      "task_status",
      "list_task_attachments",
      "download_task_attachment",
      "task_trace",
      "wait_task",
      "cancel_task",
      "thread_context",
    ])
    expect(tools.find((tool) => tool.name === "delegate")).toMatchObject({
      description: expect.stringContaining(
        "distill its motivation, relevant facts, prior findings, constraints, and desired decision into context",
      ),
      inputSchema: {
        properties: {
          context: {
            description: expect.stringContaining(
              "The calling agent must supply this when the prompt depends on its conversation",
            ),
          },
        },
      },
    })
    const screenshot = join(directory, "report.txt")
    await writeFile(screenshot, "draft")
    const attachmentTask = await delegate(
      "--attach",
      screenshot,
      "--no-wait",
      "--prompt",
      "ATTACHMENT_HANDOFF",
    )
    const attachmentFinished = await waitForTerminal(attachmentTask.task_id)
    expect(attachmentFinished.status).toBe("completed")
    expect(JSON.parse(await cli("attachments", attachmentTask.task_id))).toEqual([
      { name: "report.txt", direction: "input", bytes: 5 },
      { name: "report.txt", direction: "output", bytes: 6 },
    ])
    const downloaded = join(directory, "downloaded-report.txt")
    await cli("download", attachmentTask.task_id, "report.txt", "--output", downloaded)
    expect(await readFile(downloaded, "utf8")).toBe("report")
    const original = join(directory, "original-report.txt")
    await cli(
      "download",
      attachmentTask.task_id,
      "report.txt",
      "--direction",
      "input",
      "--output",
      original,
    )
    expect(await readFile(original, "utf8")).toBe("draft")
    await expect(
      cli("download", attachmentTask.task_id, "report.txt", "--output", downloaded),
    ).rejects.toMatchObject({ stderr: expect.stringContaining("EEXIST") })

    const mcpAttachmentTask = await callMcpTask(mcp, "delegate", {
      prompt: "ATTACHMENT_HANDOFF",
      target: "test-device",
      workspace: root,
      attachment_paths: [screenshot],
      wait: false,
    })
    const mcpAttachmentFinished = await waitForTerminal(mcpAttachmentTask.task_id)
    expect(mcpAttachmentFinished.status).toBe("completed")
    const listedFiles = await mcp.callTool({
      name: "list_task_attachments",
      arguments: { task_id: mcpAttachmentTask.task_id },
    })
    expect(listedFiles).toHaveProperty(
      "content.0",
      expect.objectContaining({
        type: "text",
        text: expect.stringContaining("report.txt"),
      }),
    )
    for (const [direction, expected] of [
      ["output", "report"],
      ["input", "draft"],
    ] as const) {
      const path = join(directory, `mcp-${direction}.txt`)
      const response = await mcp.callTool({
        name: "download_task_attachment",
        arguments: {
          task_id: mcpAttachmentTask.task_id,
          name: "report.txt",
          output_path: path,
          ...(direction === "input" ? { direction } : {}),
        },
      })
      expect(response.isError).not.toBe(true)
      expect(await readFile(path, "utf8")).toBe(expected)
    }
    const targetFiles = RelayClient.make({ baseUrl: relayUrl, token: deviceCredential.token })
    expect(
      await Effect.runPromise(
        targetFiles.readAttachment(
          mcpAttachmentTask.task_id,
          AttachmentName.make("report.txt"),
          "input",
        ),
      ),
    ).toEqual(new Uint8Array(Buffer.from("draft")))
    const unrelatedPairing = await Effect.runPromise(
      owner.createPairing({ label: "Other device", roles: ["device"] }),
    )
    const unrelatedCredential = (
      await Effect.runPromise(exchangePairing(relayUrl, { token: unrelatedPairing.token }))
    ).credentials[0]
    if (unrelatedCredential === undefined) throw new Error("Missing other device credential")
    const unrelatedDevice = RelayClient.make({
      baseUrl: relayUrl,
      token: unrelatedCredential.token,
    })
    await expect(
      Effect.runPromise(unrelatedDevice.listAttachments(mcpAttachmentTask.task_id)),
    ).rejects.toMatchObject({ status: 403 })
    await expect(
      Effect.runPromise(
        unrelatedDevice.readAttachment(
          mcpAttachmentTask.task_id,
          AttachmentName.make("report.txt"),
        ),
      ),
    ).rejects.toMatchObject({ status: 403 })
    await Effect.runPromise(client.acknowledgeCompletion(attachmentFinished.id))
    const acknowledged = await mcp.callTool({
      name: "acknowledge_completion",
      arguments: { task_id: mcpAttachmentFinished.id },
    })
    expect(acknowledged.content).toMatchObject([
      { text: expect.stringContaining("ATTACHMENT_HANDOFF") },
    ])
    const queued = await delegate("--no-wait", "--prompt", "Inspect the local environment")
    const completed = await waitForTerminal(queued.task_id)
    expect(completed.sourceDeviceId).toBe(deviceId)
    expect(completed.result).toBe("Codex completed the delegated work.")
    expect(completed.providerSessionId).toBe("22222222-2222-4222-8222-222222222222")
    expect((await Effect.runPromise(client.inbox())).items[0]).toMatchObject({
      id: queued.task_id,
      status: "completed",
      resultPreview: completed.result,
    })
    expect((await Effect.runPromise(owner.inbox())).items).toEqual([])
    expect((await Effect.runPromise(client.getTaskStatus(completed.id))).inboxPending).toBe(true)
    expect((await Effect.runPromise(owner.getTaskStatus(completed.id))).inboxPending).toBe(false)
    const cliInbox: unknown = JSON.parse(await cli("inbox"))
    expect(cliInbox).toMatchObject({
      items: expect.arrayContaining([expect.objectContaining({ id: queued.task_id })]),
      hasMore: false,
    })
    const mcpInbox = await mcp.callTool({ name: "completion_inbox", arguments: {} })
    expect(mcpInbox.content).toEqual([
      expect.objectContaining({ text: expect.stringContaining(queued.task_id) }),
    ])
    const recent = JSON.parse(await cli("tasks")) as { items: Array<unknown> }
    expect(recent.items[0]).toMatchObject({
      id: queued.task_id,
      status: "completed",
      targetDeviceName: "test-device",
      promptPreview: "Inspect the local environment",
    })
    expect(JSON.parse(await cli("tasks", "--active"))).toEqual({ items: [], hasMore: false })
    const mcpTasks = await mcp.callTool({ name: "list_tasks", arguments: {} })
    expect(mcpTasks.content).toMatchObject([{ text: JSON.stringify(recent) }])
    await expect(
      Effect.runPromise(owner.acknowledgeCompletion(completed.id)),
    ).rejects.toMatchObject({
      status: 404,
    })
    await cli("inbox", "ack", completed.id)
    expect((await Effect.runPromise(client.inbox())).items).toEqual([])
    expect((await Effect.runPromise(client.getTaskStatus(completed.id))).inboxPending).toBe(false)
    const rawTrace: unknown = JSON.parse(await cli("trace", queued.task_id))
    const trace = Schema.decodeUnknownSync(TaskTrace)(rawTrace)
    expect(trace.events.map((event) => event.kind)).toEqual([
      "queued",
      "assigned",
      "running",
      "completed",
    ])
    expect(trace.targetDevice.name).toBe("test-device")
    expect(rawTrace).not.toHaveProperty("prompt")
    expect(rawTrace).not.toHaveProperty("result")
    expect(rawTrace).not.toHaveProperty("providerSessionId")
    const followedTrace: unknown = JSON.parse(await cli("trace", queued.task_id, "--follow"))
    expect(Schema.decodeUnknownSync(TaskTrace)(followedTrace).status).toBe("completed")

    const createTask = (input: Pick<CreateTaskInput, "prompt" | "provider" | "threadId">) =>
      Effect.runPromise(client.createTask({ targetDeviceId: deviceId, workspace: root, ...input }))
    const continued = await createTask({
      threadId: queued.thread_id,
      prompt: "Continue in the same session",
      provider: "codex",
    })
    expect(continued.providerSessionId).toBe("22222222-2222-4222-8222-222222222222")
    expect((await waitForTerminal(continued.id)).status).toBe("completed")

    for (const [provider, result] of [
      ["claude-code", "Claude completed the delegated work."],
      ["opencode", "OpenCode completed the delegated work."],
    ] as const) {
      const task = await createTask({ prompt: `Use ${provider}`, provider })
      expect(await waitForTerminal(task.id)).toMatchObject({ status: "completed", result })
    }
    const openCodeError = await createTask({ prompt: "OPEN_CODE_ERROR", provider: "opencode" })
    expect(await waitForTerminal(openCodeError.id)).toMatchObject({
      status: "failed",
      error: "OpenCode ProviderAuthError: OpenAI API key is missing.",
    })
    const limited = await createTask({ prompt: "USAGE_LIMIT" })
    expect(await waitForTerminal(limited.id)).toMatchObject({
      status: "failed",
      error: "Usage limit reached",
    })
    const retried = await createTask({ prompt: "Continue", threadId: limited.threadId })
    expect(retried.providerSessionId).toBe("33333333-3333-4333-8333-333333333333")
    expect((await waitForTerminal(retried.id)).status).toBe("completed")
    for (const prompt of ["NOISY_STDERR", "NOISY_STDOUT", "OVERSIZED_EVENT"]) {
      const task = await createTask({ prompt })
      expect(await waitForTerminal(task.id)).toMatchObject({
        status: "completed",
        result: "Codex completed the delegated work.",
        providerSessionId: "22222222-2222-4222-8222-222222222222",
      })
    }
    const long = await createTask({ prompt: "LONG_RUNNING" })
    const running = await pollUntil(client.getTask(long.id), (task) => task.status === "running", 5)
    expect(running.status).toBe("running")
    expect((await Effect.runPromise(client.cancelTask(long.id))).status).toBe("cancelling")
    expect((await waitForTerminal(long.id)).status).toBe("cancelled")
    expect(
      (await Effect.runPromise(client.traceTask(long.id))).events.map((event) => event.kind),
    ).toEqual(["queued", "assigned", "running", "cancelling", "cancelled"])

    const expiresAt = Timestamp.make(new Date(Date.now() + 60_000).toISOString())
    const deadlineTask = await delegate(
      "--prompt",
      "LONG_RUNNING",
      "--deadline",
      expiresAt,
      "--no-wait",
    )
    expect(deadlineTask.expires_at).toBe(expiresAt)
    const active = await pollUntil(
      client.getTask(deadlineTask.task_id),
      (task) => task.status === "running",
    )
    expect(active.expiresAt).toBe(expiresAt)
    expect(makeDeadlineDue(join(directory, "relay"), expiresAt)).toBe(1)
    const expired = await waitForTerminal(deadlineTask.task_id)
    expect(expired).toMatchObject({
      status: "failed",
      error: taskDeadlineError,
      expiresAt: expect.any(String),
    })
    expect((await Effect.runPromise(client.traceTask(deadlineTask.task_id))).expiresAt).toBe(
      expired.expiresAt,
    )

    const context = await Effect.runPromise(client.threadContext(queued.thread_id))
    expect(
      context.messages.some((message) => message.content === "Codex completed the delegated work."),
    ).toBe(true)
    const log = await readFile(fakeLog, "utf8")
    const codexLines = log.split("\n").filter((line) => line.startsWith("codex "))
    expect(codexLines[0]).toContain("--skip-git-repo-check")
    expect(codexLines[0]).toContain(`config=${configPath}`)
    expect(codexLines[0]).toContain('sandbox_mode="workspace-write"')
    const resumedCodex = codexLines.find((line) => line.includes("exec resume"))
    expect(resumedCodex).toContain(`config=${configPath}`)
    expect(resumedCodex).toContain('sandbox_mode="workspace-write"')
    const openCodeLines = log.split("\n").filter((line) => line.startsWith("opencode "))
    expect(openCodeLines).toHaveLength(2)
    expect(openCodeLines.join("\n")).not.toContain("Use opencode")
    expect(openCodeLines.join("\n")).not.toContain("OPEN_CODE_ERROR")

    expect((await delegate("--prompt", "Check again")).status).toBe("completed")
    expect(
      (await Effect.runPromise(client.inbox())).items.some(
        (item) => item.promptPreview === "Check again",
      ),
    ).toBe(false)

    await expect(Effect.runPromise(owner.forgetDevice(deviceId))).rejects.toMatchObject({
      status: 409,
    })
    await Effect.runPromise(owner.revokeAuthSession(deviceCredential.session.id))
    const offline = await pollUntil(
      client.devices(),
      (devices) => devices.some((device) => device.id === deviceId && device.status === "offline"),
      5,
    )
    expect(offline.find((value) => value.id === deviceId)?.status).toBe("offline")
    expect(await Effect.runPromise(client.devices())).toHaveLength(1)
    const forgotten = Schema.decodeUnknownSync(Device)(
      JSON.parse(await runCohall(["forget", deviceId], ownerEnvironment)),
    )
    expect(forgotten.id).toBe(deviceId)
    expect(await Effect.runPromise(owner.devices())).toEqual([])
    await expect(Effect.runPromise(client.devices())).rejects.toMatchObject({ status: 401 })

    const sessions: ReadonlyArray<AuthSession> = await Effect.runPromise(owner.authSessions())
    expect(sessions.filter((session) => session.label === "Test machine")).toHaveLength(2)
  }, 40_000)

  it("pauses for a worker question after client-only re-pairing and resumes through MCP", async (ctx) => {
    const { directory, startDevice, startTestRelay } = await setup(ctx)
    const configPath = join(directory, "worker.json")
    const runsPath = join(directory, "runs.jsonl")
    const bin = join(directory, "bin")
    await mkdir(bin)
    const codex = join(bin, "codex")
    await writeFile(
      codex,
      `#!/usr/bin/env node
import { appendFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const prompt = readFileSync(0, 'utf8');
appendFileSync(${JSON.stringify(runsPath)}, JSON.stringify({
  args: process.argv.slice(2), prompt,
  taskId: process.env.COHALL_TASK_ID,
  runId: process.env.COHALL_TASK_RUN_ID,
  threadId: process.env.COHALL_THREAD_ID,
}) + '\\n');
console.log(JSON.stringify({ type: 'thread.started', thread_id: '22222222-2222-4222-8222-222222222222' }));
if (!process.argv.includes('resume')) {
  const cohall = ${JSON.stringify(join(root, "bin/cohall.js"))};
  execFileSync(process.execPath, [cohall, 'progress', '--message', 'Checking the branch']);
  execFileSync(process.execPath, [cohall, 'request-input', '--question', 'Which branch should I inspect?']);
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Waiting for a branch.' } }));
} else {
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Inspected release/next.' } }));
}
`,
    )
    await chmod(codex, 0o755)
    const ownerToken = "clarification-test-owner".padEnd(64, "0")
    const { owner, relayUrl } = await startTestRelay(ownerToken)
    const pairing = await Effect.runPromise(
      owner.createPairing({ label: "Worker", roles: ["client", "device"] }),
    )
    const paired = await Effect.runPromise(exchangePairing(relayUrl, { token: pairing.token }))
    const { clientCredential, deviceCredential, deviceId } = workerCredentials(paired)
    await writeFile(
      configPath,
      JSON.stringify(
        StoredConfiguration.make({
          version: 1,
          relayUrl,
          deviceId,
          deviceName: "clarification-worker",
          workspaces: [root],
          clientToken: clientCredential.token,
          deviceToken: deviceCredential.token,
          providers: ["codex"],
        }),
      ),
      { mode: 0o600 },
    )
    startDevice({
      ...baseEnvironment,
      PATH: `${bin}:${baseEnvironment.PATH ?? ""}`,
      COHALL_CONFIG: configPath,
    })
    await pollUntil(owner.devices(), (devices) => devices.some((device) => device.id === deviceId))
    const replacement = await Effect.runPromise(
      owner.createPairing({ label: "Replacement client", roles: ["client"] }),
    )
    const tokenFile = join(directory, "pairing-token")
    await writeFile(tokenFile, replacement.token, { mode: 0o600 })
    const joinEnvironment = { ...baseEnvironment, COHALL_CONFIG: configPath }
    await expect(
      runCohall(["join", "--token-file", tokenFile], joinEnvironment),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining("Retry with --client-only"),
    })
    await runCohall(["join", "--client-only", "--token-file", tokenFile], joinEnvironment)
    const senderPairing = await Effect.runPromise(
      owner.createPairing({ label: "Requester", roles: ["client"] }),
    )
    const sender = await Effect.runPromise(
      exchangePairing(relayUrl, { token: senderPairing.token }),
    )
    const senderToken = sender.credentials.find((value) => value.session.role === "client")?.token
    if (senderToken === undefined) throw new Error("Missing requester credential")
    const requester = RelayClient.make({ baseUrl: relayUrl, token: senderToken })
    const mcp = new McpClient({ name: "clarification-test", version: "1.0.0" })
    try {
      await mcp.connect(mcpTransport(join(directory, "requester.json"), relayUrl, senderToken))
      const paused = await callMcpTask(mcp, "delegate", {
        target: "clarification-worker",
        workspace: root,
        prompt: "Inspect the requested branch",
        wait: true,
        timeout_seconds: 10,
      })
      expect(paused).toMatchObject({
        status: "needs_input",
        input_request: { question: "Which branch should I inspect?" },
      })
      expect(paused).not.toHaveProperty("result")
      const question = paused.input_request
      if (question === undefined) throw new Error("Missing clarification question")
      const pausedTask = await Effect.runPromise(requester.getTask(paused.task_id))
      expect(pausedTask.providerSessionId).toBe("22222222-2222-4222-8222-222222222222")
      expect((await Effect.runPromise(requester.inbox())).items).toEqual([
        expect.objectContaining({
          id: paused.task_id,
          status: "needs_input",
          inputRequest: question,
        }),
      ])
      await callMcpTask(mcp, "task_answer", {
        task_id: paused.task_id,
        request_id: question.id,
        answer: "Inspect release/next.",
      })
      const completed = await callMcpTask(mcp, "wait_task", {
        task_id: paused.task_id,
        timeout_seconds: 10,
      })
      expect(completed).toMatchObject({
        task_id: paused.task_id,
        thread_id: paused.thread_id,
        status: "completed",
        result: "Inspected release/next.",
      })
      const runs = Schema.decodeUnknownSync(
        Schema.Array(
          Schema.Struct({
            args: Schema.Array(Schema.String),
            prompt: Schema.String,
            taskId: TaskId,
            runId: TaskRunId,
            threadId: ThreadId,
          }),
        ),
      )(
        (await readFile(runsPath, "utf8"))
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line)),
      )
      expect(runs).toHaveLength(2)
      expect(runs.map((run) => run.taskId)).toEqual([paused.task_id, paused.task_id])
      expect(runs.map((run) => run.threadId)).toEqual([paused.thread_id, paused.thread_id])
      expect(runs[1]?.runId).not.toBe(runs[0]?.runId)
      expect(runs[1]?.args.slice(0, 2)).toEqual(["exec", "resume"])
      expect(runs[1]?.args.at(-2)).toBe("22222222-2222-4222-8222-222222222222")
      expect(runs[1]?.prompt).toContain("Which branch should I inspect?")
      expect(runs[1]?.prompt).toContain("Inspect release/next.")
      const largeTask = await callMcpTask(mcp, "delegate", {
        target: "clarification-worker",
        workspace: root,
        prompt: "\0".repeat(86_000),
        context: "\0".repeat(87_000),
        wait: true,
        timeout_seconds: 10,
      })
      const largeQuestion = largeTask.input_request
      if (largeQuestion === undefined) throw new Error("Missing large-task clarification")
      const rejected = await callMcpTask(mcp, "task_answer", {
        task_id: largeTask.task_id,
        request_id: largeQuestion.id,
        answer: `main${"\0".repeat(4092)}`,
      })
      expect(rejected).toMatchObject({
        status: "failed",
        error: expect.stringContaining("1 MiB transfer limit"),
      })
    } finally {
      await mcp.close()
    }
  }, 30_000)
})
