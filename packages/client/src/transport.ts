import type { ClientRequest, IncomingMessage } from "node:http"
import type { Readable } from "node:stream"

export interface RelayRequest {
  readonly method?: string
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: string
  readonly signal: AbortSignal
}

/** The part of a fetch Response that Cohall reads. */
export interface RelayResponse {
  readonly status: number
  readonly statusText: string
  readonly ok: boolean
  readonly headers: { readonly get: (name: string) => string | null }
  readonly body: AsyncIterable<Uint8Array> | null
}

const connectTimeoutMs = 10_000

const failure = (signal: AbortSignal, message: string, cause: unknown): unknown =>
  signal.aborted ? signal.reason : new TypeError(message, { cause })

const limitConnectTime = (request: ClientRequest, secure: boolean): void => {
  const timer = setTimeout(
    () =>
      request.destroy(
        new Error(`${request.host} did not connect within ${connectTimeoutMs / 1000} seconds`),
      ),
    connectTimeoutMs,
  )
  const stop = () => clearTimeout(timer)
  request.once("close", stop)
  request.once("socket", (socket) => {
    // A socket opened through a proxy arrives here with its connection already made.
    const connecting =
      socket.connecting || ("secureConnecting" in socket && socket.secureConnecting === true)
    if (connecting) socket.once(secure ? "secureConnect" : "connect", stop)
    else stop()
  })
}

const readBody = async function* (
  response: IncomingMessage,
  signal: AbortSignal,
): AsyncGenerator<Uint8Array> {
  const { pipeline } = process.getBuiltinModule("node:stream")
  const body: Readable = /^(?:x-)?gzip$/i.test(response.headers["content-encoding"] ?? "")
    ? pipeline(response, process.getBuiltinModule("node:zlib").createGunzip(), () => undefined)
    : response
  try {
    for await (const chunk of body) yield chunk
  } catch (cause) {
    throw failure(signal, "terminated", cause)
  }
}

const isRedirect = (status: number): boolean => status >= 300 && status < 400 && status !== 304

const requestOverHttp = (url: string, init: RelayRequest): Promise<RelayResponse> =>
  new Promise((resolve, reject) => {
    const secure = url.startsWith("https:")
    // Importing node:http reads its WebSocket export, which loads all of fetch.
    const { request: open } = process.getBuiltinModule(secure ? "node:https" : "node:http")
    // Node writes a string body together with the headers and re-encodes them as UTF-8.
    const body = init.body === undefined ? undefined : Buffer.from(init.body)
    const request = open(url, {
      method: init.method ?? "GET",
      headers: {
        "accept-encoding": "gzip",
        "user-agent": "node",
        ...init.headers,
        ...(body === undefined ? {} : { "content-length": body.byteLength }),
      },
      signal: init.signal,
    })
    request.once("response", (response) => {
      const status = response.statusCode ?? 0
      const redirected = isRedirect(status)
      const empty = status === 204 || status === 304
      // Nothing reads these, and an unread response holds its connection open.
      if (redirected) response.destroy()
      else if (empty) response.resume()
      resolve({
        status,
        statusText: response.statusMessage ?? "",
        ok: status >= 200 && status < 300,
        headers: {
          get: (name) => {
            const value = response.headers[name.toLowerCase()]
            if (value === undefined) return null
            return Array.isArray(value) ? value.join(", ") : value
          },
        },
        body: redirected || empty ? null : readBody(response, init.signal),
      })
    })
    request.on("error", (cause) => reject(failure(init.signal, "fetch failed", cause)))
    request.once("close", () =>
      reject(failure(init.signal, "fetch failed", new Error("connection closed without a reply"))),
    )
    limitConnectTime(request, secure)
    request.end(body)
  })

const requestOverFetch = async (url: string, init: RelayRequest): Promise<RelayResponse> => {
  const response = await fetch(url, { ...init, redirect: "manual" })
  if (isRedirect(response.status)) await response.body?.cancel()
  return response
}

export const transport = {
  // Fetch costs a command about 40 ms to load. Node 24.0 to 24.4 needs it to use a proxy.
  send: (url: string, init: RelayRequest): Promise<RelayResponse> =>
    process.env.NODE_USE_ENV_PROXY === "1"
      ? requestOverFetch(url, init)
      : requestOverHttp(url, init),
}
