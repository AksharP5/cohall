import { closeSync, mkdirSync, mkdtempSync, openSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { openRelayDirectory } from "./relay-service.ts"

it.skipIf(process.platform !== "linux")(
  "identifies only one open database with a matching relay lock",
  () => {
    const root = mkdtempSync(join(tmpdir(), "cohall-service-"))
    const other = join(root, "other")
    const pid = String(process.pid)
    const files: number[] = []
    try {
      mkdirSync(other)
      files.push(openSync(join(root, "cohall.db"), "wx"))
      files.push(openSync(join(other, "cohall.db.lock"), "wx"))
      expect(openRelayDirectory(pid)).toBeUndefined()
      files.push(openSync(join(root, "cohall.db.lock"), "wx"))
      expect(openRelayDirectory(pid)).toBe(root)
      files.push(openSync(join(other, "cohall.db"), "wx"))
      expect(openRelayDirectory(pid)).toBeUndefined()
    } finally {
      for (const fd of files) closeSync(fd)
      rmSync(root, { recursive: true })
    }
  },
)
