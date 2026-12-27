import { assertOwnerToken, maxAuthTokenBytes } from "@cohall/protocol"
import { Effect, Schema, Struct } from "effect"
import { randomUUID } from "node:crypto"
import { constants } from "node:fs"
import { link, lstat, mkdir, open, opendir, readFile, unlink } from "node:fs/promises"
import { platform } from "node:os"
import { join } from "node:path"
import { relayDataDirectory } from "./paths.ts"
export { defaultDataDirectory } from "./paths.ts"

export const RelayConfiguration = Schema.Struct({
  host: Schema.NonEmptyString,
  port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 })),
  token: Schema.String.check(Schema.isMinLength(32), Schema.isMaxLength(maxAuthTokenBytes)),
  dataDirectory: Schema.NonEmptyString,
  databasePath: Schema.NonEmptyString,
  allowRemote: Schema.Boolean,
  historyTaskLimit: Schema.Union([
    Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 100_000 })),
    Schema.Literal("unlimited"),
  ]),
  historyDays: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
})
export interface RelayConfiguration extends Schema.Schema.Type<typeof RelayConfiguration> {}
const RelaySettings = RelayConfiguration.mapFields(Struct.omit(["token"]))

const prepareDataDirectory = async (path: string): Promise<void> => {
  await mkdir(path, { recursive: true, mode: 0o700 })
  if (platform() === "win32") return
  const directory = await open(path, constants.O_RDONLY | constants.O_DIRECTORY)
  try {
    const original = await directory.stat()
    const unsafe = new Error(
      `Use a private relay data directory owned by the relay user. Set COHALL_DATA_DIR to a new folder, or verify that ${path} is dedicated to Cohall before setting its permissions to 700.`,
    )
    if (original.uid !== process.getuid?.()) throw unsafe
    if ((original.mode & 0o077) === 0) return
    const entries = await opendir(path, { bufferSize: 1 })
    try {
      const first = await entries.read()
      const current = await lstat(path)
      if (!current.isDirectory() || current.dev !== original.dev || current.ino !== original.ino)
        throw unsafe
      // A concurrent first start may already have secured the directory and published its token.
      if ((current.mode & 0o077) === 0) return
      if (first !== null) throw unsafe
      await directory.chmod(0o700)
      if (((await directory.stat()).mode & 0o077) !== 0)
        throw new Error(
          "This filesystem did not apply private permissions. Set COHALL_DATA_DIR to a folder on a filesystem that supports mode 700.",
        )
    } finally {
      await entries.close()
    }
  } finally {
    await directory.close()
  }
}

const generatedToken = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("")

const readToken = async (path: string): Promise<string> => {
  const token = (await readFile(path, "utf8")).trim()
  assertOwnerToken(token)
  return token
}

const tokenFrom = async (path: string): Promise<string> => {
  try {
    return await readToken(path)
  } catch (cause) {
    if (!(cause instanceof Error && "code" in cause && cause.code === "ENOENT")) throw cause
  }
  const token = generatedToken()
  const temporaryPath = `${path}.${randomUUID()}.tmp`
  const temporaryFile = await open(temporaryPath, "wx", 0o600)
  try {
    try {
      await temporaryFile.writeFile(`${token}\n`)
      if (platform() !== "win32") await temporaryFile.chmod(0o600)
    } finally {
      await temporaryFile.close()
    }
    // Publish the complete file without replacing a token created by another startup.
    await link(temporaryPath, path)
    return token
  } catch (cause) {
    if (!(cause instanceof Error && "code" in cause && cause.code === "EEXIST")) throw cause
    return readToken(path)
  } finally {
    await unlink(temporaryPath)
  }
}

const booleanEnvironment = (name: string): boolean => {
  const value = process.env[name]
  if (value === undefined || value === "false" || value === "0") {
    return false
  }
  if (value === "true" || value === "1") {
    return true
  }
  throw new Error(`${name} must be true or false`)
}

const isLoopback = (host: string): boolean =>
  host === "127.0.0.1" || host === "localhost" || host === "::1"

export const loadEnvironmentConfiguration = Effect.tryPromise({
  try: async () => {
    const host = process.env.COHALL_RELAY_HOST ?? "127.0.0.1"
    const port = Number(process.env.COHALL_RELAY_PORT ?? "8787")
    const allowRemote = booleanEnvironment("COHALL_RELAY_ALLOW_REMOTE")
    if (!isLoopback(host) && !allowRemote) {
      throw new Error(
        "Remote relay binding is disabled. Use a private network or TLS reverse proxy, then set COHALL_RELAY_ALLOW_REMOTE=true.",
      )
    }
    const dataDirectory = relayDataDirectory()
    const token = process.env.COHALL_TOKEN
    if (token !== undefined) assertOwnerToken(token)
    const limit = process.env.COHALL_HISTORY_TASK_LIMIT ?? "1000"
    const days = process.env.COHALL_HISTORY_DAYS
    if (days !== undefined && (!/^[1-9]\d*$/.test(days) || Number(days) > 36_500))
      throw new Error("COHALL_HISTORY_DAYS must be a whole number from 1 to 36500, or unset")
    const settings = Schema.decodeUnknownSync(RelaySettings)({
      host,
      port,
      dataDirectory,
      databasePath: join(dataDirectory, "cohall.db"),
      allowRemote,
      historyTaskLimit: limit === "unlimited" ? limit : Number(limit),
      ...(days === undefined ? {} : { historyDays: Number(days) }),
    })
    await prepareDataDirectory(dataDirectory)
    return { ...settings, token: token ?? (await tokenFrom(join(dataDirectory, "owner-token"))) }
  },
  catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
})
