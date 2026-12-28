import { chmodSync, existsSync, lstatSync, mkdtempSync, renameSync, rmSync } from "node:fs"
import { dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { changeSnapshotKey, databaseKind, openCipher } from "./cipher.ts"
import { lockRelay } from "./database.ts"
import { assertRelayOwner, relayKey, restoreKey, syncPath, type RelayKey } from "./keys.ts"
import { relayDataDirectory } from "./paths.ts"

export { assertKeyOutside, deriveKey, findKey, syncPath, type RelayKey } from "./keys.ts"

const fileName = "cohall.db"

export const plaintextRelayWarning =
  "This relay saves history and backups in plaintext. Back up to private encrypted storage, stop the relay and run cohall relay encrypt. Conversion leaves existing backups unchanged."

export const storageStatus = (data_directory = relayDataDirectory()) => {
  const path = join(data_directory, fileName)
  const storage = databaseKind(path)
  if (storage === "new")
    return {
      data_directory,
      storage: "not initialized" as const,
      next: "Set COHALL_DATA_DIR to the directory used by the relay service.",
    }
  if (storage === "plaintext") return { data_directory, storage, next: plaintextRelayWarning }
  const key = relayKey(data_directory)
  openCipher(path, key, { readonly: true }).close()
  return {
    data_directory,
    storage,
    key_file: key.path,
    next: "Save a private copy of the key file separately from the data and backups.",
  }
}

const verifyDatabase = (path: string, key?: RelayKey) => {
  if (databaseKind(path) !== (key === undefined ? "plaintext" : "encrypted"))
    throw new Error("Unexpected relay database encryption state")
  const db =
    key === undefined
      ? new DatabaseSync(path, { readOnly: true })
      : openCipher(path, key, { readonly: true })
  try {
    db.exec("PRAGMA temp_store=MEMORY")
    const result =
      db instanceof DatabaseSync
        ? db.prepare("PRAGMA quick_check").get()?.quick_check
        : db.pragma("quick_check", { simple: true })
    if (result !== "ok") throw new Error("Relay database integrity check failed")
  } finally {
    db.close()
  }
}

export const backupDatabase = (source: string, destination: string, plaintext: boolean) => {
  const kind = databaseKind(source)
  if (kind === "new") throw new Error("Cannot back up an empty relay database")
  // Existing backup jobs must stay recoverable without a new key until the owner opts in.
  const key = kind === "encrypted" ? relayKey(dirname(source)) : undefined
  const db =
    key === undefined
      ? new DatabaseSync(source, { readOnly: true })
      : openCipher(source, key, { readonly: true })
  try {
    db.exec("PRAGMA temp_store=MEMORY")
    db.prepare("VACUUM INTO ?").run(destination)
  } finally {
    db.close()
  }
  chmodSync(destination, 0o600)
  if (key !== undefined && plaintext) changeSnapshotKey(destination, key, undefined)
  const backupKey = plaintext ? undefined : key
  verifyDatabase(destination, backupKey)
  syncPath(destination)
  return backupKey
}

export const prepareRestore = (directory: string, sourceKey?: RelayKey) => {
  const path = join(directory, fileName)
  verifyDatabase(path, sourceKey)
  if (sourceKey !== undefined) return restoreKey(directory, sourceKey).path
  const key = relayKey(directory, true)
  changeSnapshotKey(path, undefined, key)
  verifyDatabase(path, key)
  return key.path
}

export const encryptRelay = () => {
  const directory = relayDataDirectory()
  const path = join(directory, fileName)
  if (!existsSync(path)) throw new Error(`No relay database at ${path}. Check COHALL_DATA_DIR.`)
  assertRelayOwner(directory)
  const metadata = lstatSync(path)
  if (!metadata.isFile() || metadata.nlink !== 1)
    throw new Error(
      "Cannot replace a linked relay database. Restore a backup into a private directory instead.",
    )
  const lock = lockRelay(path)
  try {
    const kind = databaseKind(path)
    if (kind === "encrypted") return { ...storageStatus(), changed: false }
    if (kind === "new") throw new Error("Cannot migrate an empty relay database")
    const source = new DatabaseSync(path, { readOnly: true })
    try {
      const tables = source
        .prepare(
          "SELECT count(*) AS found FROM sqlite_schema WHERE type = 'table' AND name IN ('tasks', 'devices', 'threads', 'messages')",
        )
        .get()
      if (tables?.found !== 4)
        throw new Error("Expected a Cohall relay database. Check COHALL_DATA_DIR.")
    } finally {
      source.close()
    }
    const key = relayKey(directory, true)
    const scratch = mkdtempSync(join(directory, ".cohall-encrypt-"))
    try {
      const staged = join(scratch, fileName)
      // VACUUM INTO inherits the main connection's cipher, even when copying
      // an attached plaintext database. A crash can only leave encrypted pages.
      const db = openCipher(join(scratch, "main"), key)
      try {
        db.prepare("ATTACH DATABASE ? AS original KEY ''").run(path)
        // Fold in the WAL and refuse conversion while another reader is active.
        if (db.pragma("original.journal_mode=DELETE", { simple: true }) !== "delete")
          throw new Error("Stop the relay before encrypting its database")
        db.prepare("VACUUM original INTO ?").run(staged)
      } finally {
        db.close()
      }
      chmodSync(staged, 0o600)
      verifyDatabase(staged, key)
      syncPath(staged)
      for (const suffix of ["-wal", "-shm", "-journal"]) {
        if (existsSync(path + suffix))
          throw new Error("SQLite sidecar files remain. Stop the relay and retry.")
      }
      renameSync(staged, path)
      syncPath(directory, true)
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
    const status = storageStatus()
    return {
      ...status,
      changed: true,
      next: `${status.next} Earlier plaintext backups still contain readable history and the owner token. Make a new backup and check that "encrypted" is true.`,
    }
  } finally {
    lock.close()
  }
}
