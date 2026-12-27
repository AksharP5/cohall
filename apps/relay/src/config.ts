import { assertOwnerToken, maxAuthTokenBytes } from "@cohall/protocol"
import { Effect, Schema } from "effect"
import { randomUUID } from "node:crypto"
import { chmod, link, mkdir, open, readFile, unlink } from "node:fs/promises"
import { homedir, platform } from "node:os"
import { isAbsolute, join, resolve } from "node:path"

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

export const defaultDataDirectory = (): string => {
  if (platform() === "win32") {
    return join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Cohall")
  }
  if (platform() === "darwin") {
    return join(homedir(), "Library", "Application Support", "Cohall", "relay")
  }
  const dataHome = process.env.XDG_DATA_HOME
  return join(
    dataHome !== undefined && isAbsolute(dataHome) ? dataHome : join(homedir(), ".local", "share"),
    "cohall",
  )
}

const generatedToken = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("")

const tokenFrom = async (path: string): Promise<string> => {
  try {
    return (await readFile(path, "utf8")).trim()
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
    return (await readFile(path, "utf8")).trim()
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
    const dataDirectory = resolve(process.env.COHALL_DATA_DIR ?? defaultDataDirectory())
    await mkdir(dataDirectory, { recursive: true, mode: 0o700 })
    if (platform() !== "win32") {
      await chmod(dataDirectory, 0o700)
    }
    const token = process.env.COHALL_TOKEN ?? (await tokenFrom(join(dataDirectory, "owner-token")))
    assertOwnerToken(token)
    const limit = process.env.COHALL_HISTORY_TASK_LIMIT ?? "1000"
    const days = process.env.COHALL_HISTORY_DAYS
    if (days !== undefined && (!/^[1-9]\d*$/.test(days) || Number(days) > 36_500))
      throw new Error("COHALL_HISTORY_DAYS must be a whole number from 1 to 36500, or unset")
    return Schema.decodeUnknownSync(RelayConfiguration)({
      host,
      port,
      token,
      dataDirectory,
      databasePath: join(dataDirectory, "cohall.db"),
      allowRemote,
      historyTaskLimit: limit === "unlimited" ? limit : Number(limit),
      ...(days === undefined ? {} : { historyDays: Number(days) }),
    })
  },
  catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
})
