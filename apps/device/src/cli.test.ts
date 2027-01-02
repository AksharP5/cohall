import { transport } from "@cohall/client"
import Filesystem, { mkdtemp, open, rm, writeFile, type FileHandle } from "node:fs/promises"
import { execFile } from "node:child_process"
import { syncBuiltinESMExports } from "node:module"
import OperatingSystem from "node:os"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { PassThrough } from "node:stream"
import { promisify } from "node:util"
import { afterEach, expect, it, onTestFinished, vi } from "vitest"
import { Effect } from "effect"
import * as FastCheck from "fast-check"
import * as z from "zod/v4"
import { DeviceId } from "@cohall/protocol"
import * as ProviderExecutables from "@cohall/providers/executables"
import * as BotReplies from "./bot-replies.ts"
import { standardSkills } from "./install-skill.ts"
import * as Upgrade from "./upgrade.ts"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import { commandOutput } from "./command-output.ts"
import { runCli } from "./cli.ts"
import { runGuide } from "./guides.ts"
import {
  StoredConfiguration,
  loadClientConfiguration,
  loadDeviceConfiguration,
  readStoredConfiguration,
  writeStoredConfiguration,
} from "./config.ts"

vi.mock("../../../skills/cohall/SKILL.md", () => ({ default: "test skill" }))
vi.mock("../../../docs/onboarding.md", () => ({ default: "test onboarding guide" }))

const directories: Array<string> = []
const taskId = "11111111-1111-4111-8111-111111111111"

const temporary = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-cli-input-"))
  directories.push(directory)
  vi.stubEnv("HOME", directory)
  vi.stubEnv("USERPROFILE", directory)
  vi.stubEnv("XDG_CONFIG_HOME", join(directory, ".config"))
  vi.spyOn(OperatingSystem, "homedir").mockReturnValue(directory)
  syncBuiltinESMExports()
  vi.stubEnv("COHALL_CONFIG", join(directory, "config.json"))
  vi.stubEnv("COHALL_RELAY_URL", "http://127.0.0.1:1")
  vi.stubEnv("COHALL_CLIENT_TOKEN", "test-client-token")
  return directory
}

const storeWorkerConfiguration = async (directory: string): Promise<StoredConfiguration> => {
  const configuration = StoredConfiguration.make({
    version: 1,
    relayUrl: "https://relay.example",
    deviceId: DeviceId.make(taskId),
    deviceName: "workstation",
    workspaces: [join(directory, "removed-workspace")],
    clientToken: "client-secret",
    deviceToken: "device-secret",
    providers: ["claude-code"],
    model: "saved-model",
    sandbox: "read-only",
    grokGateway: join(directory, "gateway.json"),
  })
  await writeStoredConfiguration(configuration)
  return configuration
}

const trackInputHandles = (path: string): Array<FileHandle> => {
  const handles: Array<FileHandle> = []
  const originalOpen = Filesystem.open
  vi.spyOn(Filesystem, "open").mockImplementation(async (file, flags, mode) => {
    const handle = await originalOpen(file, flags, mode)
    if (file === path && flags === "r") handles.push(handle)
    return handle
  })
  syncBuiltinESMExports()
  return handles
}

afterEach(async () => {
  vi.restoreAllMocks()
  syncBuiltinESMExports()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

it("keeps malformed profile contents and embedded credentials out of config output", async () => {
  const directory = await temporary()
  const path = join(directory, "config.json")
  const configuration = await storeWorkerConfiguration(directory)
  const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
  await writeFile(path, '{"clientToken":private-value}')
  await expect(runCli("config", [])).rejects.toThrow(
    new Error(`Invalid Cohall configuration at ${path}: invalid JSON`),
  )
  await writeStoredConfiguration({
    ...configuration,
    relayUrl: "https://user:private-value@relay.example",
  })
  await expect(runCli("config", [])).rejects.toThrow(
    new Error("Relay URL cannot include credentials, a query, or a fragment"),
  )
  expect(output).not.toHaveBeenCalled()
})

it("sets, reports, retains, and clears device specialties without changing other settings", async () => {
  const directory = await temporary()
  const original = await storeWorkerConfiguration(directory)
  const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
  await runCli("configure", ["--description", "  iOS builds and simulator testing  "])
  expect(await readStoredConfiguration()).toEqual({
    ...original,
    deviceDescription: "iOS builds and simulator testing",
  })
  await runCli("config", [])
  expect(JSON.parse(String(output.mock.lastCall?.[0]))).toMatchObject({
    device_description: "iOS builds and simulator testing",
  })
  await runCli("configure", ["--model", "another-model"])
  expect(await readStoredConfiguration()).toMatchObject({
    deviceDescription: "iOS builds and simulator testing",
  })
  await expect(runCli("configure", ["--description", "x".repeat(513)])).rejects.toThrow("512")
  await runCli("configure", ["--description", ""])
  expect(await readStoredConfiguration()).toEqual({ ...original, model: "another-model" })
})

it("keeps worker-only pairing through settings edits until the relay changes", async () => {
  const directory = await temporary()
  const { clientToken: _client, ...worker } = await storeWorkerConfiguration(directory)
  await writeStoredConfiguration({ ...worker, workspaces: [directory], workerOnly: true })
  vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)

  await runCli("configure", ["--description", "Builds"])
  const saved = await readStoredConfiguration()
  expect(saved).toMatchObject({ workerOnly: true, deviceToken: worker.deviceToken })
  expect(saved?.clientToken).toBeUndefined()

  await runCli("configure", ["--relay", "https://another.example"])
  const moved = await readStoredConfiguration()
  expect(moved?.workerOnly).toBeUndefined()
  expect(moved?.deviceToken).toBeUndefined()
})

it("names a device configured before pairing after its hostname", async () => {
  await temporary()
  vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
  await runCli("configure", ["--description", "Builds"])
  expect((await readStoredConfiguration())?.deviceName).toBe(OperatingSystem.hostname())
})

it("changes or clears only the optional settings named in configure", async () => {
  const directory = await temporary()
  const original = {
    ...(await storeWorkerConfiguration(directory)),
    model: " previous model ",
    deviceDescription: " previous description ",
    grokGateway: "relative/gateway.json",
  }
  vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
  const inputs = [undefined, "", " new value "] as const
  for (const model of inputs) {
    for (const description of inputs) {
      for (const gateway of inputs) {
        await writeStoredConfiguration(original)
        const args = [
          ...(model === undefined ? [] : ["--model", model]),
          ...(description === undefined ? [] : ["--description", description]),
          ...(gateway === undefined ? [] : ["--grok-gateway", gateway]),
        ]
        await runCli("configure", args)
        const expected = { ...original }
        if (model !== undefined) expected.model = model.trim()
        if (description !== undefined) expected.deviceDescription = description.trim()
        if (gateway !== undefined) expected.grokGateway = gateway ? resolve(gateway.trim()) : ""
        expect(await readStoredConfiguration()).toEqual(
          Object.fromEntries(Object.entries(expected).filter(([, value]) => value !== "")),
        )
      }
    }
  }
})

it("lets a Codex-launched MCP server inherit the delegated task", async () => {
  const directory = await temporary()
  await storeWorkerConfiguration(directory)
  const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
  await runGuide("integrations", [])
  const { codex_mcp } = z
    .object({ codex_mcp: z.string() })
    .parse(JSON.parse(String(output.mock.lastCall?.[0])))
  // The TOML string array on this line is also valid JSON.
  const envVars = z
    .array(z.string())
    .parse(JSON.parse(codex_mcp.match(/^env_vars = (.+)$/m)?.[1] ?? "[]"))
  const id = FastCheck.uuid({ version: 4 })
  await FastCheck.assert(
    FastCheck.asyncProperty(id, id, id, async (thread, task, run) => {
      const provider: Record<string, string | undefined> = {
        COHALL_CONFIG: join(directory, "config.json"),
        COHALL_THREAD_ID: thread,
        COHALL_TASK_ID: task,
        COHALL_TASK_RUN_ID: run,
        COHALL_RELAY_URL: undefined,
        COHALL_CLIENT_TOKEN: undefined,
        COHALL_DEVICE_TOKEN: undefined,
      }
      for (const [name, value] of Object.entries(provider))
        vi.stubEnv(name, envVars.includes(name) ? value : undefined)
      expect(await Effect.runPromise(loadClientConfiguration)).toEqual({
        relayUrl: "https://relay.example",
        token: "client-secret",
        deviceToken: "device-secret",
        mcpThreadId: thread,
        mcpTaskId: task,
        mcpTaskRunId: run,
      })
    }),
    { seed: 271, numRuns: 20 },
  )
})

const listMcpTools = async () => {
  const directory = await temporary()
  const client = new Client({ name: "integration-config-test", version: "1" })
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["bin/cohall.js", "mcp"],
        env: {
          COHALL_MCP_SELF_TEST: "1",
          COHALL_CONFIG: join(directory, "config.json"),
          COHALL_CLIENT_TOKEN: "test",
        },
      }),
    )
    return (await client.listTools()).tools
  } finally {
    await client.close()
  }
}

it("keeps the MCP tool list small, because agents load it in every session", async () => {
  expect(JSON.stringify(await listMcpTools()).length).toBeLessThan(12_000)
})

it("lets Codex wait out a default Cohall MCP wait", async () => {
  const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
  await runGuide("integrations", [])
  const { codex_mcp } = z
    .object({ codex_mcp: z.string() })
    .parse(JSON.parse(String(output.mock.lastCall?.[0])))
  const tools = await listMcpTools()
  const timeout = Number(codex_mcp.match(/^tool_timeout_sec = (\d+)$/m)?.[1])
  for (const name of ["delegate", "wait_task"]) {
    const field = tools.find((tool) => tool.name === name)?.inputSchema.properties?.timeout_seconds
    const seconds = z.object({ default: z.number().positive() }).parse(field).default
    expect(seconds).toBe(900)
    expect(timeout).toBeGreaterThan(seconds)
  }
})

it("lets a sandboxed Codex worker ask questions without approving tools that act", async () => {
  const tools = await listMcpTools()
  // Codex 0.180 asks for approval unless a tool is marked as neither destructive nor open-world.
  const runsWithoutApproval = (name: string) => {
    const hints = tools.find((tool) => tool.name === name)?.annotations
    return hints?.openWorldHint === false && (hints.readOnlyHint || hints.destructiveHint === false)
  }
  for (const name of ["task_request_input", "task_progress", "task_status"])
    expect(runsWithoutApproval(name), name).toBe(true)
  for (const name of ["delegate", "cancel_task", "task_answer", "download_task_attachment"])
    expect(runsWithoutApproval(name), name).toBeFalsy()
})

it.each([
  { name: "default automatic selection", providers: undefined, gateway: true, warning: true },
  { name: "explicit automatic selection", providers: "auto", gateway: true, warning: true },
  { name: "explicit Grok selection", providers: "grok-bot", gateway: true, warning: true },
  { name: "explicit coding selection", providers: "codex", gateway: true, warning: false },
  {
    name: "automatic selection without a gateway",
    providers: "auto",
    gateway: false,
    warning: false,
  },
])("checks an unavailable gateway with $name", async ({ providers, gateway, warning }) => {
  const directory = await temporary()
  vi.stubEnv("COHALL_CLIENT_TOKEN", undefined)
  vi.stubEnv("COHALL_DEVICE_TOKEN", undefined)
  vi.stubEnv("COHALL_TOKEN", undefined)
  vi.stubEnv("COHALL_DATA_DIR", directory)
  vi.stubEnv("COHALL_DEVICE_PROVIDERS", providers)
  vi.stubEnv("COHALL_GROK_GATEWAY", gateway ? join(directory, "missing-gateway.json") : undefined)
  const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
  await runCli("doctor", [])
  const report = z
    .object({ warnings: z.array(z.string()) })
    .parse(JSON.parse(String(output.mock.lastCall?.[0])))
  const gatewayWarning =
    "Configured Grok Bot gateway is unavailable: Cannot read Grok Bot gateway discovery; check its configured file and running gateway"

  expect(report.warnings.includes(gatewayWarning)).toBe(warning)
})

it.each(
  [200, 401, 403].flatMap((status) => [false, true].map((installed) => ({ status, installed }))),
)(
  "reports HTTP $status device health and a missing workspace with provider availability $installed",
  async ({ status, installed }) => {
    const directory = await temporary()
    vi.stubEnv("COHALL_CLIENT_TOKEN", undefined)
    vi.stubEnv("COHALL_RELAY_URL", undefined)
    vi.stubEnv("COHALL_DEVICE_PROVIDERS", "auto")
    vi.stubEnv("COHALL_GROK_GATEWAY", undefined)
    vi.spyOn(ProviderExecutables, "findExecutable").mockImplementation((command) =>
      installed && command === "codex" ? join(directory, "codex") : undefined,
    )
    const workspace = join(directory, "removed-workspace")
    await writeStoredConfiguration(
      StoredConfiguration.make({
        version: 1,
        relayUrl: "https://relay.example",
        deviceId: DeviceId.make(taskId),
        deviceName: "workstation",
        workspaces: [workspace],
        deviceToken: "revoked-device-secret",
      }),
    )
    vi.spyOn(transport, "send").mockImplementation(
      vi.fn<typeof transport.send>(async (input) => {
        const url = String(input)
        if (url.endsWith("/api/health")) return Response.json({ ok: true, version: "0.12.17" })
        if (url.endsWith("/api/device/credential"))
          return Response.json(status === 200 ? { ok: true } : { error: "Unauthorized" }, {
            status,
          })
        return new Response(null, { status: 404 })
      }),
    )
    const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
    await runCli("doctor", [])
    const report = String(output.mock.calls[0]?.[0])
    expect(JSON.parse(report)).toMatchObject({
      warnings: expect.arrayContaining([
        ...(status === 200
          ? ["Device status cannot be checked without a client credential"]
          : [
              "Device credential was rejected by the relay; pair this device again with a new pairing token",
            ]),
        `Workspace root ${workspace} does not exist`,
      ]),
    })
    expect(report.includes("No provider executable is installed or on PATH")).toBe(!installed)
    expect(report.includes("Device status cannot be checked")).toBe(status === 200)
    expect(report.includes("Device credential was rejected")).toBe(status !== 200)
  },
)

it.each(["registered", "new", "older relay"] as const)(
  "does not report another worker as healthy with a %s device credential",
  async (state) => {
    const directory = await temporary()
    const bound = "22222222-2222-4222-8222-222222222222"
    vi.stubEnv("COHALL_DEVICE_TOKEN", "test-device-token")
    vi.stubEnv("COHALL_DEVICE_ID", taskId)
    vi.stubEnv("COHALL_DEVICE_WORKSPACES_JSON", JSON.stringify([directory]))
    const diagnostics = await import("./mcp-diagnostics.ts")
    vi.spyOn(diagnostics, "checkMcp").mockResolvedValue({ status: "ok", tool_count: 1 })
    const worker = { id: taskId, name: "worker", version: "0.14.5", status: "online" }
    vi.spyOn(transport, "send").mockImplementation(
      vi.fn<typeof transport.send>(async (input) => {
        const url = String(input)
        if (url.endsWith("/api/health")) return Response.json({ ok: true, version: "0.16.5" })
        if (url.endsWith("/api/device/credential"))
          return Response.json({
            ok: true,
            ...(state === "new" ? { deviceId: bound } : {}),
            device: state === "registered" ? { ...worker, id: bound } : null,
          })
        return Response.json({ devices: [worker] })
      }),
    )
    const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
    await runCli("doctor", [])
    const report = String(output.mock.lastCall?.[0])
    expect(JSON.parse(report)).toMatchObject({
      device_status: "unknown",
      warnings: expect.arrayContaining([
        expect.stringContaining(state === "older relay" ? "not registered" : "COHALL_DEVICE_ID"),
      ]),
    })
    expect(report).not.toContain("device_version")
    for (const value of [bound, taskId, "test-device-token"]) expect(report).not.toContain(value)
  },
)

it.each([
  { paired: false, version: "0.16.5", needsList: false },
  { paired: true, version: "0.15.0", needsList: false },
  { paired: true, version: "0.14.9", needsList: true },
  { paired: false, version: "0.14.9", needsList: false },
])(
  "fetches only the pages needed for doctor on relay $version with paired=$paired",
  async ({ paired, version, needsList }) => {
    const directory = await temporary()
    vi.stubEnv("COHALL_DEVICE_TOKEN", paired ? "test-device-token" : undefined)
    vi.stubEnv("COHALL_DEVICE_ID", taskId)
    vi.stubEnv("COHALL_DEVICE_WORKSPACES_JSON", JSON.stringify([directory]))
    const diagnostics = await import("./mcp-diagnostics.ts")
    vi.spyOn(diagnostics, "checkMcp").mockResolvedValue({ status: "ok", tool_count: 1 })
    const worker = { id: taskId, name: "worker", version: "0.16.5", status: "online" }
    const first = { ...worker, id: "00000000-0000-4000-8000-000000000001", status: "offline" }
    const pages: Array<Record<string, string>> = []
    vi.spyOn(transport, "send").mockImplementation(
      vi.fn<typeof transport.send>(async (input) => {
        const url = new URL(String(input))
        if (url.pathname === "/api/health") return Response.json({ ok: true, version })
        if (url.pathname === "/api/device/credential")
          return Response.json(needsList ? { ok: true } : { ok: true, device: worker })
        pages.push(Object.fromEntries(url.searchParams))
        return url.searchParams.has("after")
          ? Response.json({ devices: [worker] })
          : Response.json({ devices: [first], nextCursor: first.id })
      }),
    )
    const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)

    await runCli("doctor", [])
    expect(JSON.parse(String(output.mock.lastCall?.[0]))).toMatchObject({
      client_authentication: { status: "ok" },
      device_status: paired ? "online" : "not configured",
    })
    expect(pages).toEqual(
      needsList
        ? [
            { view: "versions", large: "1" },
            { view: "versions", large: "1", after: first.id },
          ]
        : [{ view: "versions", limit: "1" }],
    )
  },
)

it("says when the relay last heard from an offline worker", async () => {
  vi.stubEnv("COHALL_DEVICE_TOKEN", "test-device-token")
  vi.stubEnv("COHALL_DEVICE_ID", taskId)
  vi.stubEnv("COHALL_DEVICE_WORKSPACES_JSON", JSON.stringify([await temporary()]))
  const diagnostics = await import("./mcp-diagnostics.ts")
  vi.spyOn(diagnostics, "checkMcp").mockResolvedValue({ status: "ok", tool_count: 1 })
  const lastSeenAt = "2027-01-02T00:43:02.000Z"
  const worker = { id: taskId, name: "worker", version: "0.18.0", status: "offline" }
  vi.spyOn(transport, "send").mockImplementation(
    vi.fn<typeof transport.send>(async (input) => {
      const { pathname } = new URL(String(input))
      if (pathname === "/api/health") return Response.json({ ok: true, version: "0.18.0" })
      if (pathname === "/api/device/credential")
        return Response.json({ ok: true, device: { ...worker, lastSeenAt } })
      return Response.json({ devices: [worker] })
    }),
  )
  const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
  await runCli("doctor", [])
  expect(JSON.parse(String(output.mock.lastCall?.[0]))).toMatchObject({
    device_status: "offline",
    warnings: expect.arrayContaining([
      expect.stringContaining(`last heard from it at ${lastSeenAt}`),
    ]),
  })
})

it("warns when the relay cannot verify the credential of an online device", async () => {
  const directory = await temporary()
  vi.stubEnv("COHALL_DEVICE_TOKEN", "test-device-token")
  vi.stubEnv("COHALL_DEVICE_ID", taskId)
  vi.stubEnv("COHALL_DEVICE_WORKSPACES_JSON", JSON.stringify([directory]))
  const diagnostics = await import("./mcp-diagnostics.ts")
  vi.spyOn(diagnostics, "checkMcp").mockResolvedValue({ status: "ok", tool_count: 1 })
  vi.spyOn(transport, "send").mockImplementation(
    vi.fn<typeof transport.send>(async (input) => {
      const url = String(input)
      if (url.endsWith("/api/health")) return Response.json({ ok: true, version: "0.16.5" })
      if (url.endsWith("/api/device/credential"))
        return Response.json({ error: "private upstream detail" }, { status: 503 })
      if (url.includes("limit=1")) {
        const id = "00000000-0000-4000-8000-000000000001"
        return Response.json({
          devices: [{ id, name: "other", version: "0.14.4", status: "offline" }],
          nextCursor: id,
        })
      }
      return Response.json({
        devices: [{ id: taskId, name: "worker", version: "0.14.5", status: "online" }],
      })
    }),
  )
  const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
  await runCli("doctor", [])
  const report = String(output.mock.lastCall?.[0])
  expect(JSON.parse(report)).toMatchObject({
    relay_version: "0.16.5",
    device_version: "0.14.5",
    client_authentication: { status: "ok" },
    device_status: "online",
    warnings: expect.arrayContaining([
      expect.stringContaining("verify the device credential (HTTP 503)"),
    ]),
  })
  expect(report).not.toContain("private upstream detail")
  expect(report).not.toContain("pair this device again")
})

it.each([undefined, "private proxy detail", "1.2.3+" + "x".repeat(200)])(
  "omits missing or unrecognized relay versions without probing the device credential (%#)",
  async (version) => {
    const directory = await temporary()
    vi.stubEnv("COHALL_DATA_DIR", directory)
    vi.stubEnv("COHALL_CLIENT_TOKEN", undefined)
    vi.stubEnv("COHALL_TOKEN", undefined)
    vi.stubEnv("COHALL_DEVICE_TOKEN", "test-device-token")
    const fetch = vi
      .fn<typeof transport.send>()
      .mockResolvedValue(Response.json({ ok: true, version }))
    vi.spyOn(transport, "send").mockImplementation(fetch)
    const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)

    await runCli("doctor", [])

    const report = String(output.mock.lastCall?.[0])
    expect(JSON.parse(report)).toMatchObject({ relay: "reachable" })
    expect(JSON.parse(report)).not.toHaveProperty("relay_version")
    if (version !== undefined) expect(report).not.toContain(version)
    expect(fetch).toHaveBeenCalledTimes(1)
  },
)

it.each([
  ["a login page", "<html>Sign in</html>"],
  ["an unhealthy relay", '{"ok":false,"version":"0.13.0"}'],
  ["no ok flag", '{"version":"0.13.0"}'],
  ["invalid UTF-8", Buffer.from('{"ok":true,"version":"0.13.0","note":"\xff"}', "latin1")],
  ["too much data", '{"ok":true,"version":"0.13.0"}' + " ".repeat(2 * 1024 * 1024)],
] as const)("skips authenticated checks when HTTP 200 contains %s", async (_, body) => {
  await temporary()
  vi.stubEnv("COHALL_DEVICE_TOKEN", "device-token")
  const diagnostics = await import("./mcp-diagnostics.ts")
  vi.spyOn(diagnostics, "checkMcp").mockResolvedValue({ status: "ok", tool_count: 1 })
  const fetch = vi.fn<typeof transport.send>().mockResolvedValue(new Response(body))
  vi.spyOn(transport, "send").mockImplementation(fetch)
  const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)

  await runCli("doctor", [])
  expect(JSON.parse(String(output.mock.lastCall?.[0]))).toMatchObject({
    relay: "unreachable",
    client_authentication: { status: "not checked" },
    warnings: expect.arrayContaining([expect.stringContaining("Invalid Cohall health response")]),
  })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).has("authorization")).toBe(false)
})

it.each([
  [
    "a refused connection",
    () => {
      throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 10.0.0.1:443") })
    },
    "Cannot reach the relay at https://relay.example: connect ECONNREFUSED 10.0.0.1:443",
  ],
  [
    "a proxy whose relay is down",
    () => new Response("private proxy detail", { status: 502 }),
    "https://relay.example answered the health check with HTTP 502. Check the relay address and any proxy.",
  ],
])("explains %s and says when a computer is not paired", async (_, answer, reason) => {
  const directory = await temporary()
  vi.stubEnv("COHALL_DATA_DIR", directory)
  vi.stubEnv("COHALL_RELAY_URL", "https://relay.example")
  for (const name of ["COHALL_CLIENT_TOKEN", "COHALL_TOKEN", "COHALL_DEVICE_TOKEN"])
    vi.stubEnv(name, undefined)
  vi.spyOn(transport, "send").mockImplementation(async () => answer())
  const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)

  await runCli("doctor", [])
  expect(JSON.parse(String(output.mock.lastCall?.[0]))).toMatchObject({
    relay: "unreachable",
    warnings: [
      "This computer is not paired with a relay. Run cohall onboard for the steps.",
      reason,
    ],
  })
})

it("checks the workspace roots the worker will actually use", async () => {
  const directory = await temporary()
  const stored = await storeWorkerConfiguration(directory)
  const [removedWorkspace] = stored.workspaces
  if (removedWorkspace === undefined) throw new Error("Missing test workspace")
  vi.stubEnv("COHALL_DEVICE_TOKEN", "test-device-token")
  vi.stubEnv("COHALL_DEVICE_WORKSPACES", removedWorkspace)
  vi.stubEnv("COHALL_DEVICE_WORKSPACES_JSON", JSON.stringify([directory]))
  vi.stubEnv("COHALL_CLIENT_TOKEN", undefined)
  vi.stubEnv("COHALL_DATA_DIR", directory)
  vi.stubEnv("COHALL_TOKEN", undefined)
  vi.spyOn(transport, "send").mockImplementation(
    vi.fn<typeof transport.send>().mockResolvedValue(Response.error()),
  )
  const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
  const worker = await Effect.runPromise(loadDeviceConfiguration)

  await runCli("doctor", [])
  const report = JSON.parse(String(output.mock.lastCall?.[0]))
  expect(report.workspaces).toEqual(worker.workspaces)
  expect(report.warnings).not.toContain(`Workspace root ${removedWorkspace} does not exist`)

  vi.stubEnv("COHALL_DEVICE_WORKSPACES_JSON", JSON.stringify(stored.workspaces))
  await runCli("doctor", [])
  expect(JSON.parse(String(output.mock.lastCall?.[0])).warnings).toEqual(
    expect.arrayContaining([expect.stringContaining(removedWorkspace)]),
  )
})

it("uses the local relay owner's credential for client diagnostics", async () => {
  const directory = await temporary()
  const ownerToken = "x".repeat(32)
  vi.stubEnv("COHALL_CLIENT_TOKEN", undefined)
  vi.stubEnv("COHALL_DATA_DIR", directory)
  vi.stubEnv("COHALL_TOKEN", undefined)
  await writeFile(join(directory, "owner-token"), `${ownerToken}\n`, { mode: 0o600 })
  const diagnostics = await import("./mcp-diagnostics.ts")
  const checkMcp = vi.spyOn(diagnostics, "checkMcp").mockResolvedValue({
    status: "ok",
    tool_count: 1,
  })
  const fetch = vi.fn<typeof transport.send>(async (input, options) => {
    if (String(input).endsWith("/api/health")) return Response.json({ ok: true })
    return new Headers(options?.headers).get("authorization") === `Bearer ${ownerToken}`
      ? Response.json({ devices: [] })
      : new Response(null, { status: 401 })
  })
  vi.spyOn(transport, "send").mockImplementation(fetch)
  const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)

  await runCli("doctor", [])
  const report = String(output.mock.lastCall?.[0])
  expect(JSON.parse(report)).toMatchObject({
    client_credential: true,
    client_authentication: { status: "ok" },
    mcp: { status: "ok" },
  })
  expect(report).not.toContain(ownerToken)
  expect(checkMcp).toHaveBeenCalledWith(expect.any(String), "http://127.0.0.1:1", ownerToken)
})

it("reads versions after losing the first connection and stops on rejection", async () => {
  await temporary()
  const fetch = vi
    .fn<typeof transport.send>()
    .mockRejectedValueOnce(new TypeError("connection reset"))
    .mockResolvedValueOnce(Response.json({ devices: [] }))
    .mockResolvedValueOnce(Response.json({ error: "Unauthorized" }, { status: 401 }))
  vi.spyOn(transport, "send").mockImplementation(fetch)
  const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)

  await runCli("versions", [])
  expect(JSON.parse(String(output.mock.lastCall?.[0]))).toMatchObject({ devices: [] })
  await expect(runCli("versions", [])).rejects.toMatchObject({ status: 401 })
  expect(fetch).toHaveBeenCalledTimes(3)
})

it.each([
  ["devices", () => [], () => Response.json({ devices: [] }), []],
  ["bots", () => [], () => Response.json({ devices: [] }), []],
  [
    "download",
    (directory: string) => [taskId, "report.txt", "--output", join(directory, "report.txt")],
    () => new Response("Ready"),
    { name: "report.txt", bytes: 5 },
  ],
])(
  "waits out a relay restart before %s reports a failure",
  async (command, args, reply, result) => {
    const directory = await temporary()
    const firstFailure = Promise.withResolvers<void>()
    const fetch = vi
      .fn<typeof transport.send>()
      .mockImplementationOnce(async () => {
        firstFailure.resolve()
        throw new TypeError("connection refused")
      })
      .mockResolvedValueOnce(Response.json({ error: "Starting" }, { status: 502 }))
      .mockImplementationOnce(async () => reply())
    vi.spyOn(transport, "send").mockImplementation(fetch)
    const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
    onTestFinished(() => void vi.useRealTimers())

    const running = runCli(command, args(directory))
    await firstFailure.promise
    await vi.advanceTimersByTimeAsync(3_000)
    await running
    expect(JSON.parse(String(output.mock.lastCall?.[0]))).toMatchObject(result)
    expect(fetch).toHaveBeenCalledTimes(3)
  },
)

it("prints one compact JSON snapshot when a device watch is redirected", async () => {
  await temporary()
  const overview = [{ name: "worker" }]
  const fetch = vi.fn<typeof transport.send>().mockResolvedValue(
    Response.json([
      {
        id: taskId,
        ...overview[0],
        status: "online",
        version: "test",
        lastSeenAt: "2026-10-08T00:00:00Z",
        queued: 0,
        active: 1,
        needsInput: 0,
        cancelling: 0,
      },
    ]),
  )
  vi.spyOn(transport, "send").mockImplementation(fetch)
  const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
  await runCli("devices", ["--watch"])
  expect(JSON.parse(String(output.mock.calls[0]?.[0]))).toMatchObject(overview)
  expect(String(output.mock.calls[0]?.[0])).not.toContain("\n")
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0]?.[0]).toBe("http://127.0.0.1:1/api/devices/overview?view=page")
  for (const args of [
    ["--interval", "5"],
    ["--watch", "--interval", "0"],
    ["--watch", "--interval", "1.5"],
  ])
    await expect(runCli("devices", args)).rejects.toThrow("--interval")
  expect(fetch).toHaveBeenCalledTimes(1)
})

it("stops an in-flight terminal watch and removes its signal handlers", async () => {
  await temporary()
  const stdout = process.stdout
  const descriptor = Object.getOwnPropertyDescriptor(stdout, "isTTY")
  const originalSigint = process.listeners("SIGINT")
  const originalSigterm = process.listeners("SIGTERM")
  const originalSigcont = process.listeners("SIGCONT")
  const started = Promise.withResolvers<void>()
  let aborted = false
  vi.spyOn(stdout, "write").mockImplementation(() => true)
  vi.spyOn(transport, "send").mockImplementation(
    vi.fn<typeof transport.send>().mockImplementation((_url, init) => {
      const signal = init?.signal
      if (signal === undefined || signal === null) throw new Error("Expected a cancellable request")
      started.resolve()
      return new Promise((_resolve, reject) => {
        signal.addEventListener(
          "abort",
          () => {
            aborted = true
            reject(new DOMException("Stopped", "AbortError"))
          },
          { once: true },
        )
      })
    }),
  )
  Object.defineProperty(stdout, "isTTY", { configurable: true, value: true })
  let stop: (typeof originalSigterm)[number] | undefined
  try {
    const running = runCli("devices", ["--watch"])
    await started.promise
    stop = process.listeners("SIGTERM").find((listener) => !originalSigterm.includes(listener))
    if (stop === undefined) throw new Error("Expected watch shutdown handler")
    stop("SIGTERM")
    await running
    expect(aborted).toBe(true)
    expect(process.listeners("SIGINT")).toEqual(originalSigint)
    expect(process.listeners("SIGTERM")).toEqual(originalSigterm)
    expect(process.listeners("SIGCONT")).toEqual(originalSigcont)
  } finally {
    stop?.("SIGTERM")
    if (descriptor === undefined) Reflect.deleteProperty(stdout, "isTTY")
    else Object.defineProperty(stdout, "isTTY", descriptor)
  }
})

it.each(["init", "join"] as const)(
  "requires a relay for a fresh %s before reading its token",
  async (command) => {
    const directory = await temporary()
    const path = join(directory, "token.txt")
    await writeFile(path, "pairing-secret")
    const open = vi.spyOn(Filesystem, "open")
    syncBuiltinESMExports()
    const fetch = vi.fn<typeof transport.send>().mockRejectedValue(new Error("Pairing started"))
    vi.spyOn(transport, "send").mockImplementation(fetch)
    await expect(runCli(command, ["--client-only", "--token-file", path])).rejects.toThrow(
      "Relay URL is required",
    )
    expect(fetch).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalledWith(path, "r")
  },
)

it.each(["init", "join"] as const)(
  "rejects invalid providers for %s before reading its token",
  async (command) => {
    const directory = await temporary()
    const path = join(directory, "token.txt")
    await writeFile(path, "pairing-secret")
    const open = vi.spyOn(Filesystem, "open")
    syncBuiltinESMExports()
    const fetch = vi.fn<typeof transport.send>().mockRejectedValue(new Error("Pairing started"))
    vi.spyOn(transport, "send").mockImplementation(fetch)
    await expect(
      runCli(command, [
        "--client-only",
        "--relay",
        "https://relay.example",
        "--providers",
        "not-a-provider",
        "--token-file",
        path,
      ]),
    ).rejects.toThrow("not-a-provider")
    expect(open).not.toHaveBeenCalledWith(path, "r")
    expect(fetch).not.toHaveBeenCalled()
  },
)

it.skipIf(process.platform === "win32").each(["init", "join"] as const)(
  "does not exchange the %s token if the selected profile changes while reading stdin",
  async (command) => {
    const directory = await temporary()
    const path = join(directory, "config.json")
    const original = await storeWorkerConfiguration(directory)
    const other = { ...original, deviceToken: "other-worker" }
    await Filesystem.rename(path, join(directory, "first.json"))
    await writeFile(join(directory, "other.json"), JSON.stringify(other))
    await Filesystem.symlink("first.json", path)
    const fetch = vi.fn<typeof transport.send>().mockRejectedValue(new Error("Unexpected exchange"))
    vi.spyOn(transport, "send").mockImplementation(fetch)
    vi.spyOn(process.stdin, Symbol.asyncIterator).mockImplementation(async function* () {
      await rm(path)
      await Filesystem.symlink("other.json", path)
      yield Buffer.from("pairing-token\n")
      return undefined
    })
    await expect(
      runCli(command, ["--client-only", "--relay", "https://new.example"]),
    ).rejects.toThrow("configuration changed")
    expect(fetch).not.toHaveBeenCalled()
    expect(await readStoredConfiguration()).toEqual(other)
  },
)

it("prompts for a hidden join token in a terminal and submits it on Enter", async () => {
  await temporary()
  const exchanged = vi.fn()
  vi.spyOn(transport, "send").mockImplementation(async (url: string, init: RequestInit) => {
    if (url.endsWith("/api/health")) return Response.json({ ok: true })
    exchanged(JSON.parse(String(init.body)))
    return Response.json({ error: "Pairing credential is invalid" }, { status: 401 })
  })
  const terminal = Object.assign(new PassThrough(), { isTTY: true })
  vi.spyOn(process, "stdin", "get").mockReturnValue(terminal as unknown as typeof process.stdin)
  vi.spyOn(process, "stderr", "get").mockReturnValue(
    Object.assign(new PassThrough(), { isTTY: true }) as unknown as typeof process.stderr,
  )
  const joining = runCli("join", ["--client-only", "--relay", "https://relay.example"])
  await vi.waitFor(() => expect(String(process.stderr.read())).toContain("Pairing token: "))
  terminal.write("pairing-secret\r")
  await expect(joining).rejects.toThrow("Pairing credential is invalid")
  expect(exchanged).toHaveBeenCalledWith({ token: "pairing-secret", mode: "client-only" })
  expect(String(process.stderr.read())).not.toContain("pairing-secret")
})

it("validates the device name and workspace before reading a join token", async () => {
  const directory = await temporary()
  const profile = join(directory, "profile")
  vi.stubEnv("COHALL_CONFIG", join(profile, "config.json"))
  const path = join(directory, "token.txt")
  await writeFile(path, "pairing-secret")
  const open = vi.spyOn(Filesystem, "open")
  syncBuiltinESMExports()
  const args = ["--relay", "https://relay.example", "--token-file", path]
  await expect(runCli("join", args)).rejects.toThrow("At least one --workspace is required")
  await expect(
    runCli("join", [...args, "--workspace", directory, "--name", "n".repeat(129)]),
  ).rejects.toThrow("128")
  expect(open).not.toHaveBeenCalledWith(path, "r")
  await expect(Filesystem.stat(profile)).rejects.toMatchObject({ code: "ENOENT" })
})

it("rejects malformed timeouts and conflicting targets before looking up a bot", async () => {
  await temporary()
  const calls = vi.fn<typeof fetch>()
  vi.spyOn(transport, "send").mockImplementation(calls)
  for (const command of ["send", "delegate"]) {
    for (const flags of [[], ["--no-wait"]]) {
      await expect(
        runCli(command, ["--target", "@Research", "Hello", "--timeout", "oops", ...flags]),
      ).rejects.toThrow("--timeout must be an integer between 5 and 86400")
    }
  }
  await expect(
    runCli("send", ["@Research", "--target", "@Writer", "Hello", "--no-wait"]),
  ).rejects.toThrow("either a positional target or --target")
  expect(calls).not.toHaveBeenCalled()
})

it.each([
  ["send", [`@${taskId}`, "Delete the build folder"], "Delete the build folder"],
  ["delegate", [`@${taskId}`, "Delete the build folder"], "Delete the build folder"],
  ["delegate", ["--target", taskId, "@README.md fix the typos"], "@README.md fix the typos"],
])("sends %s %j to the named computer", async (command, args, prompt) => {
  await temporary()
  const submitted: Array<unknown> = []
  vi.spyOn(transport, "send").mockImplementation(async (_, init) => {
    if (init.method === "POST") submitted.push(JSON.parse(init.body ?? ""))
    return Response.json({ error: "Submitted" }, { status: 400 })
  })
  await expect(runCli(command, [...args, "--no-wait"])).rejects.toThrow("Submitted")
  expect(submitted).toEqual([expect.objectContaining({ targetDeviceId: taskId, prompt })])
})

it.each(["send", "delegate"])(
  "does not let another computer run %s when its target is missing the @",
  async (command) => {
    await temporary()
    const devices = [
      {
        id: taskId,
        name: "Server",
        hostname: "server.local",
        status: "online",
        bots: [{ id: "research", name: "Research" }],
      },
    ]
    const submitted: Array<unknown> = []
    vi.spyOn(transport, "send").mockImplementation(async (_, init) => {
      if (init.method !== "POST") return Response.json({ devices })
      submitted.push(JSON.parse(init.body ?? ""))
      return Response.json({ error: "Submitted" }, { status: 400 })
    })

    for (const name of ["server", "server.local", "research", taskId])
      await expect(runCli(command, [name, "Delete the build folder", "--no-wait"])).rejects.toThrow(
        `write "@${name}"`,
      )
    expect(submitted).toEqual([])

    for (const words of [["Restart", "the", "server"], ["server is down, find out why"]])
      await expect(runCli(command, [...words, "--no-wait"])).rejects.toThrow("Submitted")
    expect(submitted).toEqual([
      expect.objectContaining({ prompt: "Restart the server" }),
      expect.objectContaining({ prompt: "server is down, find out why" }),
    ])
  },
)

it("rejects invalid numeric waits before submitting either task command", async () => {
  await temporary()
  const calls = vi.fn<typeof fetch>()
  vi.spyOn(transport, "send").mockImplementation(calls)
  await FastCheck.assert(
    FastCheck.asyncProperty(
      FastCheck.constantFrom("send", "delegate"),
      FastCheck.boolean(),
      FastCheck.oneof(
        FastCheck.integer({ max: 4 }),
        FastCheck.integer({ min: 86_401 }),
        FastCheck.integer({ min: 5, max: 86_399 }).map((n) => n + 0.5),
      ),
      async (command, wait, seconds) => {
        await expect(
          runCli(command, [
            "--target",
            taskId,
            `--timeout=${seconds}`,
            ...(wait ? [] : ["--no-wait"]),
            "hello",
          ]),
        ).rejects.toThrow("--timeout must be an integer")
        expect(calls).not.toHaveBeenCalled()
      },
    ),
    { seed: 70, numRuns: 40 },
  )
})

it("validates send and delegate arguments locally before probing unmarked targets over the network", async () => {
  await temporary()
  const calls = vi.fn<typeof transport.send>().mockRejectedValue(new Error("Unexpected network"))
  vi.spyOn(transport, "send").mockImplementation(calls)
  for (const args of [
    ["server", "run tests", "--provider", "bogus"],
    ["server", "run tests", "--deadline", "not-a-timestamp"],
    ["server", "run tests", "--thread", "not-a-uuid"],
    ["server", "run tests", "--prompt", "duplicate"],
  ]) {
    await expect(runCli("send", args)).rejects.toThrow()
  }
  expect(calls).not.toHaveBeenCalled()
})

const terminalOutput = (stdout: boolean, stderr: boolean) => {
  for (const [stream, isTTY] of [
    [process.stdout, stdout],
    [process.stderr, stderr],
  ] as const) {
    const descriptor = Object.getOwnPropertyDescriptor(stream, "isTTY")
    Object.defineProperty(stream, "isTTY", { configurable: true, value: isTTY })
    onTestFinished(() => {
      if (descriptor) Object.defineProperty(stream, "isTTY", descriptor)
      else Reflect.deleteProperty(stream, "isTTY")
    })
  }
  return vi.spyOn(console, "error").mockImplementation(() => undefined)
}

it.each([
  { stdout: true, stderr: true, delegated: false, visible: true },
  { stdout: false, stderr: true, delegated: false, visible: false },
  { stdout: true, stderr: false, delegated: false, visible: false },
  { stdout: true, stderr: true, delegated: true, visible: false },
])(
  "shows download retries only in a local terminal (stdout=$stdout, stderr=$stderr, delegated=$delegated)",
  async ({ stdout, stderr, delegated, visible }) => {
    vi.stubEnv("COHALL_PROVIDER", delegated ? "codex" : undefined)
    const hint = terminalOutput(stdout, stderr)
    vi.spyOn(Upgrade, "upgrade").mockImplementationOnce(async ({ onDownloadRetry }) => {
      onDownloadRetry?.("1.2.4", 15_000)
      throw new Error("Download interrupted")
    })
    await expect(runCli("upgrade", ["--to", "1.2.4"])).rejects.toThrow("Download interrupted")
    if (visible) {
      expect(hint).toHaveBeenCalledWith("Cohall 1.2.4 download unavailable. Retrying in 15s.")
    } else expect(hint).not.toHaveBeenCalled()
  },
)

it.each([
  { stdout: true, stderr: true },
  { stdout: false, stderr: true },
  { stdout: true, stderr: false },
])(
  "shows the wait command only in a terminal (stdout=$stdout, stderr=$stderr)",
  async ({ stdout, stderr }) => {
    await temporary()
    const hint = terminalOutput(stdout, stderr)
    const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
    const queued = {
      id: taskId,
      threadId: crypto.randomUUID(),
      targetDeviceId: crypto.randomUUID(),
      provider: "codex",
      status: "queued",
    }
    const poll = vi.fn(async () => Response.json({ error: "Wait interrupted" }, { status: 400 }))
    const sigint = process.listeners("SIGINT")
    const sigterm = process.listeners("SIGTERM")
    vi.spyOn(transport, "send").mockImplementation(
      vi
        .fn<typeof transport.send>()
        .mockResolvedValueOnce(Response.json(queued))
        .mockImplementation(poll),
    )
    await expect(runCli("send", [`@${queued.targetDeviceId}`, "Inspect"])).rejects.toThrow(
      new RegExp(`Wait interrupted.*cohall wait ${taskId}`, "s"),
    )
    expect(process.listeners("SIGINT")).toEqual(sigint)
    expect(process.listeners("SIGTERM")).toEqual(sigterm)
    expect(output).not.toHaveBeenCalled()
    if (stdout && stderr) {
      expect(hint).toHaveBeenCalledWith(expect.stringContaining(`cohall wait ${taskId}`))
      expect(hint).toHaveBeenCalledBefore(poll)
    } else expect(hint).not.toHaveBeenCalled()
  },
)

it("only warns about a failed held poll if the immediate status check also fails", async () => {
  await temporary()
  const hint = terminalOutput(true, true)
  const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
  const task = {
    id: taskId,
    threadId: crypto.randomUUID(),
    targetDeviceId: crypto.randomUUID(),
    provider: "codex",
    status: "running",
  }
  const outage = () => Response.json({ error: "Proxy timeout" }, { status: 502 })
  const firstRetry = Promise.withResolvers<void>()
  vi.spyOn(transport, "send")
    .mockResolvedValueOnce(Response.json(task))
    .mockResolvedValueOnce(outage())
    .mockImplementationOnce(async () => {
      firstRetry.resolve()
      return Response.json(task)
    })
    .mockResolvedValueOnce(outage())
    .mockResolvedValueOnce(outage())
    .mockResolvedValueOnce(Response.json({ ...task, status: "completed", inboxPending: false }))
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
  try {
    const waiting = runCli("wait", [taskId])
    await firstRetry.promise
    await vi.advanceTimersByTimeAsync(750)
    expect(hint).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_500)
    await waiting
    expect(hint).toHaveBeenCalledExactlyOnceWith("Cannot reach the relay. Retrying.")
    expect(output).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})

it("requires a value before the positional argument separator", async () => {
  await expect(runCli("delegate", ["--prompt", "--", "literal"])).rejects.toThrow(
    "--prompt requires a value",
  )
})

it.each(["send", "delegate"])(
  "submits %s with zero or one workspace and rejects every duplicate before submission",
  async (command) => {
    await temporary()
    const fetch = vi.fn<typeof transport.send>(async () =>
      Response.json({ error: "Submitted" }, { status: 400 }),
    )
    vi.spyOn(transport, "send").mockImplementation(fetch)
    await FastCheck.assert(
      FastCheck.asyncProperty(
        FastCheck.array(
          FastCheck.tuple(FastCheck.boolean(), FastCheck.constantFrom("repo-a", "repo-b")),
          { maxLength: 5 },
        ),
        async (workspaces) => {
          fetch.mockClear()
          const flags = workspaces.flatMap(([joined, path]) =>
            joined ? [`--workspace=${path}`] : ["--workspace", path],
          )
          const submission = runCli(command, [
            "--target",
            taskId,
            "--no-wait",
            ...flags,
            "Review the repository",
          ])
          const valid = workspaces.length <= 1
          await expect(submission).rejects.toThrow(
            valid ? "Submitted" : "--workspace may only be specified once",
          )
          expect(fetch).toHaveBeenCalledTimes(valid ? 1 : 0)
        },
      ),
      { seed: 314, numRuns: 30 },
    )
  },
)

it.each([true, false])(
  "repairs missing workspace settings only for client-only=%s",
  async (clientOnly) => {
    const directory = await temporary()
    const configuration = await storeWorkerConfiguration(directory)
    const fetch = vi.fn<typeof transport.send>().mockRejectedValue(new Error("Unexpected pairing"))
    vi.spyOn(transport, "send").mockImplementation(fetch)
    vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
    if (clientOnly) {
      await runCli("init", ["--client-only"])
      expect(await readStoredConfiguration()).toEqual(configuration)
      expect(
        await Filesystem.readFile(
          join(directory, ".agents", "skills", "cohall", "SKILL.md"),
          "utf8",
        ),
      ).toBe("test skill")
    } else {
      await expect(runCli("init", [])).rejects.toThrow(
        "Workspace roots must be existing directories",
      )
    }
    expect(fetch).not.toHaveBeenCalled()
  },
)

it("preserves local skill edits on setup and refresh until a target is explicitly replaced", async () => {
  const home = await temporary()
  await storeWorkerConfiguration(home)
  const log = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
  const directory = join(home, ".agents", "skills", "cohall")
  const path = join(directory, "SKILL.md")
  await Filesystem.mkdir(directory, { recursive: true })
  await writeFile(path, "local edit")
  await runCli("init", ["--client-only"])
  expect(JSON.parse(String(log.mock.lastCall?.[0]))).toMatchObject({
    initialized: true,
    skipped_skills: [{ path, reason: expect.stringContaining("agents --replace") }],
  })
  expect(await Filesystem.readFile(path, "utf8")).toBe("local edit")
  await runGuide("skill", ["install", "all"])
  expect(await Filesystem.readFile(path, "utf8")).toBe("local edit")
  await runGuide("skill", ["install", "agents", "--replace"])
  expect(await Filesystem.readFile(path, "utf8")).toBe("test skill")
  await expect(runCli("init", ["--replace"])).rejects.toThrow("--replace")
})

it("leaves shared skill directories and linked files alone even with --replace", async () => {
  const home = await temporary()
  const log = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
  const shared = join(home, "shared")
  const original = join(shared, "SKILL.md")
  const other = join(home, "other.md")
  const agents = join(home, ".agents", "skills")
  const claude = join(home, ".claude", "skills", "cohall")
  await Filesystem.mkdir(shared)
  await writeFile(original, "shared instructions")
  await writeFile(other, "shared file")
  await Filesystem.mkdir(agents, { recursive: true })
  await Filesystem.mkdir(claude, { recursive: true })
  await Filesystem.symlink(shared, join(agents, "cohall"), "junction")
  await Filesystem.link(other, join(claude, "SKILL.md"))
  await runGuide("skill", ["install", "all", "--replace"])
  expect(await Filesystem.readFile(original, "utf8")).toBe("shared instructions")
  expect(await Filesystem.readFile(join(claude, "SKILL.md"), "utf8")).toBe("shared file")
  const result = JSON.parse(String(log.mock.lastCall?.[0]))
  expect(result.installed).toEqual([
    join(home, ".config", "opencode", "skills", "cohall", "SKILL.md"),
  ])
  expect(result.skipped_skills).toHaveLength(2)
  expect(await standardSkills()).toEqual(["opencode"])
  await writeFile(result.installed[0], "edited here")
  expect(await standardSkills()).toEqual([])
})

it("finishes setup when one agent cannot install its skill", async () => {
  const home = await temporary()
  const config = await storeWorkerConfiguration(home)
  await writeFile(join(home, ".claude"), "not a directory")
  const log = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
  await runCli("init", ["--client-only"])
  expect(JSON.parse(String(log.mock.lastCall?.[0]))).toMatchObject({
    initialized: true,
    skipped_skills: [{ path: join(home, ".claude", "skills", "cohall", "SKILL.md") }],
    skills: [
      join(home, ".agents", "skills", "cohall", "SKILL.md"),
      join(home, ".config", "opencode", "skills", "cohall", "SKILL.md"),
    ],
  })
  expect(await readStoredConfiguration()).toEqual(config)
})

it("does not install a service for a computer that is not paired", async () => {
  await temporary()
  await expect(runCli("service", ["install"])).rejects.toThrow("No device credential")
})

it("requires a workspace for a new device set up without a terminal", async () => {
  await temporary()
  await expect(runCli("init", ["--relay", "https://relay.example"])).rejects.toThrow(
    "At least one --workspace is required to set up a device without a terminal",
  )
  expect(await readStoredConfiguration()).toBeUndefined()
})

it.each(["init", "join"] as const)(
  "exchanges an explicit %s token file while keeping worker credentials and unused roots",
  async (command) => {
    const directory = await temporary()
    const configuration = await storeWorkerConfiguration(directory)
    const path = join(directory, "token.txt")
    await writeFile(path, "new-pairing-token")
    const timestamp = "2026-10-04T12:00:00.000Z"
    const fetch = vi.fn<typeof transport.send>().mockResolvedValue(
      new Response(
        JSON.stringify({
          credentials: [
            {
              token: "new-client-secret",
              session: {
                id: taskId,
                label: "New client",
                role: "client",
                createdAt: timestamp,
                expiresAt: timestamp,
                lastSeenAt: timestamp,
              },
            },
          ],
        }),
      ),
    )
    vi.spyOn(transport, "send").mockImplementation(async (url, init) =>
      url.endsWith("/api/health") ? Response.json({ ok: true }) : fetch(url, init),
    )
    vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
    await runCli(command, ["--client-only", "--token-file", path])
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledWith(
      "https://relay.example/api/auth/pair",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ token: "new-pairing-token", mode: "client-only" }),
      }),
    )
    expect(await readStoredConfiguration()).toMatchObject({
      clientToken: "new-client-secret",
      deviceToken: configuration.deviceToken,
      workspaces: configuration.workspaces,
      providers: configuration.providers,
    })
  },
)

it("validates explicit client-only join workspace changes before pairing", async () => {
  const directory = await temporary()
  const configuration = await storeWorkerConfiguration(directory)
  const path = join(directory, "token.txt")
  await writeFile(path, "pairing-secret")
  const fetch = vi.fn<typeof transport.send>().mockRejectedValue(new Error("Pairing started"))
  vi.spyOn(transport, "send").mockImplementation(fetch)
  await expect(
    runCli("join", [
      "--client-only",
      "--workspace",
      join(directory, "new-missing-workspace"),
      "--token-file",
      path,
    ]),
  ).rejects.toThrow("Workspace roots must be existing directories")
  expect(fetch).not.toHaveBeenCalled()
  expect(await readStoredConfiguration()).toEqual(configuration)
})

it("rejects a client-only device service before changing configuration", async () => {
  const directory = await temporary()
  const path = join(directory, "token.txt")
  await writeFile(path, "pairing-secret")
  const fetch = vi.fn<typeof transport.send>().mockRejectedValue(new Error("Pairing started"))
  vi.spyOn(transport, "send").mockImplementation(fetch)
  await expect(
    runCli("init", [
      "--relay",
      "https://relay.example",
      "--client-only",
      "--service",
      "--token-file",
      path,
    ]),
  ).rejects.toThrow("A client-only setup cannot install a device service")
  expect(fetch).not.toHaveBeenCalled()
  await expect(Filesystem.access(join(directory, "config.json"))).rejects.toThrow()
})

it("refuses to issue a broader pairing when a relay does not support restrictions", async () => {
  await temporary()
  vi.stubEnv("COHALL_TOKEN", "test-owner-token".padEnd(64, "0"))
  const fetch = vi
    .fn<typeof transport.send>()
    .mockResolvedValue(new Response("{}", { status: 404 }))
  vi.spyOn(transport, "send").mockImplementation(fetch)
  await expect(runCli("pair", ["--worker-only", "--restricted"])).rejects.toThrow("--worker-only")
  await expect(runCli("pair", ["--allow-device", "worker-name"])).rejects.toThrow("device ID")
  const id = "11111111-1111-4111-8111-111111111111"
  await expect(runCli("pair", ["--allow-device", id])).rejects.toThrow("Upgrade the relay")
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(String(fetch.mock.calls[0]?.[0])).toContain("/api/auth/pairings/restricted")
})

it.each([false, true])(
  "returns a secret-free pairing brief for client-only=%s",
  async (clientOnly) => {
    await temporary()
    vi.stubEnv("COHALL_TOKEN", "test-owner-token".padEnd(64, "0"))
    const token = "private-one-time-pairing-token"
    const fetch = vi.fn<typeof transport.send>().mockResolvedValue(
      new Response(JSON.stringify({ token, expiresAt: "2026-10-04T19:00:00.000Z" }), {
        headers: { "content-type": "application/json" },
      }),
    )
    vi.spyOn(transport, "send").mockImplementation(fetch)
    const output = vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
    await runCli("pair", clientOnly ? ["--client-only"] : [])
    const report = z
      .object({
        pairing_token: z.string(),
        roles: z.array(z.enum(["client", "device"])),
        join_instructions: z.string(),
      })
      .parse(JSON.parse(String(output.mock.calls[0]?.[0])))
    expect(report.pairing_token).toBe(token)
    expect(report.roles).toEqual(clientOnly ? ["client"] : ["client", "device"])
    expect(report.join_instructions).toContain("http://127.0.0.1:1")
    expect(report.join_instructions).toContain(
      clientOnly ? "init --client-only" : "a worker and client",
    )
    expect(report.join_instructions).not.toContain(token)
  },
)

it.each([
  {
    command: "join",
    arguments: ["--relay", "https://relay.example", "--client-only", "--token-file"],
    grown: `${" ".repeat(1024)}fake-token`,
    error: "Pairing token file exceeds 512 bytes",
  },
  {
    command: "delegate",
    arguments: ["--prompt-file"],
    grown: "é".repeat(100_000),
    error: "prompt file exceeds 128 KiB",
  },
  {
    command: "delegate",
    arguments: ["A prompt", "--context-file"],
    grown: "é".repeat(100_000),
    error: "context file exceeds 128 KiB",
  },
  {
    command: "reply",
    arguments: [taskId, "--message-file"],
    grown: "x".repeat(524_289),
    error: "message file exceeds 512 KiB",
  },
])("bounds $command input on Windows and Unix when its file grows after stat", async (test) => {
  const directory = await temporary()
  const path = join(directory, "input.txt")
  await writeFile(path, "small")
  const metadata = await Filesystem.stat(path)
  const originalStat = Filesystem.stat
  vi.spyOn(Filesystem, "stat").mockImplementation(async (file) => {
    if (file !== path) return originalStat(file)
    await writeFile(path, test.grown)
    return metadata
  })
  syncBuiltinESMExports()
  const fetch = vi.fn<typeof transport.send>().mockRejectedValue(new Error("Input reached relay"))
  vi.spyOn(transport, "send").mockImplementation(fetch)
  const reply = vi.spyOn(BotReplies, "writeBotReply").mockResolvedValue(undefined)
  const handles = trackInputHandles(path)

  await expect(runCli(test.command, [...test.arguments, path])).rejects.toThrow(test.error)
  expect(fetch).not.toHaveBeenCalled()
  expect(reply).not.toHaveBeenCalled()
  expect(handles).toHaveLength(1)
  expect(handles[0]?.fd).toBe(-1)
})

it("accepts option values that begin with a dash but not a missing value", async () => {
  await temporary()
  const reply = vi.spyOn(BotReplies, "writeBotReply").mockResolvedValue(undefined)
  vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)

  await runCli("reply", [taskId, "--message", "- Tests pass\n- Ready to merge"])
  expect(reply).toHaveBeenCalledWith(
    taskId,
    { result: "- Tests pass\n- Ready to merge" },
    undefined,
  )
  await expect(runCli("reply", [taskId, "--message", "--error", "failed"])).rejects.toThrow(
    "--message requires a value",
  )
})

it("sends command-like text literally across positional, short and long prompt forms", async () => {
  await temporary()
  const fetch = vi.fn<typeof transport.send>(async () =>
    Response.json({ error: "Task submitted" }, { status: 400 }),
  )
  vi.spyOn(transport, "send").mockImplementation(fetch)
  await FastCheck.assert(
    FastCheck.asyncProperty(
      FastCheck.constantFrom("delegate", "send"),
      FastCheck.constantFrom("- ", "-- ", "- [ ] ", "- 日本語=", "- help\n"),
      FastCheck.string(),
      async (command, prefix, text) => {
        const prompt = prefix + text
        for (const args of [[prompt], ["--", prompt], ["-p", prompt], [`--prompt=${prompt}`]]) {
          fetch.mockClear()
          await expect(runCli(command, ["--target", taskId, "--no-wait", ...args])).rejects.toThrow(
            "Task submitted",
          )
          expect(fetch).toHaveBeenCalledOnce()
          expect(JSON.parse(String(fetch.mock.lastCall?.[1]?.body))).toMatchObject({ prompt })
        }
      },
    ),
    { seed: 253334, numRuns: 35 },
  )
  await expect(runCli("delegate", ["--promtp", "text"])).rejects.toThrow("Unknown option: --promtp")
})

it("reports unknown options without echoing inline values", async () => {
  await expect(runCli("join", ["--token=private-value"])).rejects.toThrow(
    new Error("Provide the pairing token on stdin or with --token-file, never as an argument"),
  )
  await expect(runCli("send", ["--promtp=private text"])).rejects.toThrow(
    new Error("Unknown option: --promtp"),
  )
  await expect(runCli("--token=private-value", [])).rejects.toThrow(
    new Error("Unknown Cohall command: --token. Run cohall --help for the list."),
  )
})

it("names a mistyped command on a machine without client access", async () => {
  const directory = await temporary()
  vi.stubEnv("COHALL_CLIENT_TOKEN", undefined)
  vi.stubEnv("COHALL_DATA_DIR", directory)
  await expect(runCli("stauts", [taskId])).rejects.toThrow("Unknown Cohall command: stauts")
})

it("names the missing answer before contacting the relay", async () => {
  await temporary()
  const fetch = vi.fn<typeof transport.send>()
  vi.spyOn(transport, "send").mockImplementation(fetch)
  await expect(runCli("answer", [taskId, "--request-id", taskId])).rejects.toThrow(
    "--message or --message-file is required",
  )
  expect(fetch).not.toHaveBeenCalled()
})

it("reads a single UTF-8 stream for prompts, context and answers and preserves -- literals", async () => {
  await temporary()
  const text = "Review 東京\n--provider codex\n"
  const bytes = Buffer.from(text)
  const stdin = vi
    .spyOn(process.stdin, Symbol.asyncIterator)
    .mockImplementation(async function* () {
      yield bytes.subarray(0, 8)
      yield bytes.subarray(8)
      return undefined
    })
  const fetch = vi.fn<typeof transport.send>(async () =>
    Response.json({ error: "Submitted" }, { status: 400 }),
  )
  vi.spyOn(transport, "send").mockImplementation(fetch)
  const submit = async (command: string, args: string[]) => {
    await expect(runCli(command, args)).rejects.toThrow("Submitted")
    return JSON.parse(String(fetch.mock.lastCall?.[1]?.body))
  }
  const target = [`@${taskId}`, "--no-wait"]
  expect(await submit("send", [...target, "-"])).toMatchObject({
    prompt: text,
    targetDeviceId: taskId,
  })
  expect(await submit("delegate", ["--prompt-file=-"])).toMatchObject({ prompt: text })
  expect(await submit("send", [...target, "Review", "--context-file", "-"])).toMatchObject({
    prompt: "Review",
    context: text,
  })
  expect(await submit("answer", [taskId, "--request-id", taskId, "--message-file", "-"])).toEqual({
    requestId: taskId,
    answer: text,
  })
  expect(await submit("send", [...target, "--", "-"])).toMatchObject({ prompt: "-" })
  expect(stdin).toHaveBeenCalledTimes(4)
})

it("rejects conflicting or invalid arguments before consuming a pipe", async () => {
  await temporary()
  const stdin = vi.spyOn(process.stdin, Symbol.asyncIterator).mockImplementation(() => {
    throw new Error("Unexpected read")
  })
  await expect(runCli("send", ["-", "--context-file", "-"])).rejects.toThrow("stdin")
  await expect(runCli("delegate", ["--prompt-file", "-", "-c", "-"])).rejects.toThrow("stdin")
  await expect(runCli("send", ["hello", "--prompt", "-"])).rejects.toThrow("positional prompt")
  await expect(runCli("delegate", ["-", "--context", "a", "--context-file", "b"])).rejects.toThrow(
    "--context-file",
  )
  await expect(runCli("send", ["-", "--provider", "unknown"])).rejects.toThrow()
  await expect(
    runCli("answer", [taskId, "--request-id", "invalid", "--message", "-"]),
  ).rejects.toThrow("Invalid --request-id: Expected a UUID v4")
  await expect(runCli("wait", ["last"])).rejects.toThrow("Invalid task id: Expected a UUID v4")
  expect(stdin).not.toHaveBeenCalled()
})

it("rejects a truncated UTF-8 prompt before sending any work", async () => {
  const directory = await temporary()
  const path = join(directory, "prompt.txt")
  await writeFile(path, Buffer.from("Translate 東京").subarray(0, -1))
  const fetch = vi
    .fn<typeof transport.send>()
    .mockResolvedValue(new Response(null, { status: 400 }))
  vi.spyOn(transport, "send").mockImplementation(fetch)
  await expect(runCli("send", ["--prompt-file", path])).rejects.toThrow(
    new Error("prompt file must contain valid UTF-8 text"),
  )
  expect(fetch).not.toHaveBeenCalled()
})

it("preserves UTF-8 short reads and closes the input file on Windows and Unix", async () => {
  const directory = await temporary()
  const path = join(directory, "message.txt")
  const message = "\uFEFFA reply with é, 日本語 and a literal \uFFFD"
  await writeFile(path, message)
  const handle = await open(path)
  const prototype = Object.getPrototypeOf(handle) as Pick<FileHandle, "read">
  await handle.close()
  const originalRead = prototype.read
  const read = vi.spyOn(prototype, "read").mockImplementation(function (this: FileHandle, options) {
    return originalRead.call(this, { ...options, length: Math.min(options?.length ?? 2, 2) })
  })
  const reply = vi.spyOn(BotReplies, "writeBotReply").mockResolvedValue(undefined)
  vi.spyOn(commandOutput, "print").mockImplementation(() => undefined)
  const handles = trackInputHandles(path)

  await runCli("reply", [taskId, "--message-file", path])
  expect(reply).toHaveBeenCalledWith(taskId, { result: message }, undefined)
  expect(read.mock.calls.length).toBeGreaterThan(1)
  expect(handles).toHaveLength(1)
  expect(handles[0]?.fd).toBe(-1)
})

it.skipIf(process.platform === "win32")("bounds a finite token stream to 513 bytes", async () => {
  const directory = await temporary()
  const path = join(directory, "token-pipe")
  const probe = join(directory, "probe.txt")
  await writeFile(probe, "probe")
  const handle = await open(probe)
  const prototype = Object.getPrototypeOf(handle) as Pick<FileHandle, "read">
  await handle.close()
  const originalRead = prototype.read
  let bytes = 0
  vi.spyOn(prototype, "read").mockImplementation(async function (this: FileHandle, options) {
    const result = await originalRead.call(this, options)
    bytes += result.bytesRead
    return result
  })
  const fetch = vi.fn<typeof transport.send>().mockRejectedValue(new Error("Input reached relay"))
  vi.spyOn(transport, "send").mockImplementation(fetch)
  await promisify(execFile)("mkfifo", [path])
  const handles = trackInputHandles(path)
  const input = runCli("join", [
    "--relay",
    "https://relay.example",
    "--client-only",
    "--token-file",
    path,
  ])
  const producer = open(path, "w").then(async (writer) => {
    try {
      await writer.writeFile(`${" ".repeat(1024)}fake-token`)
    } finally {
      await writer.close()
    }
  })
  const [submission, written] = await Promise.allSettled([input, producer])

  expect(submission).toMatchObject({
    status: "rejected",
    reason: new Error("Pairing token file exceeds 512 bytes"),
  })
  expect(written.status).toBe("fulfilled")
  expect(bytes).toBe(513)
  expect(fetch).not.toHaveBeenCalled()
  expect(handles).toHaveLength(1)
  expect(handles[0]?.fd).toBe(-1)
})
