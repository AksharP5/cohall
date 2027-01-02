import { version } from "@cohall/protocol/version"
import { spawn } from "node:child_process"
import { configurationPath } from "./config.ts"

const maxStderrBytes = 4_096
const requestTimeoutMs = 5_000
const shutdownGraceMs = 1_000

const defaultInheritedEnvVars =
  process.platform === "win32"
    ? [
        "APPDATA",
        "HOMEDRIVE",
        "HOMEPATH",
        "LOCALAPPDATA",
        "NODE_COMPILE_CACHE",
        "PATH",
        "PROCESSOR_ARCHITECTURE",
        "PROGRAMFILES",
        "SYSTEMDRIVE",
        "SYSTEMROOT",
        "TEMP",
        "USERNAME",
        "USERPROFILE",
      ]
    : ["HOME", "LOGNAME", "NODE_COMPILE_CACHE", "PATH", "SHELL", "TERM", "USER"]

const defaultEnvironment = (): Record<string, string> => {
  const env: Record<string, string> = {}
  for (const key of defaultInheritedEnvVars) {
    const value = process.env[key]
    if (value === undefined || value.startsWith("()")) continue
    env[key] = value
  }
  return env
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

const formatStderr = (stderr: string): string | undefined => {
  const trimmed = stderr.trim()
  if (trimmed.length === 0) return undefined
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (isRecord(parsed) && typeof parsed.error === "string" && parsed.error.trim().length > 0) {
      return parsed.error.trim()
    }
  } catch {
    // Plain text stderr (e.g. Node module load errors).
  }
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  const errorLine = lines.find((line) => /^[A-Za-z]*Error:\s/.test(line)) ?? lines[0]
  return errorLine === undefined ? undefined : errorLine.slice(0, 400)
}

export const checkMcp = async (
  entrypoint: string,
  relayUrl: string,
  token: string,
): Promise<{ status: "ok"; tool_count: number } | { status: "error"; error: string }> => {
  const child = spawn(process.execPath, [entrypoint, "mcp"], {
    env: {
      ...defaultEnvironment(),
      COHALL_CONFIG: configurationPath(),
      COHALL_MCP_SELF_TEST: "1",
      COHALL_RELAY_URL: relayUrl,
      COHALL_CLIENT_TOKEN: token,
    },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  })

  const stderrChunks: Array<Buffer> = []
  let stderrBytes = 0
  child.stderr.on("data", (chunk: Buffer) => {
    if (stderrBytes >= maxStderrBytes) return
    const slice = chunk.subarray(0, maxStderrBytes - stderrBytes)
    stderrChunks.push(slice)
    stderrBytes += slice.byteLength
  })
  const readStderr = () => Buffer.concat(stderrChunks, stderrBytes).toString("utf8")

  const pending = new Map<
    number,
    {
      readonly resolve: (value: unknown) => void
      readonly reject: (error: Error) => void
      readonly timer: ReturnType<typeof setTimeout>
    }
  >()
  let closed = false
  let failure: Error | undefined

  const failAll = (error: Error) => {
    failure ??= error
    for (const [id, waiter] of pending) {
      clearTimeout(waiter.timer)
      pending.delete(id)
      waiter.reject(error)
    }
  }

  let stdoutBuffer = ""
  child.stdout.setEncoding("utf8")
  child.stdout.on("data", (chunk: string) => {
    stdoutBuffer += chunk
    let newline = stdoutBuffer.indexOf("\n")
    while (newline !== -1) {
      const line = stdoutBuffer.slice(0, newline).replace(/\r$/, "")
      stdoutBuffer = stdoutBuffer.slice(newline + 1)
      if (line.length > 0) {
        try {
          const message: unknown = JSON.parse(line)
          if (isRecord(message) && typeof message.id === "number") {
            const waiter = pending.get(message.id)
            if (waiter !== undefined) {
              clearTimeout(waiter.timer)
              pending.delete(message.id)
              if (isRecord(message.error) && typeof message.error.message === "string") {
                waiter.reject(new Error(message.error.message))
              } else {
                waiter.resolve(message.result)
              }
            }
          }
        } catch {
          // Ignore non-JSON lines while waiting for the JSON-RPC response.
        }
      }
      newline = stdoutBuffer.indexOf("\n")
    }
  })

  child.stdin.on("error", () => undefined)
  child.on("error", (error) => {
    closed = true
    failAll(error)
  })
  const exited = new Promise<void>((resolve) => {
    child.once("close", (code, signal) => {
      closed = true
      const detail = formatStderr(readStderr())
      const reason =
        detail ??
        (code !== null
          ? `MCP server exited with code ${code}`
          : signal !== null
            ? `MCP server terminated by ${signal}`
            : "MCP server closed the connection")
      failAll(new Error(reason))
      resolve()
    })
  })

  const send = (payload: Record<string, unknown>) =>
    new Promise<void>((resolve, reject) => {
      if (failure !== undefined) return reject(failure)
      if (closed || child.stdin.destroyed) return reject(new Error("MCP server closed stdin"))
      child.stdin.write(`${JSON.stringify(payload)}\n`, (error) =>
        error ? reject(error) : resolve(),
      )
    })

  const request = (id: number, method: string, params: Record<string, unknown>) =>
    new Promise<unknown>((resolve, reject) => {
      if (failure !== undefined) return reject(failure)
      const timer = setTimeout(() => {
        pending.delete(id)
        const detail = formatStderr(readStderr())
        reject(new Error(detail ?? `MCP ${method} timed out after ${requestTimeoutMs}ms`))
      }, requestTimeoutMs)
      pending.set(id, { resolve, reject, timer })
      void send({ jsonrpc: "2.0", id, method, params }).catch((error: unknown) => {
        if (!pending.delete(id)) return
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      })
    })

  try {
    await request(1, "initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "cohall-doctor", version },
    })
    await send({ jsonrpc: "2.0", method: "notifications/initialized" })
    const listed = await request(2, "tools/list", {})
    const tools = isRecord(listed) && Array.isArray(listed.tools) ? listed.tools : undefined
    if (tools === undefined || tools.length === 0) {
      return { status: "error", error: "MCP server exposed no tools" }
    }
    return { status: "ok", tool_count: tools.length }
  } catch (cause) {
    return { status: "error", error: cause instanceof Error ? cause.message : String(cause) }
  } finally {
    if (!child.stdin.destroyed) child.stdin.end()
    if (!closed) {
      const killTimer = setTimeout(() => {
        if (!closed) child.kill()
      }, shutdownGraceMs)
      killTimer.unref()
      await exited
      clearTimeout(killTimer)
    }
  }
}
