import { now, Timestamp, version } from "@cohall/protocol"
import type { Server } from "@modelcontextprotocol/sdk/server/index.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import type { RequestId } from "@modelcontextprotocol/sdk/types.js"
import { Schema } from "effect"
import { randomUUID } from "node:crypto"
import { constants } from "node:fs"
import { lstat, mkdir, open, opendir, rename, rm } from "node:fs/promises"
import { basename, join } from "node:path"
import { readBoundedFile } from "./bounded-file.ts"
import { configurationPath } from "./config.ts"
import { matchesOpenFile } from "./file-identity.ts"

const maxEntries = 64
const maxRecords = 8
const maxRecordBytes = 4_096
const retentionMs = 7 * 24 * 60 * 60 * 1_000
const recordName = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\.json$/
const text = Schema.String.check(Schema.isMaxLength(128))
const count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))

export const McpHostSession = Schema.Struct({
  schema_version: Schema.Literal(1),
  launch_id: Schema.String.check(Schema.isUUID(4)),
  launched_at: Timestamp,
  server_version: text,
  initialized_at: Schema.optionalKey(Timestamp),
  client: Schema.optionalKey(Schema.Struct({ name: text, version: text })),
  tools_list: Schema.optionalKey(Schema.Struct({ at: Timestamp, tool_count: count })),
  tools_call_count: count,
  last_tool_call_at: Schema.optionalKey(Timestamp),
  closed_at: Schema.optionalKey(Timestamp),
})
export interface McpHostSession extends Schema.Schema.Type<typeof McpHostSession> {}

export type McpHostDiagnostics = {
  readonly path: string
  readonly sessions: ReadonlyArray<McpHostSession>
  readonly warnings: ReadonlyArray<string>
} & (
  | { readonly status: "observed" | "not_observed" }
  | { readonly status: "unavailable"; readonly error: string }
)

const storagePath = (configPath: string): string => `${configPath}.mcp-hosts`

const replaceRecord = async (source: string, target: string): Promise<string | undefined> => {
  // Windows readers can block replacement. Vary the delay to avoid repeatedly
  // colliding with a periodic reader while keeping the total wait at 250 ms.
  const delays = [10, 25, 45, 70, 100]
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(source, target)
      return
    } catch (cause) {
      const delay = delays[attempt]
      if (
        !(cause instanceof Error) ||
        !("code" in cause) ||
        (cause.code !== "EPERM" && cause.code !== "EACCES" && cause.code !== "EBUSY")
      ) {
        throw cause
      }
      if (delay === undefined) return cause.code
      await new Promise<void>((resolve) => setTimeout(resolve, delay))
    }
  }
}

const recordPaths = async (directory: string, writing?: string) => {
  const folder = await lstat(directory)
  if (
    !folder.isDirectory() ||
    (process.platform !== "win32" &&
      (folder.uid !== process.getuid?.() || (folder.mode & 0o077) !== 0))
  )
    throw new Error("Diagnostics need a private directory owned by this user without links")

  const paths: string[] = []
  let entries = 0
  for await (const entry of await opendir(directory)) {
    if (++entries > maxEntries)
      throw new Error("MCP host diagnostics directory exceeded its entry limit")
    if (entry.isFile() && recordName.test(entry.name)) paths.push(join(directory, entry.name))
  }
  if (entries === maxEntries && writing !== undefined && !paths.includes(writing))
    throw new Error("MCP host diagnostics directory reached its entry limit")
  return paths
}

const readRecord = async (path: string) => {
  const handle = await open(
    path,
    constants.O_RDONLY |
      (process.platform === "win32" ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK),
  )
  try {
    const metadata = await handle.stat()
    // Replacing a record after open can leave its readable snapshot with zero links.
    if (!metadata.isFile() || metadata.nlink > 1 || metadata.size > maxRecordBytes)
      throw new Error("Invalid record")
    const data = await readBoundedFile(handle, maxRecordBytes)
    if (data.length > maxRecordBytes) throw new Error("Invalid record")
    const session = Schema.decodeUnknownSync(McpHostSession)(JSON.parse(data.toString("utf8")))
    if (session.launch_id !== basename(path, ".json")) throw new Error("Mismatched launch ID")
    return { path, session, metadata }
  } finally {
    await handle.close()
  }
}

const readRecords = async (paths: ReadonlyArray<string>) => {
  const records: Array<Awaited<ReturnType<typeof readRecord>>> = []
  let invalid = 0
  for (const path of paths) {
    try {
      records.push(await readRecord(path))
    } catch (cause) {
      if (!(cause instanceof Error && "code" in cause && cause.code === "ENOENT")) invalid += 1
    }
  }
  records.sort(
    (left, right) =>
      right.metadata.mtimeMs - left.metadata.mtimeMs || left.path.localeCompare(right.path),
  )
  return { records, invalid }
}

const recordMetadata = async (path: string) =>
  lstat(path).catch((cause: unknown) => {
    if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") return undefined
    throw cause
  })

const pruneRecords = async (directory: string, previousExpiry: number) => {
  // A different host can evict this session between the directory check and rename.
  const paths = await recordPaths(directory)
  const now = Date.now()
  if (paths.length <= maxRecords) {
    if (previousExpiry >= now) return previousExpiry
    const files = await Promise.all(paths.map(recordMetadata))
    const firstExpiry = Math.min(...files.map((file) => file?.mtimeMs ?? Infinity)) + retentionMs
    if (firstExpiry >= now) return firstExpiry
  }

  // Unrelated files must neither be deleted nor displace valid launches.
  const { records } = await readRecords(paths)
  let nextExpiry = Infinity
  for (const [index, { metadata, path }] of records.entries()) {
    const expires = metadata.mtimeMs + retentionMs
    if (index < maxRecords && expires >= now) {
      nextExpiry = Math.min(nextExpiry, expires)
      continue
    }
    // Another host may have replaced a stale record while we were inspecting it.
    const current = await recordMetadata(path)
    if (
      current?.isFile() &&
      current.nlink === 1 &&
      current.mtimeMs === metadata.mtimeMs &&
      (await matchesOpenFile(path, current, metadata))
    )
      await rm(path, { force: true })
  }
  return nextExpiry
}

export const readMcpHostDiagnostics = async (
  configPath = configurationPath(),
): Promise<McpHostDiagnostics> => {
  const path = storagePath(configPath)
  const warnings: Array<string> = []
  let report: Awaited<ReturnType<typeof readRecords>>
  try {
    report = await readRecords(await recordPaths(path))
  } catch (cause) {
    if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") {
      return { status: "not_observed", path, sessions: [], warnings }
    }
    return {
      status: "unavailable",
      path,
      sessions: [],
      warnings,
      error: `Cannot read MCP host diagnostics at ${path}. Restore access to a private folder you own (no links, mode 700 on Linux and macOS), then restart Cohall in your MCP host.`,
    }
  }
  const { records, invalid } = report
  const cutoff = Date.now() - retentionMs
  const sessions = records
    .filter(({ metadata }) => metadata.mtimeMs >= cutoff)
    .slice(0, maxRecords)
    .map(({ session }) => session)
  if (invalid > 0) {
    warnings.push(
      `${invalid} MCP host diagnostics record(s) could not be read. Check the files in ${path} and move unrelated or damaged records aside.`,
    )
  }
  if (sessions.length === 0 && invalid > 0) {
    return {
      status: "unavailable",
      path,
      sessions,
      warnings,
      error: "No valid MCP host diagnostics records could be read",
    }
  }
  const latest = sessions[0]
  if (latest !== undefined) {
    if (latest.initialized_at === undefined) {
      warnings.push(
        `${latest.closed_at === undefined ? "An MCP launch was recorded" : "A recorded MCP launch ended"} without client initialization. If your host still lacks Cohall tools, check its MCP command and selected config, then restart its Cohall connection.`,
      )
    } else if (latest.tools_list?.tool_count === 0) {
      warnings.push(
        "A recorded MCP launch returned an empty tools list. If Cohall tools are missing, check the host's Cohall MCP command and update or restart its connection.",
      )
    } else if (latest.tools_list === undefined && latest.tools_call_count === 0) {
      warnings.push(
        "An MCP host initialized Cohall but no tool discovery or calls were observed. If Cohall tools are missing, refresh or restart its MCP connection in that host.",
      )
    }
  }
  return {
    status: sessions.some((session) => session.initialized_at !== undefined)
      ? "observed"
      : "not_observed",
    path,
    sessions,
    warnings,
  }
}

export const createMcpHostDiagnostics = (server: Server): StdioServerTransport => {
  const transport = new StdioServerTransport()
  if (process.env.COHALL_MCP_SELF_TEST === "1") return transport
  const directory = storagePath(configurationPath())
  let session = McpHostSession.make({
    schema_version: 1,
    launch_id: randomUUID(),
    launched_at: now(),
    server_version: version,
    tools_call_count: 0,
  })
  const path = join(directory, `${session.launch_id}.json`)
  let dirty = true
  let disabled = false
  let idleRetries = 0
  let nextExpiry = 0
  let stopped = false
  let writing: Promise<void> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  const schedule = (delay = idleRetries === 0 ? 250 : idleRetries * 1_000) => {
    if (disabled || stopped || timer !== undefined || writing !== undefined) return
    timer = setTimeout(() => {
      timer = undefined
      void flush()
    }, delay)
    timer.unref()
  }
  const flush = (): Promise<void> => {
    if (writing !== undefined) return writing
    if (!dirty || disabled) return Promise.resolve()
    dirty = false
    const snapshot = session
    writing = (async () => {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      await recordPaths(directory, path)
      const temporary = `${path}.tmp`
      const json = `${JSON.stringify(snapshot)}\n`
      if (Buffer.byteLength(json) > maxRecordBytes) throw new Error("Record exceeded its limit")
      const file = await open(temporary, "wx", 0o600)
      let published = false
      try {
        try {
          await file.writeFile(json)
        } finally {
          await file.close()
        }
        const conflict = await replaceRecord(temporary, path)
        if (conflict !== undefined) {
          if (idleRetries === 0) {
            console.error(
              `Cohall MCP host diagnostics are unavailable (${conflict}). MCP tools remain available.`,
            )
          }
          // After two idle retries, wait for new activity or shutdown.
          if (idleRetries < 2) {
            idleRetries++
            dirty = true
          }
          return
        }
        published = true
        idleRetries = 0
      } finally {
        if (!published) await rm(temporary, { force: true })
      }
      nextExpiry = await pruneRecords(directory, nextExpiry)
    })()
      .catch((cause: unknown) => {
        disabled = true
        const reason =
          cause instanceof Error
            ? "code" in cause && typeof cause.code === "string"
              ? cause.code
              : cause.message
            : "Unknown filesystem error"
        console.error(
          `Cohall MCP host diagnostics are unavailable (${reason.replace(/[\r\n]/g, " ").slice(0, 160)}). Check diagnostics storage access; MCP tools remain available.`,
        )
      })
      .finally(() => {
        writing = undefined
        if (dirty) schedule()
      })
    return writing
  }
  const changed = () => {
    dirty = true
    schedule()
  }
  const shutdown = async () => {
    if (stopped) return
    stopped = true
    clearTimeout(timer)
    session = { ...session, closed_at: now() }
    dirty = true
    await writing
    await flush()
  }
  // Give the first record time to include the handshake. Windows readers can
  // hold it open long enough to block every attempt to add the client later.
  schedule(50)
  process.once("beforeExit", () => void shutdown())
  const initialized = server.oninitialized
  server.oninitialized = () => {
    initialized?.()
    const client = server.getClientVersion()
    session = {
      ...session,
      initialized_at: now(),
      ...(client === undefined
        ? {}
        : { client: { name: client.name.slice(0, 128), version: client.version.slice(0, 128) } }),
    }
    changed()
  }
  const closed = server.onclose
  server.onclose = () => {
    closed?.()
    void shutdown()
  }
  const pendingLists = new Set<RequestId>()
  const start = transport.start.bind(transport)
  transport.start = async () => {
    const receive = transport.onmessage
    transport.onmessage = (message) => {
      if ("id" in message && message.id !== undefined && "method" in message) {
        if (message.method === "tools/list" && pendingLists.size < 32) pendingLists.add(message.id)
        if (message.method === "tools/call") {
          session = {
            ...session,
            tools_call_count: Math.min(session.tools_call_count + 1, Number.MAX_SAFE_INTEGER),
            last_tool_call_at: now(),
          }
          changed()
        }
      }
      receive?.(message)
    }
    await start()
  }
  const send = transport.send.bind(transport)
  transport.send = async (message) => {
    await send(message)
    if (
      "id" in message &&
      message.id !== undefined &&
      pendingLists.delete(message.id) &&
      "result" in message &&
      Array.isArray(message.result.tools)
    ) {
      session = { ...session, tools_list: { at: now(), tool_count: message.result.tools.length } }
      changed()
    }
  }
  return transport
}
