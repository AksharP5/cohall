import type Sqlite from "better-sqlite3-multiple-ciphers"
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs"
import { createRequire } from "node:module"
import { deriveKey, type RelayKey } from "./keys.ts"

declare const __COHALL_PACKAGED__: boolean
const load = createRequire(import.meta.url)
const sqliteHeader = Buffer.from("SQLite format 3\0")

export const databaseKind = (path: string): "new" | "plaintext" | "encrypted" => {
  let descriptor: number
  try {
    descriptor = openSync(
      path,
      constants.O_RDONLY | (process.platform === "win32" ? 0 : constants.O_NONBLOCK),
    )
  } catch (cause) {
    if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") return "new"
    throw cause
  }
  try {
    const metadata = fstatSync(descriptor)
    if (!metadata.isFile()) throw new Error(`Expected a regular database file: ${path}`)
    if (metadata.size === 0) return "new"
    const header = Buffer.alloc(sqliteHeader.length)
    if (readSync(descriptor, header) !== header.length)
      throw new Error("Incomplete relay database header")
    return header.equals(sqliteHeader) ? "plaintext" : "encrypted"
  } finally {
    closeSync(descriptor)
  }
}

// SQLCipher accepts a random 256-bit raw key. Pass it as a buffer, outside SQL and logs.
const rawKey = (key: RelayKey) => Buffer.from(`x'${deriveKey(key, "database").toString("hex")}'`)

export const openCipher = (
  path: string,
  key: RelayKey | undefined,
  options: Sqlite.Options = {},
): Sqlite.Database => {
  let database: Sqlite.Database
  try {
    const Driver: typeof Sqlite = load(
      typeof __COHALL_PACKAGED__ !== "undefined" && __COHALL_PACKAGED__
        ? "./sqlite/lib/index.js"
        : "better-sqlite3-multiple-ciphers",
    )
    database = new Driver(path, options)
  } catch (cause) {
    if (
      cause instanceof Error &&
      "code" in cause &&
      (cause.code === "ERR_DLOPEN_FAILED" || cause.code === "MODULE_NOT_FOUND")
    )
      throw new Error(
        `Could not load relay encryption on ${process.platform}/${process.arch}. Use x64 or ARM64 Linux (glibc 2.34+ or musl), macOS or Windows. ${cause.message}`,
        { cause },
      )
    throw cause
  }
  try {
    database.pragma("cipher='sqlcipher'")
    database.pragma("legacy=4")
    if (key !== undefined && database.key(rawKey(key)) !== 0)
      throw new Error("Could not apply the relay key")
    database.pragma("temp_store=MEMORY")
    database.pragma("synchronous=FULL")
    database.prepare("SELECT count(*) FROM sqlite_schema").get()
    return database
  } catch (cause) {
    database.close()
    if (cause instanceof Error && "code" in cause && cause.code === "SQLITE_NOTADB")
      throw new Error(
        "Cannot open the relay database. Check the key and the integrity of the database.",
      )
    throw cause
  }
}

export const changeSnapshotKey = (
  path: string,
  from: RelayKey | undefined,
  to: RelayKey | undefined,
) => {
  const database = openCipher(path, from, { fileMustExist: true })
  try {
    database.pragma("journal_mode=DELETE")
    if (database.rekey(to === undefined ? Buffer.alloc(0) : rawKey(to)) !== 0)
      throw new Error("Could not change the relay snapshot key")
  } finally {
    database.close()
  }
  if (databaseKind(path) !== (to === undefined ? "plaintext" : "encrypted"))
    throw new Error("Unexpected snapshot encryption state")
}
