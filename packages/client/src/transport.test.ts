import { createServer, type RequestListener } from "node:http"
import { createServer as createTcpServer, type AddressInfo, type Server } from "node:net"
import { gzipSync } from "node:zlib"
import { expect, it, onTestFinished, vi } from "vitest"
import { Effect } from "effect"
import { make } from "./index.ts"
import { transport } from "./transport.ts"

const listen = async (server: Server): Promise<number> => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  return (server.address() as AddressInfo).port
}

const relay = async (handler: RequestListener) => {
  const server = createServer(handler)
  onTestFinished(() => {
    server.closeAllConnections()
    server.close()
  })
  return make({ baseUrl: `http://127.0.0.1:${await listen(server)}`, token: "test" })
}

it("reads compressed pages over one connection, even after an error", async () => {
  const ports = new Set<number | undefined>()
  const encodings = new Set<string | undefined>()
  let requests = 0
  const client = await relay((request, response) => {
    ports.add(request.socket.remotePort)
    encodings.add(request.headers["accept-encoding"])
    requests += 1
    if (requests === 1) return void response.writeHead(400).end('{"error":"Bad request"}')
    response
      .writeHead(200, { "content-encoding": "GZIP" })
      .end(gzipSync(JSON.stringify({ items: [], hasMore: false })))
  })
  await expect(Effect.runPromise(client.inbox())).rejects.toMatchObject({ message: "Bad request" })
  expect(await Effect.runPromise(client.inbox())).toEqual({ items: [], hasMore: false })
  expect(ports.size).toBe(1)
  expect([...encodings]).toEqual(["gzip"])
})

it("reports a redirect without waiting for the rest of its page", async () => {
  const client = await relay((_request, response) => {
    response.writeHead(302, { location: "/login" }).write("Moved")
  })
  await expect(Effect.runPromise(client.inbox())).rejects.toMatchObject({ status: 302 })
})

it("fails when a server switches protocols instead of answering", async () => {
  const server = createTcpServer((socket) => {
    socket.on("error", () => undefined)
    socket.once("data", () =>
      socket.write("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n"),
    )
  })
  onTestFinished(() => void server.close())
  const response = transport.send(`http://127.0.0.1:${await listen(server)}/api/health`, {
    signal: new AbortController().signal,
  })
  await expect(response).rejects.toThrow("fetch failed")
})

it("sends a credential unchanged alongside a request body", async () => {
  let received: string | undefined
  const server = createServer((request, response) => {
    received = request.headers.authorization
    response.end("{}")
  })
  onTestFinished(() => void server.close())
  await transport.send(`http://127.0.0.1:${await listen(server)}/api/tasks`, {
    method: "POST",
    headers: { authorization: "Bearer café" },
    body: '{"prompt":"é"}',
    signal: new AbortController().signal,
  })
  expect(received).toBe("Bearer café")
})

it("stops reading a compressed response once it grows past the limit", async () => {
  const client = await relay((_request, response) => {
    response
      .writeHead(200, { "content-encoding": "gzip" })
      .end(gzipSync(Buffer.alloc(8 * 1024 * 1024, " ")))
  })
  await expect(Effect.runPromise(client.inbox())).rejects.toThrow("exceeded 2 MiB")
})

it("gives up after 10 seconds when a host accepts no connection", async () => {
  const silent = createTcpServer((socket) => onTestFinished(() => void socket.destroy()))
  onTestFinished(() => void silent.close())
  const port = await listen(silent)
  vi.useFakeTimers({ toFake: ["setTimeout"] })
  onTestFinished(() => void vi.useRealTimers())
  const response = transport.send(`https://127.0.0.1:${port}/api/health`, {
    signal: new AbortController().signal,
  })
  const failed = expect(response).rejects.toMatchObject({
    cause: { message: "127.0.0.1 did not connect within 10 seconds" },
  })
  await vi.advanceTimersByTimeAsync(10_000)
  await failed
})

it("matches response header names case-insensitively", async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "application/json", ETag: '"abc"' }).end("{}")
  })
  onTestFinished(() => void server.close())
  const response = await transport.send(`http://127.0.0.1:${await listen(server)}/api/health`, {
    signal: new AbortController().signal,
  })
  expect(response.headers.get("Content-Type")).toBe("application/json")
  expect(response.headers.get("ETag")).toBe('"abc"')
  expect(response.headers.get("X-Missing")).toBeNull()
})
