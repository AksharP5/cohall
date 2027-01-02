import { appendFileSync, existsSync, fstatSync, renameSync, statSync } from "node:fs"
import { format } from "node:util"
import { configurationPath } from "./config.ts"

const maxLogBytes = 1024 * 1024
const workerLogPath = () => `${configurationPath()}.log`

export const existingWorkerLog = () => {
  const path = workerLogPath()
  return existsSync(path) ? path : undefined
}

const journalHasOutput = () => {
  if (process.env.JOURNAL_STREAM === undefined) return false
  // Programs started from a service inherit this variable without writing to the journal.
  try {
    const { dev, ino } = fstatSync(process.stderr.fd)
    return process.env.JOURNAL_STREAM === `${dev}:${ino}`
  } catch {
    return false
  }
}

/** Date and save the worker's output unless a terminal or systemd's journal already has it. */
export const keepWorkerLog = (maxBytes = maxLogBytes): void => {
  if (process.stderr.isTTY || journalHasOutput()) return
  const path = workerLogPath()
  let size = 0
  try {
    const current = statSync(path).size
    if (current > maxBytes) renameSync(path, `${path}.old`)
    else size = current
  } catch {
    // The first start has no log yet.
  }
  for (const method of ["log", "error"] as const) {
    const write = console[method].bind(console)
    console[method] = (...values: ReadonlyArray<unknown>) => {
      const line = `${new Date().toISOString()} ${format(...values)}`
      write(line)
      const entry = `${line}\n`
      const entryBytes = Buffer.byteLength(entry)
      try {
        if (size > 0 && size + entryBytes > maxBytes) {
          try {
            renameSync(path, `${path}.old`)
          } catch {
            // The current log may have been removed or rotated externally.
          }
          size = 0
        }
        appendFileSync(path, entry, { mode: 0o600 })
        size += entryBytes
      } catch {
        // A full disk must not stop the worker.
      }
    }
  }
}
