import { RelayClient, outageRetry } from "@cohall/client"
import {
  AuthSessionId,
  ClientScope,
  AttachmentName,
  AttachmentDirection,
  DeviceId,
  OperationId,
  Provider,
  TaskId,
  TaskDeadline,
  TaskRequestId,
  RequestTaskInput,
  AnswerTaskInput,
  TaskRunId,
  ThreadId,
  assertDeviceOperationSupport,
  makeDeviceId,
  version,
} from "@cohall/protocol"
import { Effect, Schema } from "effect"
import { lstatSync } from "node:fs"
import { mkdir, open, readFile, stat, writeFile } from "node:fs/promises"
import { homedir, hostname } from "node:os"
import { join, resolve } from "node:path"
import skill from "../../../skills/cohall/SKILL.md" with { type: "text" }
import { isGuideCommand } from "./help.ts"
import { printGuide } from "./guides.ts"
import {
  StoredConfiguration,
  clientCredentialForRelay,
  configurationPath,
  configurationForUpdate,
  credentialsForRelay,
  environmentProviders,
  environmentWorkspaces,
  loadClientConfiguration,
  loadOwnerConfiguration,
  loadTaskUpdateConfiguration,
  makeStoredConfiguration,
  normalizeRelayUrl,
  parseProviders,
  parseWorkspaces,
  readStoredConfiguration,
  writePrivateFile,
} from "./config.ts"
import {
  acknowledgedTaskResult,
  createDelegation,
  followTaskTrace,
  gatewayWarnings,
  listBots,
  reportProgress,
  taskResult,
  waitForTask,
  requestInput,
} from "./delegation.ts"
import { allDeviceHealth, deviceVersions } from "./device-overview.ts"
import { checkRelay } from "./relay-diagnostics.ts"
import { discoverGrokBots } from "./grok-bot.ts"
import { writeBotReply } from "./bot-replies.ts"
import {
  guidedSetupInput,
  joinRelay,
  setupRelayUrl,
  terminalPrompter,
  type Prompter,
} from "./setup.ts"
import { readInputAttachments } from "./task-attachments.ts"
import { readBoundedFile } from "./bounded-file.ts"
import { renderDeviceWatch, watchDevices } from "./device-watch.ts"

interface Arguments {
  readonly options: ReadonlyMap<string, ReadonlyArray<string> | true>
  readonly positionals: ReadonlyArray<string>
}

const valueOptions = new Set([
  "allow-device",
  "attach",
  "context",
  "context-file",
  "deadline",
  "description",
  "device",
  "direction",
  "grok-gateway",
  "key-file",
  "interval",
  "error",
  "label",
  "model",
  "message",
  "message-file",
  "name",
  "output",
  "parent",
  "prompt",
  "prompt-file",
  "question",
  "request-id",
  "provider",
  "providers",
  "relay",
  "run-id",
  "sandbox",
  "target",
  "thread",
  "timeout",
  "token-file",
  "to",
  "workspace",
])
const flagOptions = new Set([
  "all",
  "allow-http",
  "client-only",
  "dry-run",
  "follow",
  "no-restart",
  "no-wait",
  "plaintext",
  "replace",
  "restricted",
  "worker-only",
  "service",
  "watch",
])
const aliases = new Map([
  ["-c", "context"],
  ["-p", "prompt"],
  ["-t", "target"],
  ["-T", "thread"],
  ["-w", "workspace"],
])

const optionName = (rawName: string): string => aliases.get(rawName) ?? rawName.replace(/^--/, "")

// Values may begin with a dash, such as Markdown lists; only a known option means one is missing.
const isKnownOption = (argument: string): boolean => {
  const name = optionName(argument.split("=", 1)[0] ?? argument)
  return argument.startsWith("-") && (valueOptions.has(name) || flagOptions.has(name))
}

const parseArguments = (values: ReadonlyArray<string>): Arguments => {
  const options = new Map<string, ReadonlyArray<string> | true>()
  const positionals: Array<string> = []
  for (let index = 0; index < values.length; index += 1) {
    const argument = values[index]
    if (argument === undefined) {
      break
    }
    if (argument === "--") {
      positionals.push(...values.slice(index + 1))
      break
    }
    const separator = argument.indexOf("=")
    const rawName = separator === -1 ? argument : argument.slice(0, separator)
    // Option names never contain whitespace, so "- check the tests" is prompt text.
    if (!argument.startsWith("-") || /\s/.test(rawName)) {
      positionals.push(argument)
      continue
    }
    const inline = separator === -1 ? undefined : argument.slice(separator + 1)
    const name = optionName(rawName)
    if (flagOptions.has(name)) {
      if (inline !== undefined) {
        throw new Error(`--${name} does not accept a value`)
      }
      options.set(name, true)
      continue
    }
    if (!valueOptions.has(name)) {
      throw new Error(`Unknown option: ${argument}`)
    }
    const value = inline ?? values[index + 1]
    if (value === undefined || (inline === undefined && (value === "--" || isKnownOption(value)))) {
      throw new Error(`${rawName} requires a value`)
    }
    const previous = options.get(name)
    options.set(name, previous === undefined || previous === true ? [value] : [...previous, value])
    if (inline === undefined) {
      index += 1
    }
  }
  return { options, positionals }
}

const values = (arguments_: Arguments, name: string): ReadonlyArray<string> => {
  const option = arguments_.options.get(name)
  if (option === true) {
    throw new Error(`--${name} requires a value`)
  }
  return option ?? []
}
const option = (arguments_: Arguments, name: string): string | undefined => {
  const found = values(arguments_, name)
  if (found.length > 1) {
    throw new Error(`--${name} may only be specified once`)
  }
  return found[0]
}
const allowOptions = (arguments_: Arguments, names: ReadonlyArray<string>): void => {
  const allowed = new Set(names)
  for (const name of arguments_.options.keys()) {
    if (!allowed.has(name)) {
      throw new Error(`--${name} is not valid for this command`)
    }
  }
}
const noPositionals = (arguments_: Arguments, command: string): void => {
  if (arguments_.positionals.length > 0) {
    throw new Error(`${command} does not accept positional arguments`)
  }
}
const identifier = (arguments_: Arguments, label: string): string => {
  const value = arguments_.positionals[0]
  if (value === undefined) {
    throw new Error(`${label} is required`)
  }
  if (arguments_.positionals.length > 1) {
    throw new Error(`Unexpected arguments after ${label}`)
  }
  return value
}
const print = (value: unknown): void => console.log(JSON.stringify(value, null, 2))
const printLine = (value: unknown): void => console.log(JSON.stringify(value))

const readTextFile = async (
  path: string,
  limit: number,
  exceeded: string,
  label = "File",
): Promise<string> => {
  const metadata = await stat(path).catch((cause: unknown) => {
    if (cause instanceof Error && "code" in cause && cause.code === "ENOENT")
      throw new Error(`${label} does not exist: ${path}`)
    throw cause
  })
  if (metadata.size > limit) throw new Error(exceeded)
  const file = await open(path, "r")
  try {
    const data = await readBoundedFile(file, limit)
    if (data.length > limit) throw new Error(exceeded)
    return data.toString("utf8")
  } finally {
    await file.close()
  }
}

const readInput = async (
  arguments_: Arguments,
  name: "prompt" | "context" | "message",
): Promise<string | undefined> => {
  const direct = option(arguments_, name)
  const path = option(arguments_, `${name}-file`)
  const byteLimit = name === "message" ? 4 * 131_072 : 131_072
  if (direct !== undefined && path !== undefined) {
    throw new Error(`Use either --${name} or --${name}-file, not both`)
  }
  const result =
    path === undefined
      ? direct === "-"
        ? await readStdin(byteLimit, name)
        : direct
      : await readTextFile(path, byteLimit, `${name} file exceeds ${byteLimit / 1024} KiB`)
  if (result !== undefined && result.length > 131_072) {
    throw new Error(`${name} exceeds 131072 characters`)
  }
  return result
}

const readStdin = async (limit: number, label: string): Promise<string> => {
  const chunks: Array<Buffer> = []
  let size = 0
  for await (const chunk of process.stdin) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += bytes.byteLength
    if (size > limit) {
      throw new Error(`${label} exceeds ${limit < 1024 ? `${limit} bytes` : `${limit / 1024} KiB`}`)
    }
    chunks.push(bytes)
  }
  return Buffer.concat(chunks, size).toString("utf8")
}

const timeout = (arguments_: Arguments): number => {
  const seconds = Number(option(arguments_, "timeout") ?? "900")
  if (!Number.isInteger(seconds) || seconds < 5 || seconds > 86_400) {
    throw new Error("--timeout must be an integer between 5 and 86400")
  }
  return seconds
}

const canPrompt = (): boolean => process.stdin.isTTY === true && process.stderr.isTTY === true

const readPairingToken = async (path: string | undefined): Promise<string> => {
  if (path !== undefined)
    return readTextFile(path, 512, "Pairing token file exceeds 512 bytes", "Pairing token file")
  if (!canPrompt()) return readStdin(512, "Pairing token")
  const prompter = terminalPrompter()
  return prompter.secret("Pairing token").finally(() => prompter.close())
}

const pairingToken = async (arguments_: Arguments): Promise<string> => {
  const token = (await readPairingToken(option(arguments_, "token-file"))).trim()
  if (token.length === 0 || new TextEncoder().encode(token).byteLength > 256) {
    throw new Error("Provide a pairing token on stdin or with --token-file")
  }
  return token
}

const client = async (load = loadClientConfiguration) => {
  const configuration = await Effect.runPromise(load)
  return {
    configuration,
    relay: RelayClient.makeForCommands({
      baseUrl: configuration.relayUrl,
      token: configuration.token,
    }),
  }
}

const checkWorkspaces = async (configuration: StoredConfiguration | undefined) => {
  try {
    const workspaces = await environmentWorkspaces(configuration)
    const missingWorkspaces = (
      await Promise.all(
        workspaces.map(async (workspace) =>
          (await stat(workspace).catch(() => undefined))?.isDirectory() === true
            ? undefined
            : workspace,
        ),
      )
    ).filter((workspace) => workspace !== undefined)
    return { workspaces, missingWorkspaces, warning: undefined }
  } catch (cause) {
    return {
      workspaces: [],
      missingWorkspaces: [],
      warning: cause instanceof Error ? cause.message : String(cause),
    }
  }
}

const skillRoots = {
  agents: [".agents"],
  claude: [".claude"],
  opencode: [".config", "opencode"],
}

const installSkill = async (target: string, mode: "init" | "install" | "replace") => {
  const selected = Object.entries(skillRoots).filter(
    ([name]) => target === "all" || name === target,
  )
  if (selected.length === 0) {
    throw new Error("Skill target must be agents, claude, opencode, or all")
  }
  const installed: string[] = []
  const skipped: Array<{ path: string; reason: string }> = []
  const home = homedir()
  for (const [name, root] of selected) {
    const parts = [...root, "skills", "cohall"]
    const directory = join(home, ...parts)
    const path = join(directory, "SKILL.md")
    try {
      // A whole skill directory can be a link into a shared dotfiles repository.
      const linked = parts.some((_, index) =>
        lstatSync(join(home, ...parts.slice(0, index + 1)), {
          throwIfNoEntry: false,
        })?.isSymbolicLink(),
      )
      const file = linked ? undefined : lstatSync(path, { throwIfNoEntry: false })
      if (linked || (file !== undefined && (!file.isFile() || file.nlink !== 1))) {
        skipped.push({
          path,
          reason: "Linked or non-regular skill. Merge changes from `cohall skill` manually.",
        })
        continue
      }
      if (file === undefined) {
        await mkdir(directory, { recursive: true })
        await writeFile(path, skill, { flag: "wx", mode: 0o600 })
      } else if (
        file.size !== Buffer.byteLength(skill) ||
        (await readFile(path, "utf8")) !== skill
      ) {
        if (mode !== "replace") {
          skipped.push({
            path,
            reason: `Existing skill differs. Compare with \`cohall skill\` before running \`cohall skill install ${name} --replace\`.`,
          })
          continue
        }
        await writePrivateFile(path, skill)
      }
      installed.push(path)
    } catch (cause) {
      // Pairing already succeeded. A read-only agent directory must not prevent service setup.
      if (mode !== "init" || !(cause instanceof Error)) throw cause
      skipped.push({ path, reason: cause.message })
    }
  }
  return { installed, ...(skipped.length > 0 ? { skipped_skills: skipped } : {}) }
}

// Commands that act through the stored client credential, which loads before they run.
const clientCommands = new Set([
  "answer",
  "attachments",
  "bots",
  "cancel",
  "delegate",
  "devices",
  "download",
  "inbox",
  "send",
  "status",
  "thread",
  "trace",
  "wait",
])

export const runCli = async (command: string, raw: ReadonlyArray<string>): Promise<void> => {
  const arguments_ = parseArguments(raw)

  if (isGuideCommand(command)) {
    if (command === "skill" && arguments_.positionals.length > 0) {
      allowOptions(arguments_, ["replace"])
      if (arguments_.positionals[0] !== "install" || arguments_.positionals.length > 2) {
        throw new Error("Usage: cohall skill install [agents|claude|opencode|all] [--replace]")
      }
      print(
        await installSkill(
          arguments_.positionals[1] ?? "all",
          arguments_.options.has("replace") ? "replace" : "install",
        ),
      )
      return
    }
    allowOptions(arguments_, [])
    noPositionals(arguments_, command)
    printGuide(command)
    return
  }

  if (command === "reply") {
    allowOptions(arguments_, ["message", "message-file", "error", "question", "run-id"])
    const id = Schema.decodeUnknownSync(TaskId)(identifier(arguments_, "task id"))
    const error = option(arguments_, "error")
    const question = option(arguments_, "question")
    const rawRunId = option(arguments_, "run-id")
    const runId = rawRunId === undefined ? undefined : Schema.decodeUnknownSync(TaskRunId)(rawRunId)
    if (
      (error !== undefined || question !== undefined) &&
      (option(arguments_, "message") !== undefined ||
        option(arguments_, "message-file") !== undefined ||
        (error !== undefined && question !== undefined))
    ) {
      throw new Error("Use one of --question, --error, or --message/--message-file")
    }
    const message =
      error === undefined && question === undefined
        ? await readInput(arguments_, "message")
        : undefined
    if (error === undefined && question === undefined && message === undefined) {
      throw new Error("A bot reply requires --message, --message-file, --error, or --question")
    }
    const reply =
      question !== undefined
        ? { question: Schema.decodeUnknownSync(RequestTaskInput.fields.question)(question) }
        : error === undefined
          ? { result: message ?? "" }
          : { error }
    await writeBotReply(id, reply, runId)
    print({ submitted: true, task_id: id })
    return
  }

  if (command === "init") {
    allowOptions(arguments_, [
      "client-only",
      "name",
      "providers",
      "relay",
      "service",
      "token-file",
      "workspace",
    ])
    noPositionals(arguments_, command)
    const clientOnly = arguments_.options.has("client-only")
    if (clientOnly && arguments_.options.has("service")) {
      throw new Error("A client-only setup cannot install a device service")
    }
    const tokenFile = option(arguments_, "token-file")
    const interactive = canPrompt()
    const relayUrl = option(arguments_, "relay")
    const deviceName = option(arguments_, "name")
    const providerInput = option(arguments_, "providers")
    const prompter: Prompter = interactive
      ? terminalPrompter()
      : {
          answer: (_label, fallback) => Promise.resolve(fallback),
          secret: () => pairingToken(arguments_),
          close: () => undefined,
        }
    try {
      const profile = await configurationForUpdate()
      const input = await guidedSetupInput(
        {
          clientOnly,
          workspaces: values(arguments_, "workspace"),
          ...(interactive ? { cwd: process.cwd() } : {}),
          ...(relayUrl === undefined ? {} : { relayUrl }),
          ...(tokenFile === undefined ? {} : { readToken: () => pairingToken(arguments_) }),
          ...(deviceName === undefined ? {} : { deviceName }),
          ...(providerInput === undefined ? {} : { providers: providerInput }),
        },
        prompter,
        profile,
      )
      const existing = profile.current
      const setup = {
        relayUrl: input.relayUrl,
        ...(input.deviceName === undefined ? {} : { deviceName: input.deviceName }),
        ...(clientOnly ? {} : { workspaces: input.workspaces }),
        providers: input.providers,
      }
      const result = input.reusedConfiguration
        ? await profile.update(async () => ({
            configuration: await makeStoredConfiguration(setup, profile.initial),
            roles: [
              ...(existing?.clientToken === undefined ? [] : (["client"] as const)),
              ...(clientOnly || existing?.deviceToken === undefined ? [] : (["device"] as const)),
            ],
          }))
        : await joinRelay({ ...setup, readToken: async () => input.token, clientOnly }, profile)
      const { installed, ...skillWarnings } = await installSkill("all", "init")
      const service = arguments_.options.has("service")
        ? await import("./service.ts").then(({ installDeviceService }) => installDeviceService())
        : undefined
      print({
        initialized: true,
        reused_configuration: input.reusedConfiguration,
        config_path: configurationPath(),
        relay_url: result.configuration.relayUrl,
        device_id: result.configuration.deviceId,
        roles: result.roles,
        workspaces: result.configuration.workspaces,
        skills: installed,
        ...skillWarnings,
        ...(service === undefined ? {} : { service }),
        next:
          service === undefined && !clientOnly
            ? "Run `cohall service install` for background availability, or `cohall device` now. Then run `cohall doctor` and the delegation check in `cohall onboard`."
            : "Run `cohall doctor`, then the delegation check in `cohall onboard`.",
      })
    } finally {
      prompter.close()
    }
    return
  }

  if (command === "service") {
    allowOptions(arguments_, [])
    if (arguments_.positionals.length !== 1 || arguments_.positionals[0] !== "install") {
      throw new Error("Usage: cohall service install")
    }
    const { installDeviceService } = await import("./service.ts")
    print(await installDeviceService())
    return
  }

  if (command === "relay") {
    const action = arguments_.positionals[0]
    if (action === "status" || action === "encrypt") {
      allowOptions(arguments_, [])
      if (arguments_.positionals.length !== 1) throw new Error(`Usage: cohall relay ${action}`)
      const { storageStatus, encryptRelay } = await import("@cohall/relay/storage")
      print(action === "encrypt" ? encryptRelay() : storageStatus())
      return
    }
    const { backupRelay, restoreRelay, switchRelay } = await import("./relay-migration.ts")
    if (action === "backup" || action === "restore") {
      allowOptions(arguments_, action === "backup" ? ["plaintext"] : ["key-file"])
      const directory = arguments_.positionals[1]
      if (directory === undefined || arguments_.positionals.length !== 2) {
        throw new Error(`Usage: cohall relay ${action} <directory>`)
      }
      print(
        await (action === "backup"
          ? backupRelay(directory, { plaintext: arguments_.options.has("plaintext") })
          : restoreRelay(directory, option(arguments_, "key-file"))),
      )
      return
    }
    if (action === "use") {
      allowOptions(arguments_, ["allow-http", "no-restart"])
      if (arguments_.positionals.length !== 2) {
        throw new Error("Usage: cohall relay use <url> [--no-restart] [--allow-http]")
      }
      print(
        await switchRelay({
          relayUrl: arguments_.positionals[1] ?? "",
          restart: !arguments_.options.has("no-restart"),
          allowHttp: arguments_.options.has("allow-http"),
        }),
      )
      return
    }
    throw new Error(
      "Usage: cohall relay [status|encrypt|backup <directory> [--plaintext]|restore <directory> [--key-file <path>]|use <url> [--no-restart] [--allow-http]]",
    )
  }

  if (command === "upgrade") {
    allowOptions(arguments_, ["all", "device", "dry-run", "no-restart", "to"])
    noPositionals(arguments_, command)
    const { normalizeUpgradeTarget, upgrade } = await import("./upgrade.ts")
    const target = option(arguments_, "to")
    const deviceId = option(arguments_, "device")
    const all = arguments_.options.has("all")
    if (deviceId !== undefined && all) throw new Error("Use either --device or --all")
    if (deviceId !== undefined && !Schema.is(DeviceId)(deviceId))
      throw new Error("--device requires a device ID from cohall versions")
    if (all || deviceId !== undefined) {
      const normalizedTarget = normalizeUpgradeTarget(target)
      const { relay } = await client(loadOwnerConfiguration)
      const restart = !arguments_.options.has("no-restart")
      if (arguments_.options.has("dry-run")) {
        const devices = await Effect.runPromise(
          deviceId === undefined ? relay.deviceVersions() : relay.previewDeviceUpgrade(deviceId),
        )
        assertDeviceOperationSupport(devices)
        print({
          dry_run: true,
          requested_version: normalizedTarget,
          restart,
          devices: deviceId === undefined ? devices.map(({ id, name }) => ({ id, name })) : devices,
        })
        return
      }
      const operations = await Effect.runPromise(
        relay.createUpgradeOperations({ target: normalizedTarget, restart }, deviceId),
      )
      print({
        queued: operations.length,
        requested_version: normalizedTarget,
        restart,
        operations,
        next: "Run `cohall upgrades` to inspect progress.",
      })
      return
    }
    print(
      await upgrade({
        currentVersion: version,
        ...(target === undefined ? {} : { target }),
        restart: !arguments_.options.has("no-restart"),
        dryRun: arguments_.options.has("dry-run"),
        delegated: process.env.COHALL_PROVIDER !== undefined,
      }),
    )
    return
  }

  if (command === "upgrades") {
    allowOptions(arguments_, [])
    const { relay } = await client(loadOwnerConfiguration)
    if (arguments_.positionals.length > 0) {
      if (arguments_.positionals.length !== 2 || arguments_.positionals[0] !== "abandon") {
        throw new Error("Usage: cohall upgrades [abandon <operation-id>]")
      }
      print(
        await Effect.runPromise(
          relay.abandonOperation(Schema.decodeUnknownSync(OperationId)(arguments_.positionals[1])),
        ),
      )
      return
    }
    print(await Effect.runPromise(relay.operations()))
    return
  }

  if (command === "join") {
    allowOptions(arguments_, [
      "client-only",
      "name",
      "providers",
      "relay",
      "token-file",
      "workspace",
    ])
    noPositionals(arguments_, command)
    const profile = await configurationForUpdate()
    const existing = profile.current
    const relayUrl = setupRelayUrl(option(arguments_, "relay") ?? existing?.relayUrl)
    const clientOnly = arguments_.options.has("client-only")
    const suppliedWorkspaces = values(arguments_, "workspace")
    const workspaces =
      suppliedWorkspaces.length > 0
        ? suppliedWorkspaces
        : clientOnly
          ? undefined
          : existing?.workspaces
    const deviceName = option(arguments_, "name")
    const providerInput = option(arguments_, "providers")
    const providers =
      providerInput === undefined
        ? undefined
        : providerInput === "auto"
          ? "auto"
          : parseProviders(providerInput)
    if (!clientOnly && (workspaces?.length ?? 0) === 0) {
      throw new Error("At least one --workspace is required when joining a device")
    }
    const { configuration, roles } = await joinRelay(
      {
        relayUrl,
        readToken: () => pairingToken(arguments_),
        clientOnly,
        ...(deviceName === undefined ? {} : { deviceName }),
        ...(workspaces === undefined ? {} : { workspaces }),
        ...(providers === undefined ? {} : { providers }),
      },
      profile,
    )
    print({
      configured: true,
      config_path: configurationPath(),
      relay_url: configuration.relayUrl,
      device_id: configuration.deviceId,
      roles,
      workspaces: configuration.workspaces,
    })
    return
  }

  if (command === "config") {
    allowOptions(arguments_, [])
    noPositionals(arguments_, command)
    const configuration = await readStoredConfiguration()
    print({
      config_path: configurationPath(),
      configured: configuration !== undefined,
      ...(configuration === undefined
        ? {}
        : {
            relay_url: configuration.relayUrl,
            device_id: configuration.deviceId,
            device_name: configuration.deviceName,
            device_description: configuration.deviceDescription,
            workspaces: configuration.workspaces,
            client_credential: configuration.clientToken !== undefined,
            device_credential: configuration.deviceToken !== undefined,
            providers: configuration.providers ?? "auto",
            model: configuration.model,
            sandbox: configuration.sandbox,
            grok_gateway: configuration.grokGateway,
          }),
    })
    return
  }

  if (command === "configure") {
    allowOptions(arguments_, [
      "description",
      "grok-gateway",
      "model",
      "name",
      "providers",
      "relay",
      "sandbox",
      "workspace",
    ])
    noPositionals(arguments_, command)
    const profile = await configurationForUpdate()
    const existing = profile.current
    const relayUrl = normalizeRelayUrl(
      option(arguments_, "relay") ?? existing?.relayUrl ?? "http://127.0.0.1:8787",
    )
    const supplied = values(arguments_, "workspace")
    const workspaces =
      supplied.length === 0
        ? (existing?.workspaces ?? [])
        : await Effect.runPromise(parseWorkspaces("", JSON.stringify(supplied)))
    const sandbox = option(arguments_, "sandbox") ?? existing?.sandbox
    const textSetting = (
      name: string,
      saved: string | undefined,
      normalize?: (value: string) => string,
    ) => {
      const input = option(arguments_, name)?.trim()
      if (input === undefined) return saved
      if (input === "") return undefined
      return normalize ? normalize(input) : input
    }
    const deviceDescription = textSetting("description", existing?.deviceDescription)
    const model = textSetting("model", existing?.model)
    const grokGateway = textSetting("grok-gateway", existing?.grokGateway, resolve)
    const providerInput = option(arguments_, "providers")
    const providers =
      providerInput === undefined
        ? existing?.providers
        : providerInput === "auto"
          ? undefined
          : parseProviders(providerInput)
    const configuration = Schema.decodeUnknownSync(StoredConfiguration)({
      version: 1,
      relayUrl,
      deviceId: existing?.deviceId ?? makeDeviceId(),
      deviceName: option(arguments_, "name") ?? existing?.deviceName ?? hostname(),
      ...(deviceDescription === undefined ? {} : { deviceDescription }),
      workspaces,
      ...credentialsForRelay(existing, relayUrl),
      ...(providers === undefined ? {} : { providers }),
      ...(model === undefined ? {} : { model }),
      ...(grokGateway === undefined ? {} : { grokGateway }),
      ...(sandbox === undefined
        ? {}
        : { sandbox: Schema.decodeUnknownSync(StoredConfiguration.fields.sandbox)(sandbox) }),
    })
    await profile.update(async () => ({ configuration }))
    print({ configured: true, config_path: configurationPath() })
    return
  }

  if (command === "doctor") {
    allowOptions(arguments_, ["all"])
    noPositionals(arguments_, command)
    if (arguments_.options.has("all")) {
      const { relay } = await client()
      print(allDeviceHealth(await Effect.runPromise(relay.deviceHealth()), version))
      return
    }
    const { checkMcp, readMcpHostDiagnostics } = await import("./mcp-diagnostics.ts")
    const { findExecutable } = await import("@cohall/providers")
    const { deviceVersionWarning } = await import("./upgrade.ts")
    const configuration = await readStoredConfiguration()
    const relayUrl = normalizeRelayUrl(
      process.env.COHALL_RELAY_URL ?? configuration?.relayUrl ?? "http://127.0.0.1:8787",
    )
    const storedCredentials = credentialsForRelay(configuration, relayUrl)
    const selectedProviders = environmentProviders(configuration)
    const providerExecutables = Object.fromEntries(
      Provider.literals
        .filter((provider) => provider !== "grok-bot")
        .map((provider) => [
          provider,
          findExecutable(provider === "claude-code" ? "claude" : provider) ?? "not found",
        ]),
    )
    const grokGateway = process.env.COHALL_GROK_GATEWAY ?? configuration?.grokGateway
    const clientToken = await clientCredentialForRelay(configuration, relayUrl)
    const deviceToken = process.env.COHALL_DEVICE_TOKEN ?? storedCredentials.deviceToken
    const hasDeviceCredential = deviceToken !== undefined
    const [relay, mcp, mcpHost, grokBots, workspaceConfiguration] = await Promise.all([
      checkRelay(relayUrl, clientToken, deviceToken),
      clientToken === undefined
        ? { status: "not configured" as const }
        : checkMcp(process.argv[1] ?? "", relayUrl, clientToken),
      readMcpHostDiagnostics(),
      grokGateway === undefined
        ? undefined
        : discoverGrokBots(grokGateway).catch((cause: unknown) =>
            cause instanceof Error ? cause : new Error(String(cause)),
          ),
      checkWorkspaces(configuration),
    ])
    const { relayWarning, clientAuthentication, deviceCredentialWarning } = relay
    const { workspaces, missingWorkspaces, warning: workspaceWarning } = workspaceConfiguration
    const deviceId = process.env.COHALL_DEVICE_ID ?? configuration?.deviceId
    const currentDevice =
      relay.device?.id === deviceId
        ? relay.device
        : clientAuthentication.status === "ok"
          ? clientAuthentication.devices.find((device) => device.id === deviceId)
          : undefined
    const versionWarning = deviceVersionWarning(version, currentDevice?.version)
    const warnings = [
      ...(relayWarning === undefined ? [] : [relayWarning]),
      ...(versionWarning === undefined ? [] : [versionWarning]),
      ...(mcp.status === "error" ? [`MCP check failed: ${mcp.error}`] : []),
      ...mcpHost.warnings,
      ...(mcpHost.status === "unavailable"
        ? [`MCP host diagnostics unavailable: ${mcpHost.error}`]
        : []),
      ...(clientAuthentication.status === "error" ? [clientAuthentication.error] : []),
      ...(deviceCredentialWarning === undefined ? [] : [deviceCredentialWarning]),
      ...(hasDeviceCredential &&
      deviceCredentialWarning === undefined &&
      relayWarning === undefined &&
      clientAuthentication.status !== "error" &&
      currentDevice?.status !== "online" &&
      currentDevice?.status !== "busy"
        ? [
            relay.device === null
              ? "Worker has not registered yet. Start it with cohall device or cohall service install."
              : clientToken === undefined && relay.device === undefined
                ? "Device status cannot be checked without a client credential"
                : "Device daemon is not connected or is not registered with the relay",
          ]
        : []),
      ...(selectedProviders ?? (grokGateway === undefined ? [] : ["grok-bot"])).flatMap(
        (provider) =>
          provider === "grok-bot"
            ? grokBots === undefined
              ? ["Provider grok-bot is selected but no Grok Bot gateway is configured"]
              : grokBots instanceof Error
                ? [`Configured Grok Bot gateway is unavailable: ${grokBots.message}`]
                : []
            : providerExecutables[provider] === "not found"
              ? [`Configured provider ${provider} is not installed or not on PATH`]
              : [],
      ),
      ...(hasDeviceCredential &&
      selectedProviders === undefined &&
      grokGateway === undefined &&
      Object.values(providerExecutables).every((path) => path === "not found")
        ? ["No provider executable is installed or on PATH"]
        : []),
      ...(workspaceWarning === undefined
        ? [
            ...(hasDeviceCredential && workspaces.length === 0
              ? ["No device workspace roots are configured"]
              : []),
            ...missingWorkspaces.map((workspace) => `Workspace root ${workspace} does not exist`),
          ]
        : [workspaceWarning]),
    ]
    print({
      version,
      relay: relayWarning === undefined ? "reachable" : "unreachable",
      relay_url: relayUrl,
      config_path: configurationPath(),
      client_credential: clientToken !== undefined,
      client_authentication:
        clientAuthentication.status === "ok" ? { status: "ok" } : clientAuthentication,
      mcp: { ...mcp, scope: "server self-test" },
      mcp_host: mcpHost,
      device_credential: hasDeviceCredential,
      workspaces,
      providers: providerExecutables,
      ...(grokGateway === undefined
        ? {}
        : {
            grok_gateway: {
              path: grokGateway,
              reachable: Array.isArray(grokBots),
              bots: Array.isArray(grokBots) ? grokBots.length : 0,
            },
          }),
      provider_selection: selectedProviders ?? "auto",
      provider_authentication: "checked when delegated work starts",
      device_status:
        hasDeviceCredential === false ? "not configured" : (currentDevice?.status ?? "unknown"),
      device_version: currentDevice?.version,
      warnings,
    })
    return
  }

  if (command === "versions") {
    allowOptions(arguments_, [])
    noPositionals(arguments_, command)
    const { relay } = await client()
    const devices = await Effect.runPromise(
      relay.deviceVersions().pipe(Effect.retry({ ...outageRetry, times: 1 })),
    )
    print(deviceVersions(devices, version))
    return
  }

  if (command === "usage") {
    allowOptions(arguments_, [])
    noPositionals(arguments_, command)
    const { relay } = await client()
    print({
      ...(await Effect.runPromise(relay.usage())),
      scope: "Retained Cohall task activity; provider token and billing usage are not available.",
    })
    return
  }

  if (
    command === "pair" ||
    command === "sessions" ||
    command === "revoke" ||
    command === "forget"
  ) {
    const { configuration, relay } = await client(loadOwnerConfiguration)
    if (command === "pair") {
      allowOptions(arguments_, [
        "client-only",
        "worker-only",
        "restricted",
        "allow-device",
        "label",
      ])
      noPositionals(arguments_, command)
      const clientOnly = arguments_.options.has("client-only")
      const workerOnly = arguments_.options.has("worker-only")
      const targets = [...new Set(values(arguments_, "allow-device").map((id) => id.toLowerCase()))]
      const restricted = arguments_.options.has("restricted") || targets.length > 0
      if (workerOnly && (clientOnly || restricted))
        throw new Error("--worker-only cannot be combined with client access options")
      if (targets.some((id) => !Schema.is(DeviceId)(id)))
        throw new Error("Use a device ID from cohall devices for --allow-device")
      const scope = restricted
        ? Schema.decodeUnknownSync(ClientScope)({
            tasks: "own",
            ...(targets.length > 0 ? { targets } : {}),
          })
        : undefined
      const roles = clientOnly
        ? (["client"] as const)
        : workerOnly
          ? (["device"] as const)
          : (["client", "device"] as const)
      const credential = await Effect.runPromise(
        relay.createPairing({
          label: option(arguments_, "label") ?? "Cohall device",
          roles,
          ...(scope === undefined ? {} : { scope }),
        }),
      )
      print({
        relay_url: configuration.relayUrl,
        pairing_token: credential.token,
        expires_at: credential.expiresAt,
        roles,
        scope,
        join_instructions: `Join my existing Cohall relay at ${configuration.relayUrl} as ${clientOnly ? "a client that submits work only" : workerOnly ? "a worker only" : "a worker and client"}. Follow https://github.com/AksharP5/cohall/blob/main/docs/onboarding.md, "Join an existing relay". I will provide the one-time pairing token separately. Read it through a hidden terminal prompt, stdin, or a token file. ${clientOnly ? "Use cohall init --client-only. No device service is needed." : "Choose existing workspace roots and installed providers before running cohall init."} Finish the verification steps and report what passed.`,
      })
      return
    }
    if (command === "sessions") {
      allowOptions(arguments_, [])
      noPositionals(arguments_, command)
      print(await Effect.runPromise(relay.authSessions()))
      return
    }
    if (command === "forget") {
      allowOptions(arguments_, [])
      print(
        await Effect.runPromise(
          relay.forgetDevice(
            Schema.decodeUnknownSync(DeviceId)(identifier(arguments_, "device id")),
          ),
        ),
      )
      return
    }
    allowOptions(arguments_, [])
    print(
      await Effect.runPromise(
        relay.revokeAuthSession(
          Schema.decodeUnknownSync(AuthSessionId)(identifier(arguments_, "session id")),
        ),
      ),
    )
    return
  }

  if (command === "request-input") {
    allowOptions(arguments_, ["question", "run-id"])
    const rawQuestion = option(arguments_, "question")
    if (rawQuestion === undefined) throw new Error("--question is required")
    const question = Schema.decodeUnknownSync(RequestTaskInput.fields.question)(rawQuestion)
    const id =
      arguments_.positionals.length === 0
        ? undefined
        : Schema.decodeUnknownSync(TaskId)(identifier(arguments_, "task id"))
    const rawRunId = option(arguments_, "run-id")
    const runId = rawRunId === undefined ? undefined : Schema.decodeUnknownSync(TaskRunId)(rawRunId)
    const configuration = await Effect.runPromise(loadTaskUpdateConfiguration)
    print(await Effect.runPromise(requestInput(configuration, question, id, runId)))
    return
  }
  if (command === "progress") {
    allowOptions(arguments_, ["message"])
    const id = arguments_.positionals.length === 0 ? undefined : identifier(arguments_, "task id")
    const note = option(arguments_, "message")
    if (note === undefined) throw new Error("--message is required")
    const configuration = await Effect.runPromise(loadTaskUpdateConfiguration)
    print(await Effect.runPromise(reportProgress(configuration, note, id)))
    return
  }

  if (!clientCommands.has(command)) throw new Error(`Unknown Cohall command: ${command}`)
  const { configuration, relay } = await client()
  if (command === "answer") {
    allowOptions(arguments_, ["request-id", "message", "message-file"])
    const id = Schema.decodeUnknownSync(TaskId)(identifier(arguments_, "task id"))
    const requestId = option(arguments_, "request-id")
    if (requestId === undefined)
      throw new Error("--request-id is required; use the input request id from status or inbox")
    const answer = await readInput(arguments_, "message")
    if (answer === undefined) throw new Error("--message or --message-file is required")
    const input = Schema.decodeUnknownSync(AnswerTaskInput)({ requestId, answer })
    print(taskResult(await Effect.runPromise(relay.answerTaskInput(id, input))))
    return
  }
  if (command === "devices") {
    allowOptions(arguments_, ["watch", "interval"])
    noPositionals(arguments_, command)
    if (!arguments_.options.has("watch")) {
      if (arguments_.options.has("interval")) throw new Error("--interval requires --watch")
      print(await Effect.runPromise(relay.devices()))
      return
    }
    const interval = Number(option(arguments_, "interval") ?? "5")
    if (!Number.isInteger(interval) || interval < 1 || interval > 300)
      throw new Error("--interval must be a whole number from 1 to 300 seconds")
    if (process.stdout.isTTY !== true) {
      printLine(await Effect.runPromise(relay.deviceOverview()))
      return
    }
    const controller = new AbortController()
    const stop = () => controller.abort()
    process.on("SIGINT", stop)
    process.on("SIGTERM", stop)
    try {
      await Effect.runPromise(
        watchDevices(relay, interval, (update) => {
          process.stdout.write(`\u001b[H\u001b[2J${renderDeviceWatch(update, version)}`)
        }),
        { signal: controller.signal },
      ).catch((cause: unknown) => {
        if (!controller.signal.aborted) throw cause
      })
    } finally {
      process.off("SIGINT", stop)
      process.off("SIGTERM", stop)
    }
    return
  }
  if (command === "bots") {
    allowOptions(arguments_, [])
    noPositionals(arguments_, command)
    const devices = await Effect.runPromise(relay.botHosts())
    print(listBots(devices))
    // Stdout stays the bot list that scripts parse; the reason it is short goes to stderr.
    for (const warning of gatewayWarnings(devices)) console.error(warning)
    return
  }
  if (command === "delegate" || command === "send") {
    allowOptions(arguments_, [
      "context",
      "context-file",
      "deadline",
      "attach",
      "no-wait",
      "parent",
      "prompt",
      "prompt-file",
      "provider",
      "request-id",
      "target",
      "thread",
      "timeout",
      "workspace",
    ])
    const workspace = option(arguments_, "workspace")
    const waitSeconds = timeout(arguments_)
    const positionalTarget =
      command === "send" && arguments_.positionals[0]?.startsWith("@")
        ? arguments_.positionals[0]
        : undefined
    const positionals =
      positionalTarget === undefined ? arguments_.positionals : arguments_.positionals.slice(1)
    if (positionalTarget !== undefined && option(arguments_, "target") !== undefined) {
      throw new Error("Use either a positional target or --target, not both")
    }
    if (option(arguments_, "prompt") === "-" && option(arguments_, "context") === "-") {
      throw new Error("Only one of --prompt and --context may read from stdin")
    }
    const suppliedPrompt = await readInput(arguments_, "prompt")
    const prompt = suppliedPrompt ?? positionals.join(" ")
    if (prompt.trim().length === 0) {
      throw new Error("A prompt is required")
    }
    if (suppliedPrompt !== undefined && positionals.length > 0) {
      throw new Error("Use either a positional prompt or --prompt, not both")
    }
    const context = await readInput(arguments_, "context")
    const attachments = await readInputAttachments(values(arguments_, "attach"))
    const target = positionalTarget ?? option(arguments_, "target")
    const thread = option(arguments_, "thread")
    const provider = option(arguments_, "provider")
    const parent = option(arguments_, "parent")
    const deadline = option(arguments_, "deadline")
    const requestId = option(arguments_, "request-id")
    const task = await Effect.runPromise(
      createDelegation(relay, configuration, {
        prompt,
        ...(requestId === undefined
          ? {}
          : { requestId: Schema.decodeUnknownSync(TaskRequestId)(requestId) }),
        ...(target === undefined ? {} : { target }),
        ...(context === undefined ? {} : { context }),
        ...(thread === undefined ? {} : { threadId: Schema.decodeUnknownSync(ThreadId)(thread) }),
        ...(parent === undefined ? {} : { parentTaskId: Schema.decodeUnknownSync(TaskId)(parent) }),
        ...(workspace === undefined ? {} : { workspace }),
        ...(provider === undefined
          ? {}
          : { provider: Schema.decodeUnknownSync(Provider)(provider) }),
        ...(attachments.length === 0 ? {} : { attachments }),
        ...(deadline === undefined
          ? {}
          : { expiresAt: Schema.decodeUnknownSync(TaskDeadline)(deadline) }),
      }),
    )
    const completed = arguments_.options.has("no-wait")
      ? task
      : await Effect.runPromise(waitForTask(relay, task, waitSeconds))
    print(
      arguments_.options.has("no-wait")
        ? taskResult(completed)
        : await acknowledgedTaskResult(relay, completed),
    )
    return
  }
  if (command === "inbox") {
    allowOptions(arguments_, [])
    if (arguments_.positionals[0] === "ack") {
      if (arguments_.positionals.length !== 2) throw new Error("Usage: cohall inbox ack <task-id>")
      const id = Schema.decodeUnknownSync(TaskId)(arguments_.positionals[1])
      print(await Effect.runPromise(relay.acknowledgeCompletion(id)))
      return
    }
    noPositionals(arguments_, command)
    print(await Effect.runPromise(relay.inbox()))
    return
  }
  if (command === "status") {
    allowOptions(arguments_, [])
    const id = Schema.decodeUnknownSync(TaskId)(identifier(arguments_, "task id"))
    print(
      taskResult(await Effect.runPromise(relay.getTaskStatus(id).pipe(Effect.retry(outageRetry)))),
    )
    return
  }
  if (command === "attachments") {
    allowOptions(arguments_, [])
    const id = Schema.decodeUnknownSync(TaskId)(identifier(arguments_, "task id"))
    print(await Effect.runPromise(relay.listAttachments(id)))
    return
  }
  if (command === "download") {
    allowOptions(arguments_, ["output", "direction"])
    if (arguments_.positionals.length !== 2) {
      throw new Error(
        "Usage: cohall download <task-id> <name> --output path [--direction input|output]",
      )
    }
    const destination = option(arguments_, "output")
    if (destination === undefined) {
      throw new Error("--output is required")
    }
    const id = Schema.decodeUnknownSync(TaskId)(arguments_.positionals[0])
    const name = Schema.decodeUnknownSync(AttachmentName)(arguments_.positionals[1])
    const directionInput = option(arguments_, "direction")
    const direction =
      directionInput === undefined
        ? undefined
        : Schema.decodeUnknownSync(AttachmentDirection)(directionInput)
    const data = await Effect.runPromise(relay.readAttachment(id, name, direction))
    await writeFile(destination, data, { flag: "wx", mode: 0o600 })
    print({ task_id: id, name, path: resolve(destination), bytes: data.length })
    return
  }
  if (command === "trace") {
    allowOptions(arguments_, ["follow"])
    const id = Schema.decodeUnknownSync(TaskId)(identifier(arguments_, "task id"))
    if (arguments_.options.has("follow")) {
      await Effect.runPromise(followTaskTrace(relay, id, printLine))
      return
    }
    print(await Effect.runPromise(relay.traceTask(id)))
    return
  }
  if (command === "wait") {
    allowOptions(arguments_, ["timeout"])
    const id = Schema.decodeUnknownSync(TaskId)(identifier(arguments_, "task id"))
    print(
      await acknowledgedTaskResult(
        relay,
        await Effect.runPromise(waitForTask(relay, id, timeout(arguments_))),
      ),
    )
    return
  }
  if (command === "cancel") {
    allowOptions(arguments_, [])
    const id = Schema.decodeUnknownSync(TaskId)(identifier(arguments_, "task id"))
    print(taskResult(await Effect.runPromise(relay.cancelTask(id))))
    return
  }
  if (command === "thread") {
    allowOptions(arguments_, [])
    const id = Schema.decodeUnknownSync(ThreadId)(identifier(arguments_, "thread id"))
    print(await Effect.runPromise(relay.threadHistory(id)))
  }
}
