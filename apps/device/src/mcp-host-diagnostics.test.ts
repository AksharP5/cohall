import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import { execa } from "execa"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import {
  chmod,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { expect, it, vi } from "vitest"
import { checkMcp } from "./mcp-diagnostics.ts"
import { readMcpHostDiagnostics } from "./mcp-host-diagnostics.ts"

const entrypoint = fileURLToPath(new URL("../../../bin/cohall.js", import.meta.url))
const token = "private-test-credential-never-record"
const resultText = "private-test-result-never-record"

const withHost = async (
  test: (fixture: {
    directory: string
    configPath: string
    relayUrl: string
    transport: (configPath?: string) => { transport: StdioClientTransport; stderr: () => string }
    connect: (
      configPath?: string,
      identity?: { name: string; version: string },
    ) => Promise<{ client: Client; transport: StdioClientTransport; stderr: () => string }>
  }) => Promise<void>,
  preload?: string,
) => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-mcp-host-test-"))
  const configPath = join(directory, "config.json")
  const connections: Array<{ close: () => Promise<void> }> = []
  const relay = createServer(async (request, response) => {
    for await (const _chunk of request) {
      // Drain the real client's request without retaining its body.
    }
    response.setHeader("content-type", "application/json")
    if (request.url === "/api/devices") return void response.end("[]")
    if (request.url?.split("?")[0] === "/api/devices/page") {
      return void response.writeHead(404).end(JSON.stringify({ error: "Route not found" }))
    }
    response.writeHead(403).end(JSON.stringify({ error: resultText }))
  })
  await new Promise<void>((resolve) => relay.listen(0, "127.0.0.1", resolve))
  const address = relay.address()
  if (address === null || typeof address === "string") throw new Error("Missing test port")
  const relayUrl = `http://127.0.0.1:${address.port}`
  const transport = (selected = configPath) => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        ...(preload === undefined ? [] : ["--import", pathToFileURL(preload).href]),
        entrypoint,
        "mcp",
      ],
      env: {
        PATH: process.env.PATH ?? "",
        COHALL_CONFIG: selected,
        COHALL_RELAY_URL: relayUrl,
        COHALL_CLIENT_TOKEN: token,
      },
      stderr: "pipe",
    })
    let stderr = ""
    transport.stderr?.on("data", (data: Buffer) => {
      stderr = `${stderr}${data.toString("utf8")}`.slice(-4_096)
    })
    connections.push(transport)
    return { transport, stderr: () => stderr }
  }
  const connect = async (
    selected = configPath,
    identity = { name: "test-host", version: "1.2.3" },
  ) => {
    const connection = transport(selected)
    const client = new Client(identity)
    await client.connect(connection.transport, { timeout: 5_000 })
    return { client, ...connection }
  }
  try {
    await test({ directory, configPath, relayUrl, transport, connect })
  } finally {
    await Promise.all(connections.map((connection) => connection.close()))
    relay.closeAllConnections()
    await new Promise<void>((resolve) => relay.close(() => resolve()))
    await rm(directory, { recursive: true, force: true })
  }
}

it("does not count the doctor's successful self-test as a host connection", async () => {
  await withHost(async ({ configPath, relayUrl }) => {
    vi.stubEnv("COHALL_CONFIG", configPath)
    try {
      expect(await readMcpHostDiagnostics()).toMatchObject({
        status: "not_observed",
        sessions: [],
        warnings: [],
      })
      expect(await checkMcp(entrypoint, relayUrl, token)).toMatchObject({ status: "ok" })
      expect(await readMcpHostDiagnostics()).toMatchObject({
        status: "not_observed",
        sessions: [],
        warnings: [],
      })
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

it.concurrent("records real initialization, discovery, received calls and shutdown without payloads", async () => {
  await withHost(async ({ configPath, relayUrl, connect }) => {
    const { client, stderr } = await connect()
    await vi.waitFor(
      async () => {
        expect(await readMcpHostDiagnostics(configPath), stderr()).toMatchObject({
          status: "observed",
          sessions: [
            { client: { name: "test-host", version: "1.2.3" }, initialized_at: expect.any(String) },
          ],
        })
      },
      { timeout: 5_000 },
    )
    const { tools } = await client.listTools()
    await client.callTool({ name: "list_devices", arguments: {} })
    const prompt = "private-test-prompt-never-record"
    const failed = await client.callTool({
      name: "task_progress",
      arguments: { task_id: "11111111-1111-4111-8111-111111111111", note: prompt },
    })
    expect(failed).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining(resultText) }],
    })
    await vi.waitFor(
      async () => {
        expect(await readMcpHostDiagnostics(configPath), stderr()).toMatchObject({
          status: "observed",
          warnings: [],
          sessions: [
            {
              tools_list: { tool_count: tools.length, at: expect.any(String) },
              tools_call_count: 2,
              last_tool_call_at: expect.any(String),
            },
          ],
        })
      },
      { timeout: 5_000 },
    )
    await client.close()
    await vi.waitFor(
      async () =>
        expect((await readMcpHostDiagnostics(configPath)).sessions[0]?.closed_at).toEqual(
          expect.any(String),
        ),
      { timeout: 5_000 },
    )
    const directory = `${configPath}.mcp-hosts`
    const names = await readdir(directory)
    expect(names).toHaveLength(1)
    const name = names[0]
    if (name === undefined) throw new Error("Missing launch record")
    const raw = await readFile(join(directory, name), "utf8")
    for (const privateValue of [
      prompt,
      resultText,
      token,
      relayUrl,
      "task_progress",
      "arguments",
      "content",
      "environment",
    ])
      expect(raw).not.toContain(privateValue)
    expect(Buffer.byteLength(raw)).toBeLessThanOrEqual(4_096)
  })
})

it.concurrent.for([
  { failures: 1, retries: [] },
  { failures: 5, retries: [] },
  { failures: 6, retries: [1000] },
  { failures: 12, retries: [1000, 2000] },
])(
  "continues serving tools across $failures consecutive record replacement failures",
  async ({ failures, retries }, { signal }) => {
    const directory = await mkdtemp(join(tmpdir(), "cohall-mcp-storage-fault-"))
    const preload = join(directory, "storage-fault.mjs")
    await writeFile(
      preload,
      `import filesystem from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
const rename = filesystem.rename;
const schedule = globalThis.setTimeout;
let rejected = 0;
// Fast-forward only idle backoff during this child process's simulated lock.
globalThis.setTimeout = (callback, delay, ...args) => {
  if (rejected && (delay === 1000 || delay === 2000)) {
    process.stderr.write("idle retry " + delay + "\\n");
    return schedule(callback, 1, ...args);
  }
  return schedule(callback, delay, ...args);
};
filesystem.rename = async (source, target) => {
  if (!String(source).includes(".mcp-hosts")) return rename(source, target);
  const snapshot = JSON.parse(await filesystem.readFile(source, "utf8"));
  if (snapshot.tools_call_count > 0 && rejected < ${failures}) {
    const code = ["EPERM", "EACCES", "EBUSY"][rejected++ % 3];
    throw Object.assign(new Error("Synthetic file contention"), { code });
  }
  await rename(source, target);
  if (snapshot.tools_call_count > 0) {
    globalThis.setTimeout = schedule;
    process.stderr.write("record replaced " + snapshot.tools_call_count + "\\n");
  } else if (snapshot.tools_list) {
    process.stderr.write("discovery recorded\\n");
  }
};
syncBuiltinESMExports();`,
    )
    try {
      await withHost(async ({ configPath, connect }) => {
        const { client, transport, stderr } = await connect()
        const stream = transport.stderr
        if (!stream) throw new Error("Missing MCP stderr pipe")
        // Wait for the rename itself. Polling the file can block replacement on Windows.
        const recorded = async (marker: string) => {
          while (!stderr().includes(marker)) await once(stream, "data", { signal })
        }
        await client.listTools()
        await recorded("discovery recorded")
        const result = await client.callTool({ name: "list_devices", arguments: {} })
        expect(result.isError).not.toBe(true)
        await recorded("record replaced 1")
        expect((await readMcpHostDiagnostics(configPath)).sessions[0]).toMatchObject({
          initialized_at: expect.any(String),
          tools_call_count: 1,
        })
        expect(stderr().match(/idle retry \d+/g) ?? []).toEqual(
          retries.map((delay) => `idle retry ${delay}`),
        )
        if (retries.length === 0) {
          expect(stderr()).not.toContain("Cohall MCP host diagnostics are unavailable")
        } else {
          expect(stderr()).toContain("Cohall MCP host diagnostics are unavailable (EBUSY)")
          const retry = await client.callTool({ name: "list_devices", arguments: {} })
          expect(retry.isError).not.toBe(true)
          await recorded("record replaced 2")
          expect(stderr().match(/record replaced/g)).toHaveLength(2)
          expect((await readMcpHostDiagnostics(configPath)).sessions[0]?.tools_call_count).toBe(2)
          expect(stderr().match(/Cohall MCP host diagnostics are unavailable/g)).toHaveLength(1)
        }
        await client.close()
      }, preload)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  },
)

it.concurrent("keeps concurrent host launches and selected configurations separate", async () => {
  await withHost(async ({ directory, configPath, connect }) => {
    const otherConfig = join(directory, "other.json")
    const hosts = await Promise.all([
      connect(configPath, { name: "first-host", version: "1" }),
      connect(configPath, { name: "second-host", version: "2" }),
      connect(otherConfig, { name: "other-config-host", version: "3" }),
    ])
    await Promise.all(
      hosts.map(async ({ client }) => {
        await client.listTools()
        await client.close()
      }),
    )
    const first = await readMcpHostDiagnostics(configPath)
    const other = await readMcpHostDiagnostics(otherConfig)
    expect(first.sessions.map((session) => session.client?.name).sort()).toEqual([
      "first-host",
      "second-host",
    ])
    expect(new Set(first.sessions.map((session) => session.launch_id)).size).toBe(2)
    expect(other.sessions.map((session) => session.client?.name)).toEqual(["other-config-host"])
  })
})

it.concurrent("bounds retained launches, client identity size and stale storage", async () => {
  await withHost(async ({ configPath, connect }) => {
    const directory = `${configPath}.mcp-hosts`
    await mkdir(directory, { mode: 0o700 })
    const history = Array.from({ length: 8 }, () => randomUUID())
    for (const [index, launchId] of history.entries()) {
      const path = join(directory, `${launchId}.json`)
      const launched = new Date(Date.now() - (index + 1) * 60_000)
      await writeFile(
        path,
        JSON.stringify({
          schema_version: 1,
          launch_id: launchId,
          launched_at: launched,
          server_version: "1.0.0",
          tools_call_count: 0,
        }),
      )
      await utimes(path, launched, launched)
    }
    const { client } = await connect(configPath, {
      name: "h".repeat(10_000),
      version: "v".repeat(10_000),
    })
    await client.listTools()
    await client.close()
    expect(await readdir(directory)).toHaveLength(8)
    const [latest, ...retained] = (await readMcpHostDiagnostics(configPath)).sessions
    if (!latest) throw new Error("Missing launch record")
    expect(retained.map((session) => session.launch_id)).toEqual(history.slice(0, 7))
    expect(latest.client?.name).toHaveLength(128)
    expect(latest.client?.version).toHaveLength(128)
    expect((await stat(join(directory, `${latest.launch_id}.json`))).size).toBeLessThanOrEqual(
      4_096,
    )
    // Expire two records so enforcing the count limit alone can't pass.
    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1_000)
    for (const id of history.slice(0, 2)) await utimes(join(directory, `${id}.json`), old, old)
    expect((await readMcpHostDiagnostics(configPath)).sessions).toHaveLength(6)
    const next = await connect()
    await next.client.close()
    expect(await readdir(directory)).toHaveLength(7)
    expect((await readMcpHostDiagnostics(configPath)).sessions).toHaveLength(7)
  })
})

it.concurrent("keeps tools available without reading, writing or pruning through a linked directory", async () => {
  await withHost(async ({ directory, configPath, connect }) => {
    const target = join(directory, "elsewhere")
    await mkdir(target, { mode: 0o700 })
    await symlink(target, `${configPath}.mcp-hosts`, "junction")
    const { client, stderr } = await connect()
    expect((await client.listTools()).tools.length).toBeGreaterThan(0)
    await client.close()
    expect(await readdir(target)).toEqual([])
    expect(stderr()).toContain("MCP host diagnostics are unavailable")
    expect(await readMcpHostDiagnostics(configPath)).toMatchObject({
      status: "unavailable",
      sessions: [],
    })
  })
})

it.skipIf(process.platform === "win32")("leaves shared diagnostics directories alone", async () => {
  await withHost(async ({ configPath, connect }) => {
    const directory = `${configPath}.mcp-hosts`
    await mkdir(directory)
    await chmod(directory, 0o755)
    const { client } = await connect()
    await client.close()
    expect(await readdir(directory)).toEqual([])
    expect((await stat(directory)).mode & 0o777).toBe(0o755)
    expect(await readMcpHostDiagnostics(configPath)).toMatchObject({ status: "unavailable" })
  })
})

it.concurrent("prunes only Cohall records whose launch ID matches the file name", async () => {
  await withHost(async ({ configPath, connect }) => {
    const directory = `${configPath}.mcp-hosts`
    const first = await connect()
    await first.client.close()
    const session = (await readMcpHostDiagnostics(configPath)).sessions[0]
    if (!session) throw new Error("Missing launch record")
    const original = join(directory, `${session.launch_id}.json`)
    const unrelated = join(directory, `${randomUUID()}.json`)
    const mismatch = join(directory, `${randomUUID()}.json`)
    await writeFile(unrelated, '{"other":"application"}')
    await writeFile(mismatch, JSON.stringify(session))
    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1_000)
    for (const path of [original, unrelated, mismatch]) await utimes(path, old, old)
    const next = await connect()
    await next.client.close()
    await expect(stat(original)).rejects.toMatchObject({ code: "ENOENT" })
    expect(await readFile(unrelated, "utf8")).toBe('{"other":"application"}')
    expect(await readFile(mismatch, "utf8")).toBe(JSON.stringify(session))
    expect((await readMcpHostDiagnostics(configPath)).sessions).toHaveLength(1)
  })
})

it.concurrent("keeps MCP tools working when diagnostics cannot be written and reports the failure once", async () => {
  await withHost(async ({ configPath, connect }) => {
    await writeFile(`${configPath}.mcp-hosts`, "Blocked diagnostics directory")
    const { client, stderr } = await connect()
    expect((await client.listTools()).tools.length).toBeGreaterThan(0)
    await client.callTool({ name: "list_devices", arguments: {} })
    await client.close()
    expect((stderr().match(/Cohall MCP host diagnostics are unavailable/g) ?? []).length).toBe(1)
    expect(stderr()).toMatch(/unavailable \((?:EEXIST|ENOTDIR)\)/)
    expect(await readMcpHostDiagnostics(configPath)).toMatchObject({
      status: "unavailable",
      sessions: [],
      error: expect.stringContaining("Restore access"),
    })
  })
})

it.concurrent.each(["invalid JSON", "x".repeat(4_097)])(
  "makes a corrupt or oversized saved record visible (%#)",
  async (body) => {
    await withHost(async ({ configPath, connect }) => {
      const directory = `${configPath}.mcp-hosts`
      await mkdir(directory, { mode: 0o700 })
      await writeFile(join(directory, `${randomUUID()}.json`), body)
      expect(await readMcpHostDiagnostics(configPath)).toMatchObject({
        status: "unavailable",
        sessions: [],
        warnings: [expect.stringContaining("move unrelated or damaged records aside")],
      })
      const { client } = await connect()
      await client.listTools()
      await client.close()
      expect(await readMcpHostDiagnostics(configPath)).toMatchObject({
        status: "observed",
        warnings: [expect.stringContaining("could not be read")],
      })
    })
  },
)

it.concurrent("distinguishes a launch without initialization from a failure before MCP startup", async () => {
  await withHost(async ({ directory, configPath, relayUrl, transport }) => {
    const connection = transport()
    await connection.transport.start()
    await vi.waitFor(
      async () => expect((await readMcpHostDiagnostics(configPath)).sessions).toHaveLength(1),
      { timeout: 5_000 },
    )
    await connection.transport.close()
    expect(await readMcpHostDiagnostics(configPath)).toMatchObject({
      status: "not_observed",
      sessions: [{ closed_at: expect.any(String) }],
      warnings: [expect.stringContaining("without client initialization")],
    })
    // A host can close stdin before the first scheduled write.
    const early = join(directory, "immediate-close.json")
    const shortLaunch = transport(early)
    await shortLaunch.transport.start()
    await shortLaunch.transport.close()
    expect(await readMcpHostDiagnostics(early)).toMatchObject({
      status: "not_observed",
      sessions: [{ closed_at: expect.any(String) }],
    })
    const missing = join(directory, "missing-credential.json")
    await expect(
      execa(process.execPath, [entrypoint, "mcp"], {
        extendEnv: false,
        env: { PATH: process.env.PATH ?? "", COHALL_CONFIG: missing, COHALL_RELAY_URL: relayUrl },
      }),
    ).rejects.toMatchObject({ stderr: expect.stringContaining("No client credential") })
    expect(await readMcpHostDiagnostics(missing)).toMatchObject({
      status: "not_observed",
      sessions: [],
      warnings: [],
    })
  })
})

it.concurrent("explains incomplete historical discovery without claiming a live connection", async () => {
  await withHost(async ({ configPath, connect }) => {
    const { client } = await connect()
    await client.close()
    const report = await readMcpHostDiagnostics(configPath)
    expect(report).toMatchObject({
      status: "observed",
      sessions: [{ closed_at: expect.any(String) }],
      warnings: [expect.stringContaining("no tool discovery or calls were observed")],
    })
    const session = report.sessions[0]
    if (session === undefined || session.initialized_at === undefined)
      throw new Error("Missing initialized launch")
    await writeFile(
      join(report.path, `${session.launch_id}.json`),
      JSON.stringify({
        ...session,
        tools_list: { at: session.initialized_at, tool_count: 0 },
      }),
    )
    expect(await readMcpHostDiagnostics(configPath)).toMatchObject({
      status: "observed",
      warnings: [expect.stringContaining("returned an empty tools list")],
    })
  })
})
