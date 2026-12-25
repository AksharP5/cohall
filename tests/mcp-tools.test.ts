import { Client as McpClient } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import { mkdtemp, realpath, rm } from "node:fs/promises"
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

it("accepts calls without arguments to tools that take none", async () => {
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
