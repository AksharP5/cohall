import { createHash, hkdfSync, randomBytes, randomUUID } from "node:crypto"
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { defaultConfigDirectory } from "./paths.ts"

const digest = (key: Buffer) => createHash("sha256").update(key).digest("hex")
const keyIdName = "cohall.key-id"
const hex = /^[a-f0-9]{64}$/

export interface RelayKey {
  readonly id: string
  readonly path: string
  readonly bytes: Buffer
}

export const deriveKey = (
  key: RelayKey,
  purpose: "database" | "backup",
  salt: Buffer = Buffer.alloc(0),
) => Buffer.from(hkdfSync("sha256", key.bytes, salt, `Cohall ${purpose} v1`, 32))

const absolute = (value: string, variable: string) => {
  if (!isAbsolute(value)) throw new Error(`${variable} must be an absolute path`)
  return resolve(value)
}

const keyDirectory = () =>
  process.env.COHALL_RELAY_KEY_DIR === undefined
    ? join(defaultConfigDirectory(), "relay-keys")
    : absolute(process.env.COHALL_RELAY_KEY_DIR, "COHALL_RELAY_KEY_DIR")

const configuredFile = () =>
  process.env.COHALL_RELAY_KEY_FILE === undefined
    ? undefined
    : absolute(process.env.COHALL_RELAY_KEY_FILE, "COHALL_RELAY_KEY_FILE")

const assertSeparate = (dataDirectory: string, path: string) => {
  const delta = relative(realpathSync(dataDirectory), realpathSync(path))
  if (!isAbsolute(delta) && delta !== ".." && !delta.startsWith(".." + sep))
    throw new Error(
      "Keep the relay key outside COHALL_DATA_DIR. Set COHALL_RELAY_KEY_DIR to a separate private directory.",
    )
}

const readHex = (path: string, secret: boolean) => {
  const flags =
    constants.O_RDONLY |
    (process.platform === "win32" ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK)
  const descriptor = openSync(path, flags)
  try {
    const file = fstatSync(descriptor)
    if (!file.isFile() || file.size < 64 || file.size > 66 || lstatSync(path).isSymbolicLink())
      throw new Error(`Invalid relay ${secret ? "key" : "key ID"} file: ${path}`)
    if (
      secret &&
      process.platform !== "win32" &&
      ((file.mode & 0o077) !== 0 || (process.getuid?.() !== 0 && file.uid !== process.getuid?.()))
    )
      throw new Error(`Relay key must be private to the relay user (chmod 600): ${path}`)
    const value = readFileSync(descriptor, "utf8").replace(/\r?\n$/, "")
    if (!hex.test(value)) throw new Error(`Expected 64 lowercase hex digits in ${path}`)
    return value
  } finally {
    closeSync(descriptor)
  }
}

export const syncPath = (path: string, directory = false) => {
  if (directory && process.platform === "win32") return
  const descriptor = openSync(path, process.platform === "win32" ? "r+" : "r")
  try {
    fsyncSync(descriptor)
  } finally {
    closeSync(descriptor)
  }
}

// A power failure must never leave a database relying on a partially written key.
const publish = (path: string, value: string) => {
  const temporary = join(dirname(path), `.cohall-key-${randomUUID()}.tmp`)
  const descriptor = openSync(temporary, "wx", 0o600)
  try {
    try {
      writeFileSync(descriptor, value + "\n")
      fsyncSync(descriptor)
    } finally {
      closeSync(descriptor)
    }
    try {
      linkSync(temporary, path)
    } catch (cause) {
      if (!(cause instanceof Error && "code" in cause && cause.code === "EEXIST")) throw cause
    }
    syncPath(dirname(path), true)
  } finally {
    unlinkSync(temporary)
  }
}

const readKey = (path: string, id?: string): RelayKey => {
  let bytes: Buffer
  try {
    bytes = Buffer.from(readHex(path, true), "hex")
  } catch (cause) {
    if (cause instanceof Error && "code" in cause && cause.code === "ENOENT")
      throw new Error(
        `Missing relay key at ${path}. Restore the original key file or set COHALL_RELAY_KEY_FILE to its location.`,
      )
    throw cause
  }
  const actual = digest(bytes)
  if (id !== undefined && id !== actual)
    throw new Error("Wrong relay key. Use the original recovery key file.")
  return { id: actual, bytes, path }
}

const saveManagedKey = (dataDirectory: string, bytes: Buffer): RelayKey => {
  const directory = keyDirectory()
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  assertSeparate(dataDirectory, directory)
  const metadata = lstatSync(directory)
  if (
    !metadata.isDirectory() ||
    (process.platform !== "win32" &&
      ((metadata.mode & 0o077) !== 0 ||
        (process.getuid?.() !== 0 && metadata.uid !== process.getuid?.())))
  )
    throw new Error(`Use a private relay key directory (chmod 700): ${directory}`)
  const id = digest(bytes)
  const path = join(directory, id + ".key")
  publish(path, bytes.toString("hex"))
  return readKey(path, id)
}

export const findKey = (id: string, file?: string): RelayKey => {
  if (!hex.test(id)) throw new Error("Invalid relay key ID")
  return readKey(file ?? configuredFile() ?? join(keyDirectory(), id + ".key"), id)
}

const rememberKey = (directory: string, key: RelayKey) => {
  assertSeparate(directory, key.path)
  const path = join(directory, keyIdName)
  publish(path, key.id)
  const selected = readHex(path, false)
  // Two first backups can race. Reuse the winner's key in both archives.
  return selected === key.id ? key : findKey(selected)
}

export const restoreKey = (directory: string, key: RelayKey) => {
  const external = configuredFile()
  return rememberKey(
    directory,
    external === undefined ? saveManagedKey(directory, key.bytes) : readKey(external, key.id),
  )
}

export const relayKey = (directory: string, create = false): RelayKey => {
  const marker = join(directory, keyIdName)
  const configured = configuredFile()
  if (lstatSync(marker, { throwIfNoEntry: false }) !== undefined) {
    const key = findKey(readHex(marker, false))
    assertSeparate(directory, key.path)
    return key
  }
  if (!create && configured === undefined)
    throw new Error(
      `Missing ${marker}. Restore the relay key ID or set COHALL_RELAY_KEY_FILE to the original key file.`,
    )
  const key =
    configured === undefined ? saveManagedKey(directory, randomBytes(32)) : readKey(configured)
  if (create) return rememberKey(directory, key)
  assertSeparate(directory, key.path)
  return key
}
