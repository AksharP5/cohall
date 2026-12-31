import { Client as McpClient } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import type { Progress } from "@modelcontextprotocol/sdk/types.js"
import {
  Device,
  Task,
  makeDeviceId,
  makeTaskId,
  makeThreadId,
  now,
  version,
} from "../packages/protocol/src/index.ts"
import { once } from "node:events"
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer, type ServerResponse } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"

const connect = (client: McpClient, directory: string, port: number) =>
  client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["bin/cohall.js", "mcp"],
      cwd: process.cwd(),
      env: {
        PATH: process.env.PATH ?? "",
        COHALL_CONFIG: join(directory, "client.json"),
        COHALL_RELAY_URL: `http://127.0.0.1:${port}`,
        COHALL_CLIENT_TOKEN: "mcp-cancellation-test-token",
      },
      stderr: "ignore",
    }),
  )

const withRelay = async (
  tool: "delegate" | "wait_task" | "task_status",
  test: (context: {
    readonly client: McpClient
    readonly task: Task
    readonly poll: Promise<ServerResponse>
    readonly complete: () => void
    readonly acknowledged: () => boolean
    readonly cancellations: () => number
  }) => Promise<void>,
) => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-mcp-cancel-"))
  const device = Device.make({
    id: makeDeviceId(),
    name: "cancel-worker",
    hostname: "localhost",
    platform: "linux",
    architecture: "x64",
    status: "online",
    providers: ["codex"],
    capabilities: [],
    workspaces: [],
    version,
    lastSeenAt: now(),
  })
  const task = Task.make({
    id: makeTaskId(),
    threadId: makeThreadId(),
    targetDeviceId: device.id,
    provider: "codex",
    prompt: "Work that outlives the requester wait",
    status: "queued",
    createdAt: now(),
    updatedAt: now(),
  })
  const pending = Promise.withResolvers<ServerResponse>()
  let response: ServerResponse | undefined
  let acknowledged = false
  let completed = false
  let polls = 0
  let cancellations = 0
  const result = () => ({ ...task, status: "completed", result: "Finished", completedAt: now() })
  const inboxItem = () => ({
    id: task.id,
    threadId: task.threadId,
    targetDeviceId: task.targetDeviceId,
    provider: task.provider,
    status: "completed",
    promptPreview: task.prompt,
    completedAt: now(),
  })
  const json = (outgoing: ServerResponse, value: unknown) =>
    outgoing.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value))
  const relay = createServer(async (request, outgoing) => {
    for await (const _chunk of request) {
      // Drain request bodies before responding to the real client.
    }
    if (request.url === "/api/devices") return void json(outgoing, [device])
    if (request.url === "/api/tasks?view=status" && request.method === "POST")
      return void json(outgoing, task)
    if (request.url?.split("?")[0] === `/api/tasks/${task.id}`) {
      polls += 1
      if (tool === "wait_task" && polls === 1) return void json(outgoing, task)
      response = outgoing
      pending.resolve(outgoing)
      return
    }
    if (request.url === `/api/inbox/${task.id}/ack?view=receipt`) {
      acknowledged = true
      return void json(outgoing, inboxItem())
    }
    if (request.url === "/api/inbox")
      return void json(outgoing, {
        items: completed && !acknowledged ? [inboxItem()] : [],
        hasMore: false,
      })
    if (request.url?.split("?")[0] === `/api/tasks/${task.id}/cancel`) cancellations += 1
    outgoing.writeHead(404).end()
  })
  relay.listen(0, "127.0.0.1")
  await once(relay, "listening")
  const address = relay.address()
  if (address === null || typeof address === "string") throw new Error("Expected relay port")
  const client = new McpClient({ name: "cancellation-test", version: "1.0.0" })
  try {
    await connect(client, directory, address.port)
    await test({
      client,
      task,
      poll: pending.promise,
      complete: () => {
        completed = true
        if (response !== undefined && !response.destroyed) json(response, result())
      },
      acknowledged: () => acknowledged,
      cancellations: () => cancellations,
    })
  } finally {
    await client.close()
    relay.closeAllConnections()
    await new Promise<void>((resolve) => relay.close(() => resolve()))
    await rm(directory, { recursive: true, force: true })
  }
}

for (const tool of ["delegate", "wait_task", "task_status"] as const) {
  it.concurrent.each(["cancel", "complete"] as const)(
    `preserves the completion inbox until ${tool} delivers a waited-for result (%s)`,
    async (outcome) => {
      await withRelay(
        tool,
        async ({ client, task, poll, complete, acknowledged, cancellations }) => {
          const controller = new AbortController()
          const progress = Promise.withResolvers<Progress>()
          const waits = tool !== "task_status"
          const call = client.callTool(
            {
              name: tool,
              arguments:
                tool === "delegate"
                  ? { target: "@cancel-worker", prompt: task.prompt, timeout_seconds: 5 }
                  : { task_id: task.id, ...(waits && { timeout_seconds: 5 }) },
            },
            undefined,
            {
              signal: controller.signal,
              ...(waits && outcome === "complete" && { onprogress: progress.resolve }),
            },
          )
          const pending = await poll
          if (outcome === "cancel") {
            const rejected = expect(call).rejects.toThrow("Caller cancelled")
            controller.abort(new Error("Caller cancelled"))
            await rejected
            await vi.waitFor(() => expect(pending.destroyed).toBe(true))
            expect(pending.writableEnded).toBe(false)
            complete()
          } else {
            if (waits)
              expect(await progress.promise).toMatchObject({
                message: `Waiting for task ${task.id}`,
              })
            complete()
            expect(await call).toMatchObject({
              content: [{ type: "text", text: expect.stringContaining("Finished") }],
            })
          }
          const delivered = waits && outcome === "complete"
          expect(acknowledged()).toBe(delivered)
          expect(cancellations()).toBe(0)
          expect(await client.callTool({ name: "completion_inbox", arguments: {} })).toMatchObject({
            content: [
              {
                type: "text",
                text: delivered
                  ? expect.not.stringContaining(task.id)
                  : expect.stringContaining(task.id),
              },
            ],
          })
        },
      )
    },
  )
}

for (const partial of [false, true]) {
  it.concurrent.each([false, true])(
    `cancelled downloads preserve the destination after ${partial ? "partial data" : "headers"} (existing: %s)`,
    async (existing) => {
      const directory = await mkdtemp(join(tmpdir(), "cohall-mcp-download-cancel-"))
      const outputPath = join(directory, "result.txt")
      if (existing) await writeFile(outputPath, "Previous file")
      const pending = Promise.withResolvers<ServerResponse>()
      const relay = createServer((_request, response) => {
        response.writeHead(200, { "content-type": "application/octet-stream" })
        response.flushHeaders()
        if (partial) response.write("before-cancel:")
        pending.resolve(response)
      })
      relay.listen(0, "127.0.0.1")
      await once(relay, "listening")
      const client = new McpClient({ name: "download-cancellation-test", version: "1.0.0" })
      try {
        const address = relay.address()
        if (address === null || typeof address === "string") throw new Error("Expected relay port")
        await connect(client, directory, address.port)
        const controller = new AbortController()
        const call = client.callTool(
          {
            name: "download_task_attachment",
            arguments: { task_id: makeTaskId(), name: "result.txt", output_path: outputPath },
          },
          undefined,
          { signal: controller.signal },
        )
        const rejected = expect(call).rejects.toThrow("Caller cancelled")
        const response = await pending.promise
        controller.abort(new Error("Caller cancelled"))
        await rejected
        await client.ping()
        await vi.waitFor(() => expect(response.destroyed).toBe(true))
        expect(response.writableEnded).toBe(false)
        if (existing) await expect(readFile(outputPath, "utf8")).resolves.toBe("Previous file")
        else await expect(access(outputPath)).rejects.toMatchObject({ code: "ENOENT" })
      } finally {
        await client.close()
        relay.closeAllConnections()
        await new Promise<void>((resolve) => relay.close(() => resolve()))
        await rm(directory, { recursive: true, force: true })
      }
    },
  )
}
