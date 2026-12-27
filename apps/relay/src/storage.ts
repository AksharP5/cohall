import { chmodSync, copyFileSync, existsSync, mkdtempSync, renameSync, rmSync } from "node:fs"
import { dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { changeSnapshotKey, databaseKind, openCipher } from "./cipher.ts"
import { lockRelay } from "./database.ts"
import { relayKey, restoreKey, syncPath, type RelayKey } from "./keys.ts"
import { relayDataDirectory } from "./paths.ts"

export { deriveKey, findKey, syncPath, type RelayKey } from "./keys.ts"

const fileName = "cohall.db"

export const storageStatus = () => {
  const data_directory = relayDataDirectory()
  const path = join(data_directory, fileName)
  const storage = databaseKind(path)
  if (storage === "new") return { data_directory, storage: "not initialized" as const }
  if (storage === "plaintext")
    return {
      data_directory,
      storage,
      next: "Back up the relay, stop it and run cohall relay encrypt.",
    }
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
  const db = openCipher(path, key, { readonly: true })
  try {
    if (db.pragma("quick_check", { simple: true }) !== "ok")
      throw new Error("Relay database integrity check failed")
  } finally {
    db.close()
  }
}

const snapshot = (
  source: string,
  destination: string,
  key: RelayKey | undefined,
  offline: boolean,
) => {
  const db =
    key === undefined
      ? new DatabaseSync(source, { readOnly: !offline })
      : openCipher(source, key, { readonly: true })
  try {
    db.exec("PRAGMA temp_store=MEMORY")
    if (offline) {
      if (!(db instanceof DatabaseSync)) throw new Error("Expected a plaintext relay")
      // Fold in the WAL, and refuse to replace the file while another connection is using it.
      const result = db.prepare("PRAGMA journal_mode=DELETE").get()
      if (result?.journal_mode !== "delete")
        throw new Error("Stop the relay before encrypting its database")
    }
    db.prepare("VACUUM INTO ?").run(destination)
  } finally {
    db.close()
  }
  chmodSync(destination, 0o600)
}

export const backupDatabase = (source: string, destination: string, plaintext: boolean) => {
  const directory = dirname(source)
  const kind = databaseKind(source)
  const existing = kind === "encrypted" ? relayKey(directory) : undefined
  const key = plaintext
    ? undefined
    : (existing ?? relayKey(directory, process.env.COHALL_RELAY_KEY_FILE === undefined))
  if (existing === undefined && key !== undefined) {
    // A legacy relay can only vacuum to plaintext. Encrypt inside its private directory
    // before writing a single byte to the backup destination.
    const scratch = mkdtempSync(join(directory, ".cohall-snapshot-"))
    try {
      const staged = join(scratch, fileName)
      snapshot(source, staged, undefined, false)
      changeSnapshotKey(staged, undefined, key)
      copyFileSync(staged, destination)
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  } else {
    snapshot(source, destination, existing, false)
    if (existing !== undefined && plaintext) changeSnapshotKey(destination, existing, undefined)
  }
  verifyDatabase(destination, key)
  syncPath(destination)
  return key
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
  const lock = lockRelay(path)
  try {
    const kind = databaseKind(path)
    if (kind === "encrypted") return { ...storageStatus(), changed: false }
    if (kind === "new") throw new Error("Cannot migrate an empty relay database")
    const key = relayKey(directory, true)
    const scratch = mkdtempSync(join(directory, ".cohall-encrypt-"))
    try {
      const staged = join(scratch, fileName)
      snapshot(path, staged, undefined, true)
      changeSnapshotKey(staged, undefined, key)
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
    return { ...storageStatus(), changed: true }
  } finally {
    lock.close()
  }
}
