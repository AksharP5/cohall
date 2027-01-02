import {
  Device,
  DeviceId,
  Provider,
  TaskRunId,
  assertOwnerToken,
  makeDeviceId,
  maxDeviceWorkspaces,
  type Provider as ProviderName,
} from "@cohall/protocol"
import { Effect, Schema } from "effect"
import { constants } from "node:fs"
import { lstat, open, readFile, realpath, stat } from "node:fs/promises"
import { homedir, hostname, platform } from "node:os"
import { isDeepStrictEqual } from "node:util"
import { defaultConfigDirectory, relayDataDirectory } from "@cohall/relay/paths"
import { basename, dirname, join, resolve } from "node:path"
import { replacePrivateFile, writePrivateFile } from "./private-file.ts"

const WorkspaceList = Schema.Array(Schema.NonEmptyString).check(
  Schema.isMaxLength(maxDeviceWorkspaces),
)
const ProviderList = Schema.Array(Provider)
  .check(Schema.isMinLength(1))
  .check(Schema.isMaxLength(Provider.literals.length))
const Sandbox = Schema.Literals(["read-only", "workspace-write", "danger-full-access"])

export const StoredConfiguration = Schema.Struct({
  version: Schema.Literal(1),
  relayUrl: Schema.NonEmptyString,
  deviceId: DeviceId,
  deviceName: Device.fields.name,
  deviceDescription: Device.fields.description,
  workspaces: WorkspaceList,
  clientToken: Schema.optionalKey(Schema.NonEmptyString),
  deviceToken: Schema.optionalKey(Schema.NonEmptyString),
  workerOnly: Schema.optionalKey(Schema.Literal(true)),
  providers: Schema.optionalKey(ProviderList),
  model: Schema.optionalKey(Schema.NonEmptyString),
  sandbox: Schema.optionalKey(Sandbox),
  grokGateway: Schema.optionalKey(Schema.NonEmptyString),
})
export interface StoredConfiguration extends Schema.Schema.Type<typeof StoredConfiguration> {}

// Older version-1 files allowed longer names; keep them readable for client access and repair.
const ReadableConfiguration = Schema.Struct({
  ...StoredConfiguration.fields,
  deviceName: Schema.NonEmptyString,
})

const InheritedTaskContext = {
  mcpThreadId: Schema.optionalKey(Schema.String),
  mcpTaskId: Schema.optionalKey(Schema.String),
  mcpTaskRunId: Schema.optionalKey(TaskRunId),
}

export const ClientConfiguration = Schema.Struct({
  relayUrl: Schema.NonEmptyString,
  token: Schema.NonEmptyString,
  deviceToken: Schema.optionalKey(Schema.NonEmptyString),
  ...InheritedTaskContext,
})
export interface ClientConfiguration extends Schema.Schema.Type<typeof ClientConfiguration> {}

const DeviceTaskUpdateConfiguration = Schema.Struct({
  relayUrl: Schema.NonEmptyString,
  deviceToken: Schema.NonEmptyString,
  ...InheritedTaskContext,
})
export type TaskUpdateConfiguration =
  | ClientConfiguration
  | typeof DeviceTaskUpdateConfiguration.Type

export const DeviceConfiguration = Schema.Struct({
  relayUrl: Schema.NonEmptyString,
  token: Schema.NonEmptyString,
  exitOnUpgrade: Schema.optionalKey(Schema.Literal(true)),
  id: DeviceId,
  name: Device.fields.name,
  description: Device.fields.description,
  workspaces: WorkspaceList,
  providers: Schema.optionalKey(ProviderList),
  model: Schema.optionalKey(Schema.NonEmptyString),
  sandbox: Schema.optionalKey(Sandbox),
  grokGateway: Schema.optionalKey(Schema.NonEmptyString),
})
export interface DeviceConfiguration extends Schema.Schema.Type<typeof DeviceConfiguration> {}

export { relayDataDirectory }

export const configurationPath = (): string =>
  resolve(process.env.COHALL_CONFIG ?? join(defaultConfigDirectory(), "config.json"))

export const normalizeRelayUrl = (input: string): string => {
  const url = URL.parse(input)
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) {
    throw new Error(
      "Relay URL must start with http:// or https://, such as https://cohall.example.com",
    )
  }
  if (
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.search.length > 0 ||
    url.hash.length > 0
  ) {
    throw new Error("Relay URL cannot include credentials, a query, or a fragment")
  }
  if (url.pathname !== "/" && url.pathname !== "") {
    throw new Error("Relay URL cannot include a path")
  }
  return url.origin
}

export const isLoopback = (url: URL): boolean =>
  url.hostname === "localhost" ||
  url.hostname === "[::1]" ||
  /^127(?:\.\d{1,3}){3}$/.test(url.hostname)

const parseWorkspaceJson = (input: string): ReadonlyArray<string> => {
  try {
    return Schema.decodeUnknownSync(WorkspaceList)(JSON.parse(input))
  } catch (cause) {
    throw new Error(
      `JSON input must be an array of paths: ${cause instanceof Error ? cause.message : String(cause)}`,
    )
  }
}

export const parseWorkspaces = (
  workspaceList: string,
  workspaceJson?: string,
): Effect.Effect<ReadonlyArray<string>, Error> =>
  Effect.tryPromise({
    try: async () => {
      const values =
        workspaceJson === undefined
          ? workspaceList
              .split(",")
              .map((workspace) => workspace.trim())
              .filter((workspace) => workspace.length > 0)
          : parseWorkspaceJson(workspaceJson)
      const canonical = await Promise.all(
        values.map(async (workspace) => {
          // Setup prompts, quoted flags and service files bypass the shell's ~ expansion.
          const requested = resolve(workspace.replace(/^~(?=$|[/\\])/, () => homedir()))
          const path = await realpath(requested).catch((cause: NodeJS.ErrnoException) => {
            throw cause.code === "ENOENT" ? new Error(`${requested} does not exist`) : cause
          })
          if (!(await stat(path)).isDirectory()) {
            throw new Error(`${requested} is not a directory`)
          }
          return path
        }),
      )
      return [...new Set(canonical)]
    },
    catch: (cause) =>
      new Error(
        `Workspace roots must be existing directories: ${cause instanceof Error ? cause.message : String(cause)}`,
      ),
  })

export const parseProvider = (input: string): ProviderName => {
  if (!Schema.is(Provider)(input)) {
    throw new Error(
      `Unknown provider ${JSON.stringify(input)}. Choose from ${Provider.literals.join(", ")}.`,
    )
  }
  return input
}

export const parseProviders = (input: string): ReadonlyArray<ProviderName> =>
  Schema.decodeUnknownSync(ProviderList)([
    ...new Set(
      input
        .split(",")
        .map((provider) => provider.trim())
        .filter(Boolean)
        .map(parseProvider),
    ),
  ])

const existingConfigPath = async (path: string): Promise<string | undefined> => {
  const entry = await lstat(path).catch((cause: unknown) => {
    if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") return undefined
    throw cause
  })
  if (entry === undefined) return undefined
  // A dangling link is an error, not a fresh installation.
  return entry.isSymbolicLink() ? realpath(path) : path
}

const readConfigurationFile = async (path: string): Promise<StoredConfiguration> => {
  const file = await open(
    path,
    constants.O_RDONLY | (platform() === "win32" ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK),
  )
  try {
    const metadata = await file.stat()
    if (!metadata.isFile()) throw new Error("Configuration must be a regular file")
    const configuration = Schema.decodeUnknownSync(ReadableConfiguration)(
      JSON.parse(await file.readFile("utf8")),
    )
    if (platform() !== "win32" && (metadata.mode & 0o077) !== 0) await file.chmod(0o600)
    return configuration
  } catch (cause) {
    const reason = cause instanceof SyntaxError ? "invalid JSON" : String(cause)
    throw new Error(`Invalid Cohall configuration at ${path}: ${reason}`)
  } finally {
    await file.close()
  }
}

export const readStoredConfiguration = async (): Promise<StoredConfiguration | undefined> => {
  const path = await existingConfigPath(configurationPath())
  return path === undefined ? undefined : readConfigurationFile(path)
}

export const writePrivateConfigurationFile = async (path: string, value: unknown): Promise<void> =>
  writePrivateFile(path, `${JSON.stringify(value, null, 2)}\n`)

const reservedBytes = 64 * 1024

export const configurationForUpdate = async () => {
  const path = configurationPath()
  const resolveTarget = async () => {
    const existing = await existingConfigPath(path)
    if (existing !== undefined) return { exists: true, path: await realpath(existing) }
    // Pin the nearest existing directory without creating a profile during validation.
    let directory = dirname(path)
    let missing = basename(path)
    while (
      directory !== dirname(directory) &&
      (await existingConfigPath(directory)) === undefined
    ) {
      missing = join(basename(directory), missing)
      directory = dirname(directory)
    }
    return { exists: false, path: join(await realpath(directory), missing) }
  }
  const target = await resolveTarget()
  const current = target.exists ? await readConfigurationFile(target.path) : undefined
  const check = async () => {
    if (
      !isDeepStrictEqual(target, await resolveTarget()) ||
      (target.exists && !isDeepStrictEqual(current, await readConfigurationFile(target.path)))
    ) {
      throw new Error(
        "Cohall configuration changed during setup. Check the selected profile before retrying.",
      )
    }
  }
  // Reserve a private file and its disk space beside the original profile before exchanging a one-use token.
  const update = async <T extends { readonly configuration: StoredConfiguration }>(
    prepare: () => Promise<T>,
  ): Promise<T> =>
    replacePrivateFile(target.path, async (file) => {
      await file.writeFile(Buffer.alloc(reservedBytes, " "))
      await file.sync()
      const result = await prepare()
      const content = Buffer.from(`${JSON.stringify(result.configuration, null, 2)}\n`)
      let offset = 0
      while (offset < content.byteLength) {
        const { bytesWritten } = await file.write(
          content,
          offset,
          content.byteLength - offset,
          offset,
        )
        if (bytesWritten === 0) throw new Error("No space left to save configuration")
        offset += bytesWritten
      }
      await file.truncate(content.byteLength)
      await check()
      return result
    })
  return { current, initial: current ?? defaultConfiguration(), check, update }
}

export type ConfigurationProfile = Awaited<ReturnType<typeof configurationForUpdate>>

export const writeStoredConfiguration = async (
  configuration: StoredConfiguration,
): Promise<void> => {
  const path = configurationPath()
  const target = (await existingConfigPath(path)) ?? path
  if (target !== path) await readConfigurationFile(target)
  await writePrivateConfigurationFile(target, configuration)
}

export const savedRelayUrl = (
  configuration: StoredConfiguration | undefined,
): string | undefined => {
  if (configuration === undefined) return undefined
  try {
    return normalizeRelayUrl(configuration.relayUrl)
  } catch {
    // A hand-edited URL may contain credentials. Allow repair without displaying it.
    return undefined
  }
}

export const credentialsForRelay = (
  configuration: StoredConfiguration | undefined,
  relayUrl: string,
): Pick<StoredConfiguration, "clientToken" | "deviceToken" | "workerOnly"> => {
  if (configuration === undefined) return {}
  if (savedRelayUrl(configuration) !== normalizeRelayUrl(relayUrl)) return {}
  const { clientToken, deviceToken, workerOnly } = configuration
  return {
    ...(clientToken === undefined ? {} : { clientToken }),
    ...(deviceToken === undefined ? {} : { deviceToken }),
    ...(workerOnly && deviceToken !== undefined && clientToken === undefined ? { workerOnly } : {}),
  }
}

export const makeStoredConfiguration = async (
  input: {
    readonly relayUrl: string
    readonly deviceName?: string
    readonly workspaces?: ReadonlyArray<string>
    readonly providers?: ReadonlyArray<ProviderName> | "auto"
    readonly clientToken?: string
    readonly deviceToken?: string
  },
  existing?: StoredConfiguration,
): Promise<StoredConfiguration> => {
  existing ??= await storedOrDefaults()
  const {
    clientToken: _client,
    deviceToken: _device,
    workerOnly: _workerOnly,
    providers: savedProviders,
    ...settings
  } = existing
  const relayUrl = normalizeRelayUrl(input.relayUrl)
  const retained = credentialsForRelay(existing, relayUrl)
  const clientToken = input.clientToken ?? retained.clientToken
  const deviceToken = input.deviceToken ?? retained.deviceToken
  const providers = input.providers === "auto" ? undefined : (input.providers ?? savedProviders)
  return Schema.decodeUnknownSync(StoredConfiguration)({
    ...settings,
    relayUrl,
    deviceName: input.deviceName ?? settings.deviceName,
    workspaces:
      input.workspaces === undefined
        ? settings.workspaces
        : await Effect.runPromise(parseWorkspaces("", JSON.stringify(input.workspaces))),
    ...(clientToken === undefined ? {} : { clientToken }),
    ...(deviceToken === undefined ? {} : { deviceToken }),
    ...(retained.workerOnly && clientToken === undefined ? { workerOnly: true } : {}),
    ...(providers === undefined ? {} : { providers }),
  })
}

export const environmentWorkspaces = async (
  stored: StoredConfiguration | undefined,
): Promise<ReadonlyArray<string>> => {
  const list = process.env.COHALL_DEVICE_WORKSPACES
  const json = process.env.COHALL_DEVICE_WORKSPACES_JSON
  if (list === undefined && json === undefined) {
    return stored?.workspaces ?? []
  }
  return Effect.runPromise(parseWorkspaces(list ?? "", json))
}

const environmentProvider = (): string | undefined =>
  process.env.COHALL_MODEL ?? process.env.COHALL_CODEX_MODEL

const environmentSandbox = (): DeviceConfiguration["sandbox"] => {
  const value = process.env.COHALL_SANDBOX ?? process.env.COHALL_CODEX_SANDBOX
  return value === undefined ? undefined : Schema.decodeUnknownSync(Sandbox)(value)
}

export const environmentProviders = (
  stored: StoredConfiguration | undefined,
): ReadonlyArray<ProviderName> | undefined => {
  const value = process.env.COHALL_DEVICE_PROVIDERS
  return value === undefined
    ? stored?.providers
    : value === "auto"
      ? undefined
      : parseProviders(value)
}

const defaultConfiguration = (): StoredConfiguration =>
  Schema.decodeUnknownSync(ReadableConfiguration)({
    version: 1,
    relayUrl: "http://127.0.0.1:8787",
    deviceId: makeDeviceId(),
    deviceName: hostname(),
    workspaces: [],
  })

const storedOrDefaults = async (): Promise<StoredConfiguration> =>
  (await readStoredConfiguration()) ?? defaultConfiguration()

const ownerTokenForRelay = async (relayUrl: string): Promise<string | undefined> => {
  const token =
    process.env.COHALL_TOKEN ??
    (isLoopback(new URL(relayUrl))
      ? await readFile(join(relayDataDirectory(), "owner-token"), "utf8")
          .then((value) => value.trim())
          .catch(() => undefined)
      : undefined)
  if (token === undefined || token.length === 0) return undefined
  assertOwnerToken(token)
  return token
}

export const clientCredentialForRelay = async (
  stored: StoredConfiguration | undefined,
  relayUrl: string,
): Promise<string | undefined> => {
  const credentials = credentialsForRelay(stored, relayUrl)
  const client = process.env.COHALL_CLIENT_TOKEN ?? credentials.clientToken
  if (client !== undefined) return client
  // A worker-only profile must not silently inherit a local relay's owner access.
  if (
    process.env.COHALL_TOKEN === undefined &&
    (credentials.deviceToken ?? process.env.COHALL_DEVICE_TOKEN) !== undefined
  )
    return undefined
  return ownerTokenForRelay(relayUrl).catch(() => undefined)
}

export const devicePairingMismatch =
  "The worker credential and device ID do not match. Check COHALL_DEVICE_ID and COHALL_DEVICE_TOKEN against the original pairing."

const noClientCredentialMessage =
  "No client credential. Run cohall join with a pairing token on stdin, set COHALL_CLIENT_TOKEN, or run this command on the relay host."

export const loadTaskUpdateConfiguration = Effect.tryPromise({
  try: async (): Promise<TaskUpdateConfiguration> => {
    const stored = await storedOrDefaults()
    const relayUrl = normalizeRelayUrl(process.env.COHALL_RELAY_URL ?? stored.relayUrl)
    const saved = credentialsForRelay(stored, relayUrl)
    const token = await clientCredentialForRelay(stored, relayUrl)
    // A client override or the relay owner can act on a different worker's tasks.
    const useSavedDevice =
      process.env.COHALL_CLIENT_TOKEN === undefined &&
      (saved.clientToken !== undefined || (token === undefined && !process.env.COHALL_TOKEN))
    const deviceToken =
      process.env.COHALL_DEVICE_TOKEN ?? (useSavedDevice ? saved.deviceToken : undefined)
    const context = {
      relayUrl,
      ...(process.env.COHALL_THREAD_ID === undefined
        ? {}
        : { mcpThreadId: process.env.COHALL_THREAD_ID }),
      ...(process.env.COHALL_TASK_ID === undefined
        ? {}
        : { mcpTaskId: process.env.COHALL_TASK_ID }),
      ...(process.env.COHALL_TASK_RUN_ID === undefined
        ? {}
        : { mcpTaskRunId: process.env.COHALL_TASK_RUN_ID }),
    }
    if (token !== undefined)
      return Schema.decodeUnknownSync(ClientConfiguration)({
        ...context,
        token,
        ...(deviceToken === undefined ? {} : { deviceToken }),
      })
    if (deviceToken === undefined) throw new Error(noClientCredentialMessage)
    return Schema.decodeUnknownSync(DeviceTaskUpdateConfiguration)({ ...context, deviceToken })
  },
  catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
})

export const loadClientConfiguration = loadTaskUpdateConfiguration.pipe(
  Effect.flatMap((configuration) =>
    "token" in configuration
      ? Effect.succeed(configuration)
      : Effect.fail(new Error(noClientCredentialMessage)),
  ),
)

export const loadOwnerConfiguration = Effect.tryPromise({
  try: async () => {
    const stored = await storedOrDefaults()
    const relayUrl = normalizeRelayUrl(process.env.COHALL_RELAY_URL ?? stored.relayUrl)
    const token = await ownerTokenForRelay(relayUrl)
    if (token === undefined) {
      throw new Error(
        isLoopback(new URL(relayUrl))
          ? `No owner credential. No owner token could be read at ${join(relayDataDirectory(), "owner-token")}. Set COHALL_DATA_DIR to the data directory the relay uses, or COHALL_TOKEN if the relay was started with it.`
          : `No owner credential for ${relayUrl}. On the relay host, set COHALL_TOKEN from the owner-token file in the relay's data directory or from the relay's own COHALL_TOKEN setting. If the relay also listens on loopback, use that relay URL there instead.`,
      )
    }
    return Schema.decodeUnknownSync(ClientConfiguration)({
      relayUrl,
      token,
    })
  },
  catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
})

export const loadDeviceConfiguration = Effect.tryPromise({
  try: async () => {
    const stored = await storedOrDefaults()
    const relayUrl = normalizeRelayUrl(process.env.COHALL_RELAY_URL ?? stored.relayUrl)
    const token =
      process.env.COHALL_DEVICE_TOKEN ?? credentialsForRelay(stored, relayUrl).deviceToken
    if (token === undefined) {
      throw new Error(
        `No device credential. Run cohall join with a pairing token on stdin or set COHALL_DEVICE_TOKEN.`,
      )
    }
    const workspaces = await environmentWorkspaces(stored)
    if (workspaces.length === 0) {
      throw new Error("No device workspace roots are configured")
    }
    const model = environmentProvider() ?? stored.model
    const sandbox = environmentSandbox() ?? stored.sandbox
    const providers = environmentProviders(stored)
    const grokGateway = process.env.COHALL_GROK_GATEWAY ?? stored.grokGateway
    const description = process.env.COHALL_DEVICE_DESCRIPTION ?? stored.deviceDescription
    return Schema.decodeUnknownSync(DeviceConfiguration)({
      relayUrl,
      token,
      ...(process.env.COHALL_EXIT_ON_UPGRADE === "1" ? { exitOnUpgrade: true } : {}),
      id:
        process.env.COHALL_DEVICE_ID === undefined
          ? stored.deviceId
          : Schema.decodeUnknownSync(DeviceId)(process.env.COHALL_DEVICE_ID),
      name: process.env.COHALL_DEVICE_NAME ?? stored.deviceName,
      ...(description === undefined ? {} : { description }),
      workspaces,
      ...(providers === undefined ? {} : { providers }),
      ...(model === undefined ? {} : { model }),
      ...(sandbox === undefined ? {} : { sandbox }),
      ...(grokGateway === undefined ? {} : { grokGateway: resolve(grokGateway) }),
    })
  },
  catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
})
