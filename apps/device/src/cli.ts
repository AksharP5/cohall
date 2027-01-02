import { RelayClient, outageRetry, type CommandClient } from "@cohall/client"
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
  isSettledTask,
  type TaskSnapshot,
  makeDeviceId,
  version,
} from "@cohall/protocol"
import { Effect, Schema } from "effect"
import { isUtf8 } from "node:buffer"
import { open, stat } from "node:fs/promises"
import { hostname } from "node:os"
import { resolve } from "node:path"
import {
  StoredConfiguration,
  clientCredentialForRelay,
  configurationPath,
  configurationForUpdate,
  credentialsForRelay,
  devicePairingMismatch,
  environmentProviders,
  environmentWorkspaces,
  loadClientConfiguration,
  loadDeviceConfiguration,
  loadOwnerConfiguration,
  loadTaskUpdateConfiguration,
  makeStoredConfiguration,
  normalizeRelayUrl,
  parseProvider,
  parseProviders,
  parseWorkspaces,
  readStoredConfiguration,
} from "./config.ts"
import {
  createDelegation,
  followTaskTrace,
  gatewayWarnings,
  listBots,
  markResultSeen,
  rejectUnmarkedTarget,
  reportProgress,
  taskResult,
  waitForTask,
  requestInput,
} from "./delegation.ts"
import { allDeviceHealth, deviceVersions } from "./device-overview.ts"
import { checkRelay } from "./relay-diagnostics.ts"
import type { Prompter } from "./setup.ts"
import { readInputAttachments } from "./task-attachments.ts"
import { readBoundedFile } from "./bounded-file.ts"
import { commandOutput } from "./command-output.ts"
import { createPrivateFile } from "./private-file.ts"
import { existingWorkerLog } from "./worker-log.ts"
import {
  allowOptions,
  noPositionals,
  option,
  parseArguments,
  values,
  type Arguments,
} from "./arguments.ts"

const decodeArgument = <A>(schema: Schema.Decoder<A>, label: string, value: unknown): A => {
  try {
    return Schema.decodeUnknownSync(schema)(value)
  } catch (cause) {
    throw new Error(`Invalid ${label}: ${cause instanceof Error ? cause.message : String(cause)}`, {
      cause,
    })
  }
}
const identifier = <A>(arguments_: Arguments, label: string, schema: Schema.Decoder<A>): A => {
  const value = arguments_.positionals[0]
  if (value === undefined) {
    throw new Error(`${label} is required`)
  }
  if (arguments_.positionals.length > 1) {
    throw new Error(`Unexpected arguments after ${label}`)
  }
  return decodeArgument(schema, label, value)
}
const print = (value: unknown) => commandOutput.print(JSON.stringify(value, null, 2))
const printLine = async (value: unknown) => commandOutput.print(JSON.stringify(value))

const printTaskResult = async (task: TaskSnapshot) => {
  try {
    await print(taskResult(task))
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause)
    const recovery = isSettledTask(task)
      ? `Read the result with cohall status ${task.id}`
      : `Cohall accepted the task. Resume with cohall wait ${task.id}`
    throw new Error(`${reason}. ${recovery}`, { cause })
  }
}

const collectResult = async (
  relay: CommandClient,
  task: TaskSnapshot | TaskId,
  waitSeconds: number,
): Promise<void> => {
  const id = typeof task === "string" ? task : task.id
  const resume = `Resume with cohall wait ${id}`
  const stopped = (signal: NodeJS.Signals) => {
    process.stderr.write(`Stopped waiting, but the task continues.\n${resume}\n`, () =>
      process.kill(process.pid, signal),
    )
  }
  if (typeof task !== "string" && !isSettledTask(task)) {
    if (process.stdout.isTTY && process.stderr.isTTY) {
      console.error(`Task accepted. Ctrl-C stops waiting without cancelling the task.\n${resume}`)
    } else {
      // An agent's shell can stop the wait at its own time limit, before the ID is printed.
      process.once("SIGINT", stopped)
      process.once("SIGTERM", stopped)
    }
  }
  const completed = await Effect.runPromise(waitForTask(relay, task, waitSeconds)).finally(() => {
    process.off("SIGINT", stopped)
    process.off("SIGTERM", stopped)
  })
  await printTaskResult(completed)
  const warning = await markResultSeen(relay, completed)
  if (warning !== undefined) {
    console.error(JSON.stringify({ task_id: completed.id, inbox_warning: warning }))
  }
}

const inputText = (bytes: Buffer, label: string): string => {
  if (!isUtf8(bytes)) throw new Error(`${label} must contain valid UTF-8 text`)
  return bytes.toString("utf8")
}

const inputTooLarge = (label: string, limit: number) =>
  new Error(`${label} exceeds ${limit < 1024 ? `${limit} bytes` : `${limit / 1024} KiB`}`)

const readTextFile = async (path: string, limit: number, label: string): Promise<string> => {
  const metadata = await stat(path).catch((cause: unknown) => {
    if (cause instanceof Error && "code" in cause && cause.code === "ENOENT")
      throw new Error(`${label} does not exist: ${path}`)
    throw cause
  })
  if (metadata.size > limit) throw inputTooLarge(label, limit)
  const file = await open(path, "r")
  try {
    const data = await readBoundedFile(file, limit)
    if (data.length > limit) throw inputTooLarge(label, limit)
    return inputText(data, label)
  } finally {
    await file.close()
  }
}

const inputSource = (arguments_: Arguments, name: "prompt" | "context" | "message") => {
  const direct = option(arguments_, name)
  const path = option(arguments_, `${name}-file`)
  if (direct !== undefined && path !== undefined) {
    throw new Error(`Use either --${name} or --${name}-file, not both`)
  }
  if (direct === "-" || path === "-") return { name, kind: "stdin" } as const
  if (path !== undefined) return { name, kind: "file", path } as const
  if (direct !== undefined) return { name, kind: "text", text: direct } as const
  return undefined
}

const readInput = async (source: ReturnType<typeof inputSource>) => {
  if (source === undefined) return undefined
  const { name } = source
  const byteLimit = name === "message" ? 4 * 131_072 : 131_072
  const result =
    source.kind === "file"
      ? await readTextFile(source.path, byteLimit, `${name} file`)
      : source.kind === "stdin"
        ? await readStdin(byteLimit, name)
        : source.text
  if (result.length > 131_072) {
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
    if (size > limit) throw inputTooLarge(label, limit)
    chunks.push(bytes)
  }
  return inputText(Buffer.concat(chunks, size), `${label} on stdin`)
}

const readTaskInput = async (arguments_: Arguments, positionals: ReadonlyArray<string>) => {
  const promptSource = inputSource(arguments_, "prompt")
  const contextSource = inputSource(arguments_, "context")
  if (promptSource !== undefined && positionals.length > 0) {
    throw new Error("Use a positional prompt, --prompt or --prompt-file only once")
  }
  if (promptSource?.kind === "stdin" && contextSource?.kind === "stdin") {
    throw new Error("Only one of prompt and context may read from stdin")
  }
  const prompt = (await readInput(promptSource)) ?? positionals.join(" ")
  if (prompt.trim().length === 0) throw new Error("A prompt is required")
  const context = await readInput(contextSource)
  const attachments = await readInputAttachments(values(arguments_, "attach"))
  return {
    prompt,
    ...(context === undefined ? {} : { context }),
    ...(attachments.length === 0 ? {} : { attachments }),
  }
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
  if (path !== undefined) return readTextFile(path, 512, "Pairing token file")
  if (!canPrompt()) return readStdin(512, "Pairing token")
  const { terminalPrompter } = await import("./setup.ts")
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

const client = async (load = loadClientConfiguration, showOutages = false) => {
  const configuration = await Effect.runPromise(load)
  let warning: NodeJS.Timeout | undefined
  let shown = false
  return {
    configuration,
    relay: RelayClient.makeForCommands({
      baseUrl: configuration.relayUrl,
      token: configuration.token,
      onOutage() {
        if (!showOutages || shown || warning !== undefined || !process.stderr.isTTY) return
        // Give an immediate retry time to confirm the relay is still reachable.
        warning = setTimeout(() => {
          shown = true
          console.error("Cannot reach the relay. Retrying.")
        }, 500).unref()
      },
      onResponse() {
        clearTimeout(warning)
        warning = undefined
      },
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
  "tasks",
  "thread",
  "trace",
  "wait",
])

export const runCli = async (command: string, raw: ReadonlyArray<string>): Promise<void> => {
  const arguments_ = parseArguments(raw, command)

  if (command === "reply") {
    allowOptions(arguments_, ["message", "message-file", "error", "question", "run-id"])
    const id = identifier(arguments_, "task id", TaskId)
    const error = option(arguments_, "error")
    const question = option(arguments_, "question")
    const rawRunId = option(arguments_, "run-id")
    const runId =
      rawRunId === undefined ? undefined : decodeArgument(TaskRunId, "--run-id", rawRunId)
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
        ? await readInput(inputSource(arguments_, "message"))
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
    const { writeBotReply } = await import("./bot-replies.ts")
    await writeBotReply(id, reply, runId)
    return print({ submitted: true, task_id: id })
  }

  if (command === "init") {
    const { guidedSetupInput, joinRelay, terminalPrompter } = await import("./setup.ts")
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
      const { installSkill } = await import("./install-skill.ts")
      const { installed, ...skillWarnings } = await installSkill("all", "init")
      const service = arguments_.options.has("service")
        ? await import("./service.ts")
            .then(({ installDeviceService }) => installDeviceService())
            .catch((cause: unknown) => {
              throw new Error(
                `Setup is saved, but the worker service was not installed: ${cause instanceof Error ? cause.message : String(cause)}`,
                { cause },
              )
            })
        : undefined
      await print({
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
    // An unpaired worker would fail at once, and the service would restart it forever.
    await Effect.runPromise(loadDeviceConfiguration)
    const { installDeviceService } = await import("./service.ts")
    return print(await installDeviceService())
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
        const devices = await Effect.runPromise(relay.previewDeviceUpgrade(deviceId))
        assertDeviceOperationSupport(devices)
        return print({
          dry_run: true,
          requested_version: normalizedTarget,
          restart,
          devices: deviceId === undefined ? devices.map(({ id, name }) => ({ id, name })) : devices,
        })
      }
      const operations = await Effect.runPromise(
        relay.createUpgradeOperations({ target: normalizedTarget, restart }, deviceId),
      )
      return print({
        queued: operations.length,
        requested_version: normalizedTarget,
        restart,
        operations,
        next:
          operations.length === 1 && operations[0]
            ? `Run \`cohall upgrades ${operations[0].id}\` to inspect progress.`
            : "Run `cohall upgrades` to inspect progress.",
      })
    }
    const delegated = process.env.COHALL_PROVIDER !== undefined
    return print(
      await upgrade({
        currentVersion: version,
        ...(target === undefined ? {} : { target }),
        restart: !arguments_.options.has("no-restart"),
        dryRun: arguments_.options.has("dry-run"),
        delegated,
        onDownloadRetry(version, delayMs) {
          if (!delegated && process.stdout.isTTY && process.stderr.isTTY)
            console.error(`Cohall ${version} download unavailable. Retrying in ${delayMs / 1000}s.`)
        },
      }),
    )
  }

  if (command === "upgrades") {
    allowOptions(arguments_, [])
    const { relay } = await client(loadOwnerConfiguration)
    const [first, second] = arguments_.positionals
    if (first === undefined) {
      return print(await Effect.runPromise(relay.operations()))
    }
    const abandon = first === "abandon"
    if (arguments_.positionals.length !== (abandon ? 2 : 1)) {
      throw new Error("Usage: cohall upgrades [<operation-id> | abandon <operation-id>]")
    }
    const id = decodeArgument(OperationId, "operation id", abandon ? second : first)
    return print(
      await Effect.runPromise(abandon ? relay.abandonOperation(id) : relay.getOperation(id)),
    )
  }

  if (command === "join") {
    const { joinRelay, setupRelayUrl } = await import("./setup.ts")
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
    return print({
      configured: true,
      config_path: configurationPath(),
      relay_url: configuration.relayUrl,
      device_id: configuration.deviceId,
      roles,
      workspaces: configuration.workspaces,
    })
  }

  if (command === "config") {
    allowOptions(arguments_, [])
    noPositionals(arguments_, command)
    const configuration = await readStoredConfiguration()
    return print({
      config_path: configurationPath(),
      configured: configuration !== undefined,
      ...(configuration === undefined
        ? {}
        : {
            relay_url: normalizeRelayUrl(configuration.relayUrl),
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
        : { sandbox: decodeArgument(StoredConfiguration.fields.sandbox, "--sandbox", sandbox) }),
    })
    await profile.update(async () => ({ configuration }))
    return print({ configured: true, config_path: configurationPath() })
  }

  if (command === "doctor") {
    allowOptions(arguments_, ["all"])
    noPositionals(arguments_, command)
    if (arguments_.options.has("all")) {
      const { relay } = await client()
      return print(allDeviceHealth(await Effect.runPromise(relay.deviceHealth()), version))
    }
    const { readMcpHostDiagnostics } = await import("./mcp-host-diagnostics.ts")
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
        : import("./mcp-diagnostics.ts").then(({ checkMcp }) =>
            checkMcp(process.argv[1] ?? "", relayUrl, clientToken),
          ),
      readMcpHostDiagnostics(),
      grokGateway === undefined
        ? undefined
        : import("./grok-bot.ts").then(({ discoverGrokBots }) =>
            discoverGrokBots(grokGateway).catch((cause: unknown) =>
              cause instanceof Error ? cause : new Error(String(cause)),
            ),
          ),
      checkWorkspaces(configuration),
    ])
    const { relayWarning, clientAuthentication, boundDeviceId } = relay
    const { workspaces, missingWorkspaces, warning: workspaceWarning } = workspaceConfiguration
    const deviceId = process.env.COHALL_DEVICE_ID ?? configuration?.deviceId
    const mismatched = boundDeviceId !== undefined && boundDeviceId !== deviceId
    const deviceCredentialWarning = mismatched
      ? devicePairingMismatch
      : relay.deviceCredentialWarning
    // A null device means this pairing has never registered. Only a missing field needs a fallback.
    const currentDevice =
      mismatched || !hasDeviceCredential
        ? undefined
        : relay.device !== undefined
          ? relay.device
          : clientAuthentication.status === "ok"
            ? clientAuthentication.devices.find((device) => device.id === deviceId)
            : undefined
    const versionWarning = deviceVersionWarning(version, currentDevice?.version)
    const warnings = [
      ...(clientToken === undefined && !hasDeviceCredential
        ? ["This computer is not paired with a relay. Run cohall onboard for the steps."]
        : []),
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
                : relay.device?.lastSeenAt === undefined
                  ? "Device daemon is not connected or is not registered with the relay"
                  : `Device daemon is not connected. The relay last heard from it at ${relay.device.lastSeenAt}. If that was moments ago, it may be reconnecting, so check again`,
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
    return print({
      version,
      relay: relayWarning === undefined ? "reachable" : "unreachable",
      relay_version: relay.relayVersion,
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
      worker_log: existingWorkerLog(),
      warnings,
    })
  }

  if (command === "versions") {
    allowOptions(arguments_, [])
    noPositionals(arguments_, command)
    const { relay } = await client()
    const devices = await Effect.runPromise(
      relay.deviceVersions().pipe(Effect.retry({ ...outageRetry, times: 1 })),
    )
    return print(deviceVersions(devices, version))
  }

  if (command === "usage") {
    allowOptions(arguments_, [])
    noPositionals(arguments_, command)
    const { relay } = await client()
    return print({
      ...(await Effect.runPromise(relay.usage())),
      scope: "Retained Cohall task activity; provider token and billing usage are not available.",
    })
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
      return print({
        relay_url: configuration.relayUrl,
        pairing_token: credential.token,
        expires_at: credential.expiresAt,
        roles,
        scope,
        join_instructions: `Join my existing Cohall relay at ${configuration.relayUrl} as ${clientOnly ? "a client that submits work only" : workerOnly ? "a worker only" : "a worker and client"}. Follow https://github.com/AksharP5/cohall/blob/main/docs/onboarding.md, "Join an existing relay". I will provide the one-time pairing token separately. Read it through a hidden terminal prompt, stdin, or a token file. ${clientOnly ? "Use cohall init --client-only. No device service is needed." : "Choose existing workspace roots and installed providers before running cohall init."} Finish the verification steps and report what passed.`,
      })
    }
    if (command === "sessions") {
      allowOptions(arguments_, [])
      noPositionals(arguments_, command)
      return print(await Effect.runPromise(relay.authSessions()))
    }
    if (command === "forget") {
      allowOptions(arguments_, [])
      return print(
        await Effect.runPromise(relay.forgetDevice(identifier(arguments_, "device id", DeviceId))),
      )
    }
    allowOptions(arguments_, [])
    return print(
      await Effect.runPromise(
        relay.revokeAuthSession(identifier(arguments_, "session id", AuthSessionId)),
      ),
    )
  }

  if (command === "request-input") {
    allowOptions(arguments_, ["question", "run-id"])
    const rawQuestion = option(arguments_, "question")
    if (rawQuestion === undefined) throw new Error("--question is required")
    const question = Schema.decodeUnknownSync(RequestTaskInput.fields.question)(rawQuestion)
    const id =
      arguments_.positionals.length === 0 ? undefined : identifier(arguments_, "task id", TaskId)
    const rawRunId = option(arguments_, "run-id")
    const runId =
      rawRunId === undefined ? undefined : decodeArgument(TaskRunId, "--run-id", rawRunId)
    const configuration = await Effect.runPromise(loadTaskUpdateConfiguration)
    return print(await Effect.runPromise(requestInput(configuration, question, id, runId)))
  }
  if (command === "progress") {
    allowOptions(arguments_, ["message"])
    const id =
      arguments_.positionals.length === 0 ? undefined : identifier(arguments_, "task id", TaskId)
    const note = option(arguments_, "message")
    if (note === undefined) throw new Error("--message is required")
    const configuration = await Effect.runPromise(loadTaskUpdateConfiguration)
    return print(await Effect.runPromise(reportProgress(configuration, note, id)))
  }

  if (!clientCommands.has(command))
    throw new Error(
      `Unknown Cohall command: ${command.split("=", 1)[0]}. Run cohall --help for the list.`,
    )
  const { configuration, relay } = await client(
    loadClientConfiguration,
    // The live device view redraws the screen and shows outages itself.
    !arguments_.options.has("watch"),
  )
  if (command === "answer") {
    allowOptions(arguments_, ["request-id", "message", "message-file"])
    const id = identifier(arguments_, "task id", TaskId)
    const rawRequestId = option(arguments_, "request-id")
    if (rawRequestId === undefined)
      throw new Error("--request-id is required; use the input request id from status or inbox")
    const requestId = decodeArgument(AnswerTaskInput.fields.requestId, "--request-id", rawRequestId)
    const message = await readInput(inputSource(arguments_, "message"))
    if (message === undefined) throw new Error("--message or --message-file is required")
    const answer = Schema.decodeUnknownSync(AnswerTaskInput.fields.answer)(message)
    return print(
      taskResult(await Effect.runPromise(relay.answerTaskInput(id, { requestId, answer }))),
    )
  }
  if (command === "devices") {
    allowOptions(arguments_, ["watch", "interval"])
    noPositionals(arguments_, command)
    if (!arguments_.options.has("watch")) {
      if (arguments_.options.has("interval")) throw new Error("--interval requires --watch")
      return print(await Effect.runPromise(relay.devices().pipe(Effect.retry(outageRetry))))
    }
    const interval = Number(option(arguments_, "interval") ?? "5")
    if (!Number.isInteger(interval) || interval < 1 || interval > 300)
      throw new Error("--interval must be a whole number from 1 to 300 seconds")
    if (process.stdout.isTTY !== true) {
      await printLine(await Effect.runPromise(relay.deviceOverview()))
      return
    }
    const { runDeviceWatch } = await import("./device-watch.ts")
    await runDeviceWatch(relay, interval, version)
    return
  }
  if (command === "bots") {
    allowOptions(arguments_, [])
    noPositionals(arguments_, command)
    const devices = await Effect.runPromise(relay.botHosts().pipe(Effect.retry(outageRetry)))
    await print(listBots(devices))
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
    const explicitTarget = option(arguments_, "target")
    // With --target, a prompt for delegate can still start with an @file mention.
    const positionalTarget =
      arguments_.positionals[0]?.startsWith("@") &&
      (command === "send" || explicitTarget === undefined)
        ? arguments_.positionals[0]
        : undefined
    const positionals =
      positionalTarget === undefined ? arguments_.positionals : arguments_.positionals.slice(1)
    if (positionalTarget !== undefined && explicitTarget !== undefined) {
      throw new Error("Use either a positional target or --target, not both")
    }
    const target = positionalTarget ?? explicitTarget
    const [firstWord] = positionals
    if (target === undefined && firstWord !== undefined && positionals.length > 1)
      await Effect.runPromise(rejectUnmarkedTarget(relay, firstWord))
    const thread = option(arguments_, "thread")
    const provider = option(arguments_, "provider")
    const parent = option(arguments_, "parent")
    const deadline = option(arguments_, "deadline")
    const requestId = option(arguments_, "request-id")
    const task = await Effect.runPromise(
      createDelegation(relay, configuration, {
        ...(requestId === undefined
          ? {}
          : { requestId: decodeArgument(TaskRequestId, "--request-id", requestId) }),
        ...(target === undefined ? {} : { target }),
        ...(thread === undefined ? {} : { threadId: decodeArgument(ThreadId, "--thread", thread) }),
        ...(parent === undefined
          ? {}
          : { parentTaskId: decodeArgument(TaskId, "--parent", parent) }),
        ...(workspace === undefined ? {} : { workspace }),
        ...(provider === undefined ? {} : { provider: parseProvider(provider) }),
        ...(deadline === undefined
          ? {}
          : { expiresAt: decodeArgument(TaskDeadline, "--deadline", deadline) }),
        ...(await readTaskInput(arguments_, positionals)),
      }),
    )
    if (arguments_.options.has("no-wait")) return printTaskResult(task)
    await collectResult(relay, task, waitSeconds)
    return
  }
  if (command === "tasks") {
    allowOptions(arguments_, ["active", "after"])
    noPositionals(arguments_, command)
    const active = arguments_.options.has("active")
    return print(
      await Effect.runPromise(relay.listTasks({ active, after: option(arguments_, "after") })),
    )
  }
  if (command === "inbox") {
    if (arguments_.positionals[0] === "ack") {
      allowOptions(arguments_, ["all"])
      const all = arguments_.options.has("all")
      if (arguments_.positionals.length !== (all ? 1 : 2))
        throw new Error("Usage: cohall inbox ack (<task-id> | --all)")
      if (all) {
        return print(await Effect.runPromise(relay.clearInbox()))
      }
      const id = decodeArgument(TaskId, "task id", arguments_.positionals[1])
      return print(await Effect.runPromise(relay.acknowledgeCompletion(id)))
    }
    allowOptions(arguments_, ["after"])
    noPositionals(arguments_, command)
    return print(await Effect.runPromise(relay.inbox(option(arguments_, "after"))))
  }
  if (command === "status") {
    allowOptions(arguments_, [])
    const id = identifier(arguments_, "task id", TaskId)
    return print(
      taskResult(await Effect.runPromise(relay.getTaskStatus(id).pipe(Effect.retry(outageRetry)))),
    )
  }
  if (command === "attachments") {
    allowOptions(arguments_, [])
    const id = identifier(arguments_, "task id", TaskId)
    return print(await Effect.runPromise(relay.listAttachments(id)))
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
    const id = decodeArgument(TaskId, "task id", arguments_.positionals[0])
    const name = Schema.decodeUnknownSync(AttachmentName)(arguments_.positionals[1])
    const directionInput = option(arguments_, "direction")
    const direction =
      directionInput === undefined
        ? undefined
        : decodeArgument(AttachmentDirection, "--direction", directionInput)
    const data = await Effect.runPromise(
      relay.readAttachment(id, name, direction).pipe(Effect.retry(outageRetry)),
    )
    await createPrivateFile(destination, data)
    return print({ task_id: id, name, path: resolve(destination), bytes: data.length })
  }
  if (command === "trace") {
    allowOptions(arguments_, ["follow"])
    const id = identifier(arguments_, "task id", TaskId)
    if (arguments_.options.has("follow")) {
      await Effect.runPromise(followTaskTrace(relay, id, printLine))
      return
    }
    return print(await Effect.runPromise(relay.traceTask(id)))
  }
  if (command === "wait") {
    allowOptions(arguments_, ["timeout"])
    const id = identifier(arguments_, "task id", TaskId)
    await collectResult(relay, id, timeout(arguments_))
    return
  }
  if (command === "cancel") {
    allowOptions(arguments_, [])
    const id = identifier(arguments_, "task id", TaskId)
    return print(taskResult(await Effect.runPromise(relay.cancelTask(id))))
  }
  if (command === "thread") {
    allowOptions(arguments_, [])
    const id = identifier(arguments_, "thread id", ThreadId)
    await print(await Effect.runPromise(relay.threadHistory(id)))
  }
}
