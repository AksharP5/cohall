import type { Stats } from "node:fs"
import { open } from "node:fs/promises"

export const matchesOpenFile = async (
  path: string,
  entry: Stats,
  opened: Stats,
): Promise<boolean> => {
  if (entry.ino !== opened.ino) return false
  if (entry.dev === opened.dev) return true
  // Early Node 24 on Windows can return zero for a path's volume ID. Compare two handles.
  if (process.platform !== "win32" || entry.dev !== 0) return false
  const current = await open(path, "r").catch((cause: unknown) => {
    if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") return undefined
    throw cause
  })
  if (current === undefined) return false
  try {
    const identity = await current.stat()
    return identity.dev === opened.dev && identity.ino === opened.ino
  } finally {
    await current.close()
  }
}
