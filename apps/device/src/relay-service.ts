import { spawnSync } from "node:child_process"
import { readdirSync, readlinkSync, statSync } from "node:fs"
import { dirname, join } from "node:path"

// Only status can discover a directory. Never infer the target for a write or an owner credential.
export const userRelayDirectory = (): string | undefined => {
  const result = spawnSync(
    "/usr/bin/systemctl",
    ["--user", "show", "--property=MainPID", "--value", "cohall-relay.service"],
    { encoding: "utf8", timeout: 1000, stdio: ["ignore", "pipe", "ignore"] },
  )
  if (result.status !== 0) return undefined
  return openRelayDirectory(result.stdout.trim())
}

export const openRelayDirectory = (pid: string): string | undefined => {
  if (!/^[1-9]\d*$/.test(pid)) return undefined
  const proc = `/proc/${pid}`
  try {
    if (statSync(proc).uid !== process.getuid?.()) return undefined
    // Inspect open filenames instead of the process environment, which can include tokens.
    const files = new Set<string>()
    for (const fd of readdirSync(join(proc, "fd"))) {
      try {
        const path = readlinkSync(join(proc, "fd", fd))
        if (path.endsWith("/cohall.db") || path.endsWith("/cohall.db.lock")) files.add(path)
      } catch (cause) {
        // Other descriptors, such as client sockets, can close during the lookup.
        if (!(cause instanceof Error && "code" in cause && cause.code === "ENOENT")) throw cause
      }
    }
    const [database, second] = [...files].filter((path) => files.has(path + ".lock"))
    return database && !second ? dirname(database) : undefined
  } catch (cause) {
    // The service may be stopping, or /proc may hide its file descriptors.
    if (
      cause instanceof Error &&
      "code" in cause &&
      (cause.code === "ENOENT" || cause.code === "EACCES" || cause.code === "EPERM")
    )
      return undefined
    throw cause
  }
}
