import { RelayClient, RelayRequestError } from "@cohall/client"
import {
  SocketEvent,
  Timestamp,
  assertOwnerToken,
  maxAuthTokenBytes,
  version,
} from "@cohall/protocol"
import { Effect, Schema } from "effect"
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"
import { createReadStream } from "node:fs"
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import {
  assertKeyOutside,
  backupDatabase,
  deriveKey,
  findKey,
  prepareRestore,
  syncPath,
  type RelayKey,
} from "@cohall/relay/storage"
import { WebSocket } from "ws"
import {
  StoredConfiguration,
  isLoopback,
  normalizeRelayUrl,
  configurationForUpdate,
  relayDataDirectory,
} from "./config.ts"
import { restartDeviceService, type DeviceServiceRestart } from "./service.ts"

const sha256 = Schema.String.check(
  Schema.isPattern(/^[a-f0-9]{64}$/, { expected: "a lowercase SHA-256 digest" }),
)

const RelayBackupManifest = Schema.Struct({
  formatVersion: Schema.Literal(1),
  cohallVersion: Schema.NonEmptyString,
  createdAt: Timestamp,
  databaseSha256: sha256,
  ownerTokenSha256: sha256,
})
const EncryptedManifest = Schema.Struct({
  formatVersion: Schema.Literal(2),
  keyId: sha256,
  nonce: Schema.String.check(Schema.isPattern(/^[a-f0-9]{24}$/)),
  tag: Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/)),
  ciphertext: Schema.String.check(Schema.isPattern(/^(?:[a-f0-9]{2})+$/)),
})
const Metadata = Schema.Struct({
  cohallVersion: Schema.NonEmptyString,
  createdAt: Timestamp,
  databaseSha256: sha256,
  ownerToken: Schema.NonEmptyString,
})
const decodeManifest = Schema.decodeUnknownSync(
  Schema.Union([RelayBackupManifest, EncryptedManifest]),
  { onExcessProperty: "error" },
)

const sealManifest = (key: RelayKey, metadata: typeof Metadata.Type) => {
  const nonce = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", deriveKey(key, "backup", nonce), nonce)
  cipher.setAAD(Buffer.from(`Cohall backup v2 ${key.id}`))
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(metadata), "utf8"),
    cipher.final(),
  ])
  return EncryptedManifest.make({
    formatVersion: 2,
    keyId: key.id,
    nonce: nonce.toString("hex"),
    tag: cipher.getAuthTag().toString("hex"),
    ciphertext: ciphertext.toString("hex"),
  })
}

const openManifest = (key: RelayKey, manifest: typeof EncryptedManifest.Type) => {
  const nonce = Buffer.from(manifest.nonce, "hex")
  const decipher = createDecipheriv("aes-256-gcm", deriveKey(key, "backup", nonce), nonce, {
    authTagLength: 16,
  })
  decipher.setAAD(Buffer.from(`Cohall backup v2 ${key.id}`))
  decipher.setAuthTag(Buffer.from(manifest.tag, "hex"))
  try {
    const plaintext = Buffer.concat([decipher.update(manifest.ciphertext, "hex"), decipher.final()])
    return Schema.decodeUnknownSync(Metadata)(JSON.parse(plaintext.toString("utf8")))
  } catch {
    throw new Error("Relay backup authentication failed. Check the recovery key and backup.")
  }
}

const exists = (path: string): Promise<boolean> =>
  lstat(path)
    .then(() => true)
    .catch((cause: unknown) => {
      if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") return false
      throw cause
    })

const digest = async (path: string): Promise<string> => {
  const hash = createHash("sha256")
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk)
  }
  return hash.digest("hex")
}

const verifyBackupMember = async (path: string, maximumBytes?: number): Promise<void> => {
  const metadata = await lstat(path)
  if (!metadata.isFile()) {
    throw new Error(`Relay backup member must be a regular file: ${path}`)
  }
  if (maximumBytes !== undefined && metadata.size > maximumBytes) {
    throw new Error(`Relay backup member exceeds ${maximumBytes} bytes: ${path}`)
  }
}

const readManifest = async (path: string) => {
  await verifyBackupMember(path, 16_384)
  const text = await readFile(path, "utf8")
  try {
    return decodeManifest(JSON.parse(text))
  } catch {
    throw new Error("Invalid or unsupported relay backup manifest")
  }
}

const verifyBackupDestinationParent = async (path: string): Promise<void> => {
  if (process.platform === "win32") {
    return
  }
  for (let current = await realpath(path); ; current = dirname(current)) {
    const metadata = await stat(current)
    const writableByOthers = (metadata.mode & 0o022) !== 0
    const sticky = (metadata.mode & 0o1000) !== 0
    if (writableByOthers && !sticky) {
      throw new Error(
        `Backup destination ancestors must not be group- or world-writable unless they use the sticky bit: ${current}`,
      )
    }
    const parent = dirname(current)
    if (parent === current) {
      return
    }
  }
}

const ownerToken = async (dataDirectory: string): Promise<string> => {
  const path = join(dataDirectory, "owner-token")
  const configured = process.env.COHALL_TOKEN
  if (configured !== undefined) {
    return configured
  }
  if (!(await exists(path))) {
    throw new Error(
      `Relay owner token was not found at ${path}. Set COHALL_TOKEN to the token the relay runs with.`,
    )
  }
  if ((await stat(path)).size > maxAuthTokenBytes + 2) {
    throw new Error("Relay owner token file exceeds its size limit")
  }
  return (await readFile(path, "utf8")).trim()
}

export interface RelayBackupResult {
  readonly backup_directory: string
  readonly database: string
  readonly created_at: Timestamp
  readonly encrypted: boolean
  readonly key_file?: string
  readonly warning: string
}

export const backupRelay = async (
  destinationInput: string,
  options: { readonly plaintext?: boolean } = {},
): Promise<RelayBackupResult> => {
  const sourceDirectory = relayDataDirectory()
  const sourceDatabase = join(sourceDirectory, "cohall.db")
  if (!(await exists(sourceDatabase))) {
    throw new Error(
      `Relay database was not found at ${sourceDatabase}. Set COHALL_DATA_DIR to the data directory the relay uses.`,
    )
  }
  const destination = resolve(destinationInput)
  if (await exists(destination)) {
    throw new Error(`Backup destination already exists: ${destination}`)
  }
  await verifyBackupDestinationParent(dirname(destination))
  await mkdir(destination, { mode: 0o700 })
  try {
    const databasePath = join(destination, "cohall.db")
    const ownerTokenPath = join(destination, "owner-token")
    const token = await ownerToken(sourceDirectory)
    assertOwnerToken(token)
    const key = backupDatabase(sourceDatabase, databasePath, options.plaintext === true)
    const createdAt = Timestamp.make(new Date().toISOString())
    const metadata = {
      cohallVersion: version,
      createdAt,
      databaseSha256: await digest(databasePath),
    }
    let manifest
    if (key === undefined) {
      await writeFile(ownerTokenPath, `${token}\n`, { mode: 0o600, flag: "wx" })
      syncPath(ownerTokenPath)
      manifest = RelayBackupManifest.make({
        formatVersion: 1,
        ...metadata,
        ownerTokenSha256: await digest(ownerTokenPath),
      })
    } else {
      manifest = sealManifest(key, { ...metadata, ownerToken: token })
    }
    const manifestPath = join(destination, "manifest.json")
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, {
      mode: 0o600,
      flag: "wx",
    })
    syncPath(manifestPath)
    syncPath(destination, true)
    syncPath(dirname(destination), true)
    return {
      backup_directory: destination,
      database: databasePath,
      created_at: createdAt,
      encrypted: key !== undefined,
      ...(key === undefined ? {} : { key_file: key.path }),
      warning:
        key === undefined
          ? "This backup contains relay credentials and task history in plaintext. Encrypt it before transfer or storage."
          : "Save a private copy of the recovery key file separately. Restoring the credentials and history requires that key.",
    }
  } catch (cause) {
    await rm(destination, { recursive: true, force: true })
    throw cause
  }
}

export interface RelayRestoreResult {
  readonly restored: true
  readonly data_directory: string
  readonly backup_version: string
  readonly key_file: string
  readonly next: string
}

export const restoreRelay = async (
  sourceInput: string,
  keyFile?: string,
): Promise<RelayRestoreResult> => {
  const source = resolve(sourceInput)
  const sourceDatabase = join(source, "cohall.db")
  const sourceOwnerToken = join(source, "owner-token")
  const sourceManifest = join(source, "manifest.json")
  for (const path of [sourceDatabase, sourceManifest]) {
    if (!(await exists(path))) {
      throw new Error(`Relay backup is missing ${basename(path)}`)
    }
  }
  await verifyBackupMember(sourceDatabase)

  const target = relayDataDirectory()
  if (await exists(target)) {
    throw new Error(
      `Relay data directory already exists: ${target}. Restore into a new COHALL_DATA_DIR.`,
    )
  }
  const parent = dirname(target)
  await mkdir(parent, { recursive: true, mode: 0o700 })
  await verifyBackupDestinationParent(parent)
  assertKeyOutside(target)
  assertKeyOutside(source)
  const staging = await mkdtemp(join(parent, `.${basename(target)}.restore-`))
  let backupVersion: string
  let installedKey: string
  try {
    await chmod(staging, 0o700)
    const databasePath = join(staging, "cohall.db")
    const ownerTokenPath = join(staging, "owner-token")
    const manifestPath = join(staging, "migration-manifest.json")
    await verifyBackupMember(sourceManifest, 16_384)
    await copyFile(sourceManifest, manifestPath)
    await chmod(manifestPath, 0o600)
    const manifest = await readManifest(manifestPath)
    let key: RelayKey | undefined
    let expected: string
    let token: string
    if (manifest.formatVersion === 2) {
      key = findKey(manifest.keyId, keyFile)
      const metadata = openManifest(key, manifest)
      token = metadata.ownerToken
      expected = metadata.databaseSha256
      backupVersion = metadata.cohallVersion
    } else {
      if (keyFile !== undefined)
        throw new Error(
          "This legacy plaintext backup does not use a recovery key. Omit --key-file.",
        )
      if (!(await exists(sourceOwnerToken))) throw new Error("Relay backup is missing owner-token")
      await verifyBackupMember(sourceOwnerToken, maxAuthTokenBytes + 2)
      const bytes = await readFile(sourceOwnerToken)
      if (createHash("sha256").update(bytes).digest("hex") !== manifest.ownerTokenSha256)
        throw new Error("Relay backup checksum verification failed")
      token = bytes.toString("utf8").trim()
      expected = manifest.databaseSha256
      backupVersion = manifest.cohallVersion
    }
    assertOwnerToken(token)
    await copyFile(sourceDatabase, databasePath)
    await chmod(databasePath, 0o600)
    if ((await digest(databasePath)) !== expected)
      throw new Error("Relay backup checksum verification failed")
    installedKey = prepareRestore(staging, key)
    await writeFile(ownerTokenPath, `${token}\n`, { mode: 0o600, flag: "wx" })
    for (const path of [ownerTokenPath, databasePath, manifestPath]) syncPath(path)
    syncPath(staging, true)
    if (await exists(target)) throw new Error(`Relay data directory already exists: ${target}`)
    await rename(staging, target)
    syncPath(parent, true)
  } catch (cause) {
    await rm(staging, { recursive: true, force: true })
    throw cause
  }
  return {
    restored: true,
    data_directory: target,
    backup_version: backupVersion,
    key_file: installedKey,
    next: "Save a private copy of the key file separately. For a move, start the relay at its new address and run `cohall relay use <new-url>` on each client and device. Leave test restores stopped.",
  }
}

const websocketUrl = (relayUrl: string): string => {
  const url = new URL(relayUrl)
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  url.pathname = "/ws/device"
  return url.toString()
}

const verifyClientCredential = async (relayUrl: string, token: string): Promise<void> => {
  await Effect.runPromise(RelayClient.make({ baseUrl: relayUrl, token }).deviceVersions())
}

const verifyLegacyDeviceCredential = (relayUrl: string, token: string): Promise<void> =>
  new Promise((resolvePromise, reject) => {
    const socket = new WebSocket(websocketUrl(relayUrl), {
      handshakeTimeout: 10_000,
      maxPayload: 1024 * 1024,
      perMessageDeflate: false,
    })
    let settled = false
    const finish = (error?: Error): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timeout)
      socket.terminate()
      if (error === undefined) {
        resolvePromise()
        return
      }
      reject(error)
    }
    const timeout = setTimeout(
      () => finish(new Error("Timed out while verifying the device credential")),
      10_000,
    )
    socket.once("open", () => {
      socket.send(JSON.stringify(SocketEvent.make({ _tag: "Authenticate", token })))
    })
    socket.on("message", (data) => {
      try {
        const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(data.toString()) as unknown)
        if (event._tag === "Connected") {
          finish()
        } else if (event._tag === "Error") {
          finish(new Error(event.message))
        }
      } catch (cause) {
        finish(new Error(`New relay returned an invalid device response: ${String(cause)}`))
      }
    })
    socket.once("error", (cause) => finish(cause))
    socket.once("close", () => finish(new Error("New relay rejected the stored device credential")))
  })

const verifyDeviceCredential = (relayUrl: string, token: string): Promise<void> =>
  Effect.runPromise(
    RelayClient.make({ baseUrl: relayUrl, token }).verifyDeviceCredential().pipe(Effect.asVoid),
  ).catch((cause: unknown) => {
    // Older relays can reject device HTTP authentication before checking for a missing route.
    if (cause instanceof RelayRequestError && (cause.status === 401 || cause.status === 404)) {
      return verifyLegacyDeviceCredential(relayUrl, token)
    }
    throw cause
  })

export interface RelaySwitchResult {
  readonly updated: boolean
  readonly relay_url: string
  readonly verified_roles: ReadonlyArray<"client" | "device">
  readonly service: DeviceServiceRestart
  readonly warning?: string
}

export const switchRelay = async (options: {
  readonly relayUrl: string
  readonly restart: boolean
  readonly allowHttp?: boolean
  readonly verifyClient?: (relayUrl: string, token: string) => Promise<void>
  readonly verifyDevice?: (relayUrl: string, token: string) => Promise<void>
  readonly restartService?: () => Promise<DeviceServiceRestart>
}): Promise<RelaySwitchResult> => {
  if (process.env.COHALL_RELAY_URL !== undefined) {
    throw new Error("Unset COHALL_RELAY_URL before changing the stored relay URL")
  }
  const profile = await configurationForUpdate()
  const configuration = profile.current
  if (configuration === undefined) {
    throw new Error("This user has no stored Cohall configuration")
  }
  const relayUrl = normalizeRelayUrl(options.relayUrl)
  const parsedRelayUrl = new URL(relayUrl)
  if (
    parsedRelayUrl.protocol === "http:" &&
    !isLoopback(parsedRelayUrl) &&
    options.allowHttp !== true
  ) {
    throw new Error(
      "Refusing to send stored credentials over remote HTTP. Use HTTPS, or --allow-http only on an independently encrypted private network.",
    )
  }
  const clientTokens = [configuration.clientToken, process.env.COHALL_CLIENT_TOKEN].filter(
    (token): token is string => token !== undefined,
  )
  const deviceTokens = [configuration.deviceToken, process.env.COHALL_DEVICE_TOKEN].filter(
    (token): token is string => token !== undefined,
  )
  if (clientTokens.length === 0 && deviceTokens.length === 0) {
    throw new Error("This configuration has no client or device credentials to verify")
  }
  const roles: Array<"client" | "device"> = []
  if (clientTokens.length > 0) {
    for (const token of new Set(clientTokens)) {
      await (options.verifyClient ?? verifyClientCredential)(relayUrl, token)
    }
    roles.push("client")
  }
  if (deviceTokens.length > 0) {
    for (const token of new Set(deviceTokens)) {
      await (options.verifyDevice ?? verifyDeviceCredential)(relayUrl, token)
    }
    roles.push("device")
  }
  const updated = configuration.relayUrl !== relayUrl
  if (updated) {
    await profile.update(async () => ({
      configuration: Schema.decodeUnknownSync(StoredConfiguration)({ ...configuration, relayUrl }),
    }))
  } else {
    await profile.check()
  }
  let service: DeviceServiceRestart = { running: false, restarted: false }
  let warning: string | undefined
  if (options.restart && deviceTokens.length > 0) {
    service = await (options.restartService ?? restartDeviceService)().catch((cause: unknown) => {
      warning = `Relay URL is saved, but the device service could not restart: ${cause instanceof Error ? cause.message : String(cause)}. Retry cohall relay use ${relayUrl} to restart an active worker.`
      return { running: true, restarted: false }
    })
  }
  return {
    updated,
    relay_url: relayUrl,
    verified_roles: roles,
    service,
    ...(warning === undefined ? {} : { warning }),
  }
}
