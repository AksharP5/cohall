import { exchangePairing } from "@cohall/client"
import { Device, type Provider as ProviderName } from "@cohall/protocol"
import { Effect, Schema } from "effect"
import { hostname } from "node:os"
import { Writable, type Readable } from "node:stream"
import { createInterface } from "node:readline/promises"
import {
  StoredConfiguration,
  credentialsForRelay,
  makeStoredConfiguration,
  normalizeRelayUrl,
  parseProviders,
  readStoredConfiguration,
  savedRelayUrl,
  configurationForUpdate,
  type ConfigurationProfile,
} from "./config.ts"
import { checkRelayAddress } from "./relay-diagnostics.ts"

export interface JoinOptions {
  readonly relayUrl: string
  readonly readToken: () => Promise<string>
  readonly clientOnly: boolean
  readonly deviceName?: string
  readonly workspaces?: ReadonlyArray<string>
  readonly providers?: ReadonlyArray<ProviderName> | "auto"
}

export interface JoinResult {
  readonly configuration: StoredConfiguration
  readonly roles: ReadonlyArray<"client" | "device">
}

export const joinRelay = async (
  options: JoinOptions,
  selected?: ConfigurationProfile,
): Promise<JoinResult> => {
  const profile = selected ?? (await configurationForUpdate())
  const draft = await makeStoredConfiguration(options, profile.initial)
  if (!options.clientOnly && draft.workspaces.length === 0) {
    throw new Error("At least one workspace is required when joining a device")
  }

  return profile.update(async () => {
    const token = await options.readToken()
    await profile.check()
    const { relayWarning } = await checkRelayAddress(draft.relayUrl)
    if (relayWarning !== undefined) {
      throw new Error(`Could not join. The pairing token was not used. ${relayWarning}`)
    }
    const paired = await Effect.runPromise(
      exchangePairing(draft.relayUrl, {
        token,
        mode: options.clientOnly ? "client-only" : "worker",
      }),
    )
    const clientToken = paired.credentials.find(
      (credential) => credential.session.role === "client",
    )?.token
    const deviceCredential = paired.credentials.find(
      (credential) => credential.session.role === "device",
    )
    if (options.clientOnly && clientToken === undefined) {
      throw new Error("The pairing credential did not include client access")
    }
    if (!options.clientOnly && deviceCredential === undefined) {
      throw new Error("The pairing credential did not include device access")
    }

    const {
      clientToken: _retainedClientToken,
      deviceToken: retainedDeviceToken,
      workerOnly: _workerOnly,
      ...configurationDraft
    } = draft
    // A client-only pairing repairs client access; it must not disconnect this machine's worker.
    const deviceToken = options.clientOnly ? retainedDeviceToken : deviceCredential?.token
    const configuration = Schema.decodeUnknownSync(StoredConfiguration)({
      ...configurationDraft,
      deviceId: options.clientOnly
        ? configurationDraft.deviceId
        : (deviceCredential?.session.deviceId ?? configurationDraft.deviceId),
      ...(clientToken === undefined ? { workerOnly: true } : { clientToken }),
      ...(deviceToken === undefined ? {} : { deviceToken }),
    })
    return {
      configuration,
      roles: options.clientOnly
        ? paired.credentials
            .map((credential) => credential.session.role)
            .filter((role) => role === "client")
        : paired.credentials.map((credential) => credential.session.role),
    }
  })
}

export interface Prompter {
  readonly answer: (label: string, fallback: string) => Promise<string>
  readonly secret: (label: string) => Promise<string>
  readonly close: () => void
}

export const terminalPrompter = (input: Readable = process.stdin): Prompter => {
  let muted = false
  const output = new Writable({
    write(chunk: Buffer | string, _encoding, callback) {
      if (!muted) {
        process.stderr.write(chunk)
      }
      callback()
    },
  })
  const terminal = createInterface({ input, output, terminal: true })
  const controller = new AbortController()
  const { signal } = controller
  terminal.once("close", () =>
    controller.abort(new Error("Terminal input ended before setup was complete")),
  )
  const question = async (prompt: string): Promise<string> => {
    signal.throwIfAborted()
    try {
      return (await terminal.question(prompt, { signal })).trim()
    } catch (cause) {
      signal.throwIfAborted()
      throw cause
    }
  }
  return {
    answer: async (label, fallback) => {
      const value = await question(fallback === "" ? `${label}: ` : `${label} [${fallback}]: `)
      return value || fallback
    },
    secret: async (label) => {
      const pending = question(`${label}: `)
      muted = true
      try {
        return await pending
      } finally {
        muted = false
        process.stderr.write("\n")
      }
    },
    close: () => terminal.close(),
  }
}

export interface GuidedSetupOptions {
  readonly relayUrl?: string
  readonly readToken?: () => Promise<string>
  readonly clientOnly: boolean
  readonly deviceName?: string
  readonly workspaces: ReadonlyArray<string>
  readonly providers?: string
  /** Offered as the workspace root only when someone can confirm it at a terminal. */
  readonly cwd?: string
}

export type GuidedSetupInput = {
  readonly relayUrl: string
  readonly deviceName?: string
  readonly workspaces: ReadonlyArray<string>
  readonly providers: NonNullable<JoinOptions["providers"]>
} & (
  | { readonly reusedConfiguration: true; readonly token?: never }
  | { readonly reusedConfiguration: false; readonly token: string }
)

export const setupRelayUrl = (input: string | undefined): string => {
  if (input === undefined || input.trim().length === 0) {
    throw new Error(
      "Relay URL is required. Run `cohall onboard` to choose a relay host or join an existing relay.",
    )
  }
  return normalizeRelayUrl(input)
}

export const guidedSetupInput = async (
  options: GuidedSetupOptions,
  prompter: Prompter,
  profile?: ConfigurationProfile,
): Promise<GuidedSetupInput> => {
  const existing = profile === undefined ? await readStoredConfiguration() : profile.current
  const relayUrl = setupRelayUrl(
    options.relayUrl ?? (await prompter.answer("Relay URL", savedRelayUrl(existing) ?? "")),
  )
  const credentials = credentialsForRelay(existing, relayUrl)
  const hasRequiredCredentials = options.clientOnly
    ? credentials.clientToken !== undefined
    : credentials.deviceToken !== undefined &&
      (credentials.clientToken !== undefined || credentials.workerOnly === true)
  let workspaces = options.clientOnly ? (existing?.workspaces ?? []) : options.workspaces
  if (!options.clientOnly && workspaces.length === 0) {
    const fallback = existing?.workspaces[0] ?? options.cwd
    if (fallback === undefined) {
      throw new Error("At least one --workspace is required to set up a device without a terminal")
    }
    const root = await prompter.answer("Workspace root", fallback)
    workspaces =
      existing !== undefined && root === existing.workspaces[0] ? existing.workspaces : [root]
  }
  const deviceName = options.clientOnly
    ? undefined
    : Schema.decodeUnknownSync(Device.fields.name)(
        options.deviceName ??
          (await prompter.answer("Device name", existing?.deviceName ?? hostname())),
      )
  const providerInput =
    options.providers ??
    (options.clientOnly
      ? (existing?.providers?.join(",") ?? "auto")
      : await prompter.answer("Providers", existing?.providers?.join(",") ?? "auto"))
  const providers = providerInput === "auto" ? "auto" : parseProviders(providerInput)
  const token =
    options.readToken === undefined
      ? hasRequiredCredentials
        ? undefined
        : await prompter.secret("Pairing token")
      : await options.readToken()
  if (token === "") {
    throw new Error("A pairing token is required")
  }
  if (token !== undefined && new TextEncoder().encode(token).byteLength > 256) {
    throw new Error("Pairing token exceeds 256 bytes")
  }
  return {
    relayUrl,
    ...(token === undefined
      ? { reusedConfiguration: true }
      : { reusedConfiguration: false, token }),
    ...(deviceName === undefined ? {} : { deviceName }),
    workspaces,
    providers,
  }
}
