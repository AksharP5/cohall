import { testDevice } from "../apps/relay/src/test-fixtures.ts"
import { BotId } from "../packages/protocol/src/index.ts"
import { Client as McpClient } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"

const withMcp = async (
  routes: Readonly<Record<string, string>>,
  test: (client: McpClient, directory: string) => Promise<void>,
) => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "cohall-mcp-tools-")))
  const relay = createServer((request, response) => {
    const body = routes[request.url ?? ""]
    response.writeHead(body === undefined ? 404 : 200).end(body ?? "{}")
  })
  await new Promise<void>((resolve) => relay.listen(0, "127.0.0.1", resolve))
  const { port } = relay.address() as AddressInfo
  const client = new McpClient({ name: "tools-test", version: "1.0.0" })
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [join(process.cwd(), "bin/cohall.js"), "mcp"],
        cwd: directory,
        env: {
          PATH: process.env.PATH ?? "",
          COHALL_CONFIG: join(directory, "client.json"),
          COHALL_RELAY_URL: `http://127.0.0.1:${port}`,
          COHALL_CLIENT_TOKEN: "mcp-tools-test-token",
        },
        stderr: "ignore",
      }),
    )
    await test(client, directory)
  } finally {
    await client.close()
    await new Promise<void>((resolve) => relay.close(() => resolve()))
    await rm(directory, { recursive: true, force: true })
  }
}

it("accepts calls without arguments when no input is required", async () => {
  await withMcp(
    { "/api/devices": "[]", "/api/inbox": JSON.stringify({ items: [], hasMore: false }) },
    async (client) => {
      for (const name of ["list_devices", "list_bots", "completion_inbox"]) {
        const omitted = await client.callTool({ name })
        expect(omitted.isError).not.toBe(true)
        expect(omitted).toEqual(await client.callTool({ name, arguments: {} }))
      }
    },
  )
})

it("rejects misspelled arguments instead of choosing a worker or page itself", async () => {
  await withMcp({ "/api/tasks": "{}" }, async (client) => {
    for (const [name, arguments_, mistake] of [
      ["delegate", { prompt: "Run the tests", target_device_id: "macbook" }, "target_device_id"],
      ["list_tasks", { cursor: "next" }, "cursor"],
    ] as const) {
      expect(await client.callTool({ name, arguments: arguments_ })).toMatchObject({
        isError: true,
        content: [{ text: expect.stringContaining(`Unrecognized key: "${mistake}"`) }],
      })
    }
  })
})

it("requests the inbox page after the supplied cursor", async () => {
  const after = "2026-01-01T00:00:00.000Z_11111111-1111-4111-8111-111111111111"
  const page = JSON.stringify({ items: [], hasMore: false })
  await withMcp({ [`/api/inbox?after=${encodeURIComponent(after)}`]: page }, async (client) => {
    const result = await client.callTool({ name: "completion_inbox", arguments: { after } })
    expect(result.content).toMatchObject([{ text: page }])
  })
})

it("keeps bot listings out of list_devices even if an older relay sends them", async () => {
  const bot = { id: BotId.make("research"), name: "Research", description: "Summarize reports" }
  const device = testDevice({
    providers: ["grok-bot"],
    workspaces: [{ path: "/project", label: "Project" }],
  })
  await withMcp(
    { "/api/devices": JSON.stringify([{ ...device, bots: [bot] }]) },
    async (client) => {
      const devices = await client.callTool({ name: "list_devices" })
      expect(devices.content).toMatchObject([{ text: JSON.stringify([device]) }])
      const bots = await client.callTool({ name: "list_bots" })
      expect(bots.content).toMatchObject([
        { text: expect.stringContaining(`@${device.id}/research`) },
      ])
    },
  )
})

it("shows where a relative file path points", async () => {
  const taskId = "11111111-1111-4111-8111-111111111111"
  await withMcp(
    { [`/api/tasks/${taskId}/attachments/report.txt`]: "report" },
    async (client, directory) => {
      const saved = join(directory, "copy.txt")
      const download = await client.callTool({
        name: "download_task_attachment",
        arguments: { task_id: taskId, name: "report.txt", output_path: "copy.txt" },
      })
      expect(download).toMatchObject({
        content: [{ text: expect.stringContaining(JSON.stringify(saved)) }],
      })
      expect(await readFile(saved, "utf8")).toBe("report")
      const missing = await client.callTool({
        name: "delegate",
        arguments: { prompt: "Read it", attachment_paths: ["missing.txt"] },
      })
      expect(missing).toMatchObject({
        isError: true,
        content: [{ text: expect.stringContaining(join(directory, "missing.txt")) }],
      })
    },
  )
})

it("says what is wrong with an ID that Cohall did not issue", async () => {
  await withMcp({}, async (client) => {
    const id = "01941f29-7c00-7a80-8000-000000000001"
    for (const [name, input] of [
      ["task_status", { task_id: id }],
      ["wait_task", { task_id: id }],
      ["thread_context", { thread_id: id }],
      ["delegate", { prompt: "Follow up", thread_id: id }],
    ] as const) {
      expect(await client.callTool({ name, arguments: input })).toMatchObject({
        isError: true,
        content: [{ text: expect.stringContaining("Expected a UUID v4") }],
      })
    }
  })
})

it("shortens long results in a thread but keeps every prompt whole", async () => {
  const id = "11111111-1111-4111-8111-111111111111"
  const at = "2026-01-01T00:00:00.000Z"
  const thread = { id, title: "Audit", createdAt: at, updatedAt: at }
  const message = { threadId: id, authorName: "Codex", createdAt: at, taskId: id }
  const messages = [
    {
      ...message,
      id: "22222222-2222-4222-8222-222222222222",
      role: "human",
      content: "p".repeat(9_000),
    },
    {
      ...message,
      id: "33333333-3333-4333-8333-333333333333",
      role: "agent",
      content: "r".repeat(3_999) + "\u{1f600}".repeat(9_000),
    },
  ]
  const history = JSON.stringify({ thread, messages, tasks: [], truncated: false })
  await withMcp(
    { [`/api/threads/${id}?view=history&results=preview`]: history },
    async (client) => {
      const result = await client.callTool({ name: "thread_context", arguments: { thread_id: id } })
      const { text } = (result.content as [{ text: string }])[0]
      expect(JSON.parse(text)).toMatchObject({
        messages: [
          { content: "p".repeat(9_000) },
          { content: expect.stringMatching(/^r{3999}\ufffd\n\[Shortened.*task_status/) },
        ],
      })
    },
  )
})
