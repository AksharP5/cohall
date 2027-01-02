import { compareVersions, parseVersion, shortenWorkerError } from "@cohall/protocol"
import { Schema } from "effect"
import { execa } from "execa"
import { hash } from "node:crypto"
import { constants } from "node:fs"
import { access, readFile, readdir, realpath, rm, stat } from "node:fs/promises"
import {
  basename,
  delimiter,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path"
import { homedir, platform as operatingSystem } from "node:os"
import { configurationPath, writePrivateConfigurationFile } from "./config.ts"
import { isPackageRunnerPath } from "./package-runner.ts"
import { ownsPrivateGroup } from "./private-group.ts"

const packageName = "@akshar5/cohall"
const minimumBunLookupVersion = "1.2.15"
export const PackageManager = Schema.Literals(["npm", "bun", "pnpm"])
export type PackageManager = typeof PackageManager.Type
export type ServiceManager = "launchd" | "scheduled-task" | "systemd-system" | "systemd-user"

export interface CommandResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
  readonly error?: string
}

export interface CommandRunner {
  readonly run: (
    command: string,
    arguments_: ReadonlyArray<string>,
    timeoutMs?: number,
    environment?: Readonly<Record<string, string>>,
    cwd?: string,
  ) => Promise<CommandResult>
}

export interface PackageInstallation {
  readonly manager: PackageManager
  readonly prefix?: string
  readonly globalDir?: string
  readonly entrypoint: string
}

export interface ManagedService {
  readonly id: string
  readonly label: string
  readonly manager: ServiceManager
  readonly device: boolean
  readonly check: CommandInvocation
  readonly activeOutput?: RegExp
  readonly entrypoint?: {
    readonly inspect: CommandInvocation
    readonly parse: (output: string) => string | undefined
  }
  readonly restart: ReadonlyArray<CommandInvocation>
}

export interface CommandInvocation {
  readonly command: string
  readonly arguments: ReadonlyArray<string>
  readonly allowFailure?: boolean
  readonly environment?: Readonly<Record<string, string>>
  readonly cwd?: string
}

const RestartReceipt = Schema.Struct({
  version: Schema.String,
  fromVersion: Schema.String,
  packageManager: PackageManager,
  pendingServices: Schema.Array(Schema.String),
  restartedServices: Schema.Array(Schema.String),
  restartingService: Schema.optionalKey(Schema.String),
})
interface RestartReceipt extends Schema.Schema.Type<typeof RestartReceipt> {}

export interface UpgradeOptions {
  readonly currentVersion: string
  readonly target?: string
  readonly restart: boolean
  readonly dryRun: boolean
  readonly entrypoint?: string
  readonly platform?: NodeJS.Platform
  readonly uid?: number
  readonly statePath?: string
  readonly delegated?: boolean
  readonly verifyEntrypoint?: boolean
  readonly onDownloadRetry?: (version: string, delayMs: number) => void
  readonly runner?: CommandRunner
  readonly resolveExecutable?: (command: string) => Promise<string>
}

export interface UpgradeResult {
  readonly upgraded: boolean
  readonly from_version: string
  readonly installed_version: string
  readonly requested_version: string
  readonly package_manager: PackageManager
  readonly services_restarted: ReadonlyArray<string>
  readonly services_pending_restart: ReadonlyArray<string>
  readonly resumed_after_restart: boolean
  readonly dry_run: boolean
}

const pnpmEnvironment = () =>
  Object.fromEntries<string>([
    ["COREPACK_ENABLE_PROJECT_SPEC", "0"],
    // pnpm 11 uses its own namespace; pnpm 10 reads npm's configuration namespace.
    // pnpm 12 has no --global-bin-dir option.
    ...(["GLOBAL_DIR", "GLOBAL_BIN_DIR", "STORE_DIR"] as const).flatMap((name) => {
      const value = process.env[`COHALL_PNPM_${name}`]
      return value === undefined
        ? []
        : ([
            [`npm_config_${name.toLowerCase()}`, value],
            [`pnpm_config_${name.toLowerCase()}`, value],
          ] as const)
    }),
  ])

// Bun finds its global packages through variables that a shell may have and a service may not.
const bunEnvironment = (path: string): Readonly<Record<string, string>> | undefined => {
  const home = /^(.+)\/install\/global(?:\/node_modules\/|$)/.exec(path)?.[1]
  return home === undefined ? undefined : { BUN_INSTALL: home }
}

const normalizePath = (path: string): string => path.replaceAll("\\", "/")
const pnpmGlobalDirectory = /^(.*\/global\/v?\d+)\//

export const normalizeUpgradeTarget = (target: string | undefined): string => {
  if (target === undefined || target === "latest") {
    return "latest"
  }
  const normalized = target.startsWith("v") ? target.slice(1) : target
  if (parseVersion(normalized) === undefined) {
    throw new Error("--to must be latest or an exact semantic version")
  }
  return normalized
}

export const deviceVersionWarning = (
  cliVersion: string,
  deviceVersion: string | undefined,
): string | undefined =>
  deviceVersion === undefined || deviceVersion === cliVersion
    ? undefined
    : `Running device daemon uses Cohall ${deviceVersion}, while this CLI is ${cliVersion}. Run upgrade through the executable configured by the device service.`

export const packageInstallation = (
  canonicalEntrypoint: string,
  entrypoint = canonicalEntrypoint,
  runtimePlatform: NodeJS.Platform = process.platform,
): PackageInstallation => {
  const path = normalizePath(canonicalEntrypoint)
  const marker = `/node_modules/${packageName}/`
  const packageIndex = path.lastIndexOf(marker)
  if (packageIndex === -1) {
    throw new Error(
      "Upgrades and device services require a global npm, Bun, or pnpm installation of Cohall; package-runner and source-checkout executions cannot be used",
    )
  }
  if ([path, entrypoint].some(isPackageRunnerPath)) {
    throw new Error(
      "This Cohall process is running from a temporary package-runner cache; install it globally before using cohall upgrade or cohall service install",
    )
  }
  if (path.includes("/.bun/install/global/node_modules/")) {
    return { manager: "bun", entrypoint }
  }
  if (
    pnpmGlobalDirectory.test(path) ||
    /\/v\d+\/links\//.test(path) ||
    path.includes("/node_modules/.pnpm/") ||
    pnpmGlobalDirectory.test(normalizePath(entrypoint))
  ) {
    return { manager: "pnpm", entrypoint }
  }

  const nodeModulesParent = path.slice(0, packageIndex)
  const prefix =
    runtimePlatform !== "win32" && nodeModulesParent.endsWith("/lib")
      ? nodeModulesParent.slice(0, -"/lib".length) || "/"
      : runtimePlatform === "win32" && nodeModulesParent.endsWith(":")
        ? `${nodeModulesParent}/`
        : nodeModulesParent
  return { manager: "npm", prefix, entrypoint }
}

export const resolvePackageInstallation = async (
  entrypoint: string,
  options: {
    readonly runner?: CommandRunner
    readonly resolveExecutable?: (command: string) => Promise<string>
    readonly platform?: NodeJS.Platform
  } = {},
): Promise<
  PackageInstallation & {
    readonly canonicalEntrypoint: string
    readonly bunExecutable?: string
    readonly pnpmExecutable: string | undefined
    readonly globalRoot: string | undefined
  }
> => {
  const canonicalEntrypoint = await realpath(entrypoint)
  const runtimePlatform = options.platform ?? process.platform
  const installation = packageInstallation(
    canonicalEntrypoint,
    resolve(entrypoint),
    runtimePlatform,
  )
  if (installation.manager !== "pnpm") {
    const prefix = installation.prefix
    if (installation.manager === "npm" && prefix !== undefined) {
      const packageEntry = join(
        prefix,
        ...(runtimePlatform === "win32" ? [] : ["lib"]),
        "node_modules",
        packageName,
        "bin",
        "cohall.js",
      )
      const command = join(prefix, ...(runtimePlatform === "win32" ? [] : ["bin"]), "cohall")
      const globalCommand =
        runtimePlatform === "win32"
          ? await readFile(`${command}.cmd`, "utf8")
              .then((shim) =>
                /"%dp0%\\node_modules\\@akshar5\\cohall\\bin\\cohall\.js"\s+%\*/i.test(shim),
              )
              .catch(() => false)
          : (await realpath(command).catch(() => undefined)) === canonicalEntrypoint
      if (
        globalCommand &&
        (await realpath(packageEntry).catch(() => undefined)) === canonicalEntrypoint
      )
        return {
          ...installation,
          // fnm gives each shell its own link to Node.js, which is gone after a reboot.
          entrypoint: /\/fnm_multishells\//.test(installation.entrypoint)
            ? command
            : installation.entrypoint,
          canonicalEntrypoint,
          pnpmExecutable: undefined,
          globalRoot: undefined,
        }
    }
    const bun = await (options.resolveExecutable ?? trustedExecutable)("bun").catch(() => undefined)
    if (bun !== undefined) {
      const result = await (options.runner ?? defaultRunner).run(
        bun,
        ["pm", "ls", "--global"],
        10_000,
        bunEnvironment(normalizePath(canonicalEntrypoint)),
      )
      const root = result.stdout
        .split(/\r?\n/, 1)[0]
        ?.match(/^(.*?) node_modules \(\d+(?: installed)?\)$/)?.[1]
      if (
        result.exitCode === 0 &&
        root !== undefined &&
        isAbsolute(root) &&
        (await realpath(join(root, "node_modules", packageName, "bin", "cohall.js")).catch(
          () => undefined,
        )) === canonicalEntrypoint
      )
        return {
          manager: "bun" as const,
          entrypoint: resolve(entrypoint),
          canonicalEntrypoint,
          globalDir: root,
          bunExecutable: bun,
          pnpmExecutable: undefined,
          globalRoot: undefined,
        }
    }
    throw new Error(
      "This operation requires a verified global npm, Bun, or pnpm installation. Project-local packages cannot upgrade or install a service; run the global cohall command with its package manager's configuration.",
    )
  }

  const lexicalPath = normalizePath(installation.entrypoint)
  const globalRoot =
    lexicalPath.match(pnpmGlobalDirectory)?.[1] ?? lexicalPath.match(/^(.*\/v?\d+)\//)?.[1]
  const globalEntrypointError = () =>
    new Error(
      "This operation requires a global pnpm entrypoint; project-local and shared-store executions cannot select a global installation. Run the global cohall command.",
    )
  if (globalRoot === undefined) throw globalEntrypointError()
  const selectedManager = process.env.COHALL_PNPM_EXECUTABLE ?? "pnpm"
  const pnpmExecutable =
    options.resolveExecutable === undefined
      ? await trustedExecutable(selectedManager, { preserveSymlink: true })
      : await options.resolveExecutable(selectedManager)
  const result = await checked(
    options.runner ?? defaultRunner,
    {
      command: pnpmExecutable,
      arguments: ["root", "--global"],
      environment: pnpmEnvironment(),
    },
    10_000,
  )
  const reported = normalizePath(result.stdout.trim().split(/\r?\n/).at(-1)?.trim() ?? "")
  const root = reported.endsWith("/node_modules") ? dirname(reported) : reported
  const selected = resolve(globalRoot)
  const configured = isAbsolute(root) ? resolve(root) : undefined
  if (
    configured === undefined ||
    (process.platform === "win32"
      ? selected.toLowerCase() !== configured.toLowerCase()
      : selected !== configured)
  )
    throw globalEntrypointError()
  const packageEntry = (root: string) => join(root, "node_modules", packageName, "bin", "cohall.js")
  const entries = await readdir(globalRoot, { withFileTypes: true })
  const candidates = [
    packageEntry(globalRoot),
    ...entries
      .filter((entry) => entry.isSymbolicLink())
      .map((entry) => packageEntry(join(globalRoot, entry.name))),
  ]
  for (const candidate of candidates) {
    if ((await realpath(candidate).catch(() => undefined)) === canonicalEntrypoint)
      return {
        ...installation,
        entrypoint: candidate,
        canonicalEntrypoint,
        globalDir: dirname(globalRoot),
        globalRoot,
        pnpmExecutable,
      }
  }
  throw new Error(
    "Could not find a stable pnpm global executable for this installation. Run the global cohall command, then use cohall service install before upgrading.",
  )
}

export const pnpmServiceDirectories = async (
  executable: string,
  globalRoot: string,
  runner: CommandRunner = defaultRunner,
) => {
  const query = async (arguments_: ReadonlyArray<string>): Promise<string> => {
    const result = await checked(
      runner,
      { command: executable, arguments: arguments_, environment: pnpmEnvironment() },
      10_000,
    )
    const directory = result.stdout.trim().split(/\r?\n/).at(-1)?.trim() ?? ""
    if (!isAbsolute(directory))
      throw new Error(`pnpm ${arguments_.join(" ")} did not report an absolute directory`)
    return directory
  }
  const [bin, store] = await Promise.all([
    query(["bin", "--global"]),
    query(["--dir", globalRoot, "--ignore-workspace", "store", "path"]),
  ])
  return { bin, store }
}

export const packageInstallCommand = (
  installation: PackageInstallation,
  target: string,
): CommandInvocation => {
  const specification = `${packageName}@${target}`
  switch (installation.manager) {
    case "bun":
      return {
        command: "bun",
        arguments: ["add", "--global", specification],
        ...(installation.globalDir === undefined
          ? {}
          : {
              environment: {
                ...bunEnvironment(normalizePath(installation.globalDir)),
                BUN_INSTALL_GLOBAL_DIR: installation.globalDir,
              },
            }),
      }
    case "pnpm":
      return {
        command: "pnpm",
        arguments: [
          "add",
          "--global",
          ...(installation.globalDir === undefined ? [] : ["--global-dir", installation.globalDir]),
          specification,
        ],
        environment: pnpmEnvironment(),
      }
    case "npm":
      return {
        command: "npm",
        arguments: [
          "install",
          "--global",
          ...(installation.prefix === undefined ? [] : ["--prefix", installation.prefix]),
          specification,
        ],
      }
  }
}

// npm and pnpm 10 remove the installed package before downloading its replacement, so a stalled
// download that gets killed would leave no Cohall to restart or to upgrade again.
const packageDownloadCommand = (
  installation: PackageInstallation & { readonly globalRoot?: string | undefined },
  target: string,
): CommandInvocation | undefined => {
  const specification = `${packageName}@${target}`
  switch (installation.manager) {
    case "bun":
      return undefined
    case "pnpm":
      return {
        command: "pnpm",
        arguments: ["--ignore-workspace", "store", "add", specification],
        environment: pnpmEnvironment(),
        ...(installation.globalRoot === undefined ? {} : { cwd: installation.globalRoot }),
      }
    case "npm":
      return {
        command: "npm",
        arguments: [
          "cache",
          "add",
          "--prefer-online",
          "--global",
          ...(installation.prefix === undefined ? [] : ["--prefix", installation.prefix]),
          specification,
        ],
      }
  }
}

// Keep the complete diagnostic for retry decisions, even when the message shown to users is shorter.
class CommandFailed extends Error {
  readonly diagnostic: string

  constructor(invocation: CommandInvocation, exitCode: number, diagnostic: string) {
    super(
      shortenWorkerError(
        `${invocation.command} ${invocation.arguments.join(" ")} failed with status ${exitCode}: ${diagnostic}`,
      ),
    )
    this.diagnostic = diagnostic
  }
}

const commandDiagnostic = (cause: unknown) => {
  if (cause instanceof CommandFailed) return cause.diagnostic
  return cause instanceof Error ? cause.message : ""
}

// Registries can advertise a version before its tarball is available.
const missingTarball = (diagnostic: string, target: string) =>
  diagnostic
    .split("\n")
    .some(
      (line) => line.includes(`/cohall-${target}.tgz`) && /(?:^|[\s_])404(?=[\s:]|$)/.test(line),
    )

const prefetchPackage = async (
  runner: CommandRunner,
  download: CommandInvocation,
  target: string,
  onRetry: UpgradeOptions["onDownloadRetry"],
) => {
  const delays = [5_000, 15_000, 30_000, 45_000, 45_000, 45_000, 45_000, 60_000, 60_000]
  for (let attempt = 0; ; attempt++) {
    try {
      await checked(runner, download)
      return
    } catch (cause) {
      const delay = delays[attempt]
      if (delay === undefined || !missingTarball(commandDiagnostic(cause), target)) throw cause
      onRetry?.(target, delay)
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }
}

const executableNames = (command: string): ReadonlyArray<string> => {
  if (operatingSystem() !== "win32" || extname(command).length > 0) {
    return [command]
  }
  return (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD")
    .split(";")
    .filter(Boolean)
    .map((extension) => `${command}${extension.toLowerCase()}`)
}

const containsPath = (root: string, path: string): boolean => {
  const child = relative(root, path)
  return child !== ".." && !child.startsWith(`..${sep}`) && !isAbsolute(child)
}

const linuxSystemExecutableRoots = [
  "/bin",
  "/sbin",
  "/usr/bin",
  "/usr/sbin",
  "/usr/lib/node_modules",
  "/usr/share/nodejs",
  "/nix/store",
]
const macosHomebrewRoots = ["/opt/homebrew", "/usr/local"]
const macosAdminGroup = 80

export const isTrustedSystemPath = (platform: NodeJS.Platform, path: string): boolean =>
  platform === "linux" &&
  (path === "/home" ||
    linuxSystemExecutableRoots.some((root) => containsPath(root, path) || containsPath(path, root)))

// The worker service runs in a user namespace that reports root, and every other user, as this owner.
const hiddenOwnerUid = 65_534

export const isTrustedHiddenOwnerPath = (options: {
  readonly platform: NodeJS.Platform
  readonly path: string
  readonly ownerUid: number
  readonly home: string
}): boolean =>
  options.platform === "linux" &&
  options.ownerUid === hiddenOwnerUid &&
  (["/usr/local", "/opt"].some((root) => containsPath(root, options.path)) ||
    containsPath(options.path, options.home))

export const isTrustedGroupWritablePath = (options: {
  readonly platform: NodeJS.Platform
  readonly canonical: string
  readonly path: string
  readonly uid: number | undefined
  readonly ownerUid: number
  readonly ownerGid: number
}): boolean => {
  return (
    options.platform === "darwin" &&
    options.uid !== undefined &&
    options.ownerUid === options.uid &&
    options.ownerGid === macosAdminGroup &&
    macosHomebrewRoots.some(
      (root) => containsPath(root, options.canonical) && containsPath(root, options.path),
    )
  )
}

const validateExecutable = async (candidate: string, keepSymlink = false): Promise<string> => {
  const canonical = await realpath(candidate)
  // Launchers such as snap choose the command from the name they are run by.
  const preserveSymlink = keepSymlink || !basename(canonical).startsWith(basename(candidate))
  if (operatingSystem() === "win32") {
    return preserveSymlink ? resolve(candidate) : canonical
  }
  const uid = process.getuid?.()
  const home = await realpath(homedir()).catch(() => homedir())
  for (const executablePath of preserveSymlink ? [canonical, resolve(candidate)] : [canonical]) {
    for (let path = executablePath; ; path = dirname(path)) {
      const metadata = await stat(path)
      // Homebrew's shared prefix is admin-group writable. Local administrators are already inside
      // the OS trust boundary; arbitrary shared Unix groups remain rejected.
      const trustedGroupWritablePath = isTrustedGroupWritablePath({
        platform: operatingSystem(),
        canonical,
        path,
        uid,
        ownerUid: metadata.uid,
        ownerGid: metadata.gid,
      })
      if (
        (metadata.mode & 0o002) !== 0 ||
        ((metadata.mode & 0o020) !== 0 &&
          !trustedGroupWritablePath &&
          !(metadata.uid === uid && (await ownsPrivateGroup(metadata.uid, metadata.gid))))
      ) {
        throw new Error(`Refusing executable beneath group- or world-writable path ${path}`)
      }
      // User namespaces can hide host-root ownership. Only fixed OS paths and the directories above
      // this user's home are trusted this way; other executables must still belong to this user.
      if (
        uid !== undefined &&
        metadata.uid !== 0 &&
        metadata.uid !== uid &&
        !isTrustedSystemPath(operatingSystem(), path) &&
        !isTrustedHiddenOwnerPath({
          platform: operatingSystem(),
          path,
          ownerUid: metadata.uid,
          home,
        })
      ) {
        throw new Error(`Refusing executable owned by another user at ${path}`)
      }
      const parent = dirname(path)
      if (parent === path) {
        break
      }
    }
  }
  return preserveSymlink ? resolve(candidate) : canonical
}

export const trustedExecutable = async (
  command: string,
  options: { readonly preserveSymlink?: boolean } = {},
): Promise<string> => {
  const candidates = isAbsolute(command)
    ? [command]
    : (process.env.PATH ?? "")
        .split(delimiter)
        .filter(Boolean)
        .flatMap((directory) => executableNames(command).map((name) => join(directory, name)))
  let failure: unknown
  for (const path of candidates) {
    const available = await access(
      path,
      operatingSystem() === "win32" ? constants.F_OK : constants.X_OK,
    )
      .then(() => true)
      .catch(() => false)
    if (!available) continue
    try {
      if (!(await stat(path)).isFile()) continue
      return await validateExecutable(path, options.preserveSymlink)
    } catch (cause) {
      failure ??= cause
    }
  }
  throw failure ?? new Error(`Could not find ${command} on PATH`)
}

const trustedServices = async (
  services: ReadonlyArray<ManagedService>,
  resolveExecutable: (command: string) => Promise<string>,
): Promise<ReadonlyArray<ManagedService>> => {
  const resolved = new Map<string, Promise<string>>()
  const invocation = async (value: CommandInvocation): Promise<CommandInvocation> => {
    let command = resolved.get(value.command)
    if (command === undefined) {
      command = resolveExecutable(value.command)
      resolved.set(value.command, command)
    }
    return { ...value, command: await command }
  }
  const secured: Array<ManagedService> = []
  for (const service of services) {
    let check: CommandInvocation
    try {
      check = await invocation(service.check)
    } catch (cause) {
      if (cause instanceof Error && cause.message.startsWith("Could not find ")) {
        continue
      }
      throw cause
    }
    secured.push({
      ...service,
      check,
      ...(service.entrypoint === undefined
        ? {}
        : {
            entrypoint: {
              ...service.entrypoint,
              inspect: await invocation(service.entrypoint.inspect),
            },
          }),
      restart: await Promise.all(service.restart.map(invocation)),
    })
  }
  return secured
}

const ScheduledTaskAction = Schema.Struct({
  Execute: Schema.NonEmptyString,
  Arguments: Schema.NonEmptyString,
})
// PowerShell also ends single-quoted strings at typographic apostrophes.
const powershellLiteral = "(?:[^'\\u2018-\\u201B\\r\\n]|(?:['\\u2018-\\u201B]{2}))+"
const unquotePowershell = (value: string): string => value.replace(/(['\u2018-\u201B])\1/g, "$1")
const scheduledTaskBootstrap = new RegExp(
  [
    "^\\$ErrorActionPreference = 'Stop'",
    `\\$env:COHALL_CONFIG = '${powershellLiteral}'`,
    `(?:\\$env:PNPM_HOME = '${powershellLiteral}'\\r?\\n\\$env:PATH = '${powershellLiteral}' \\+ ';' \\+ \\$env:PATH\\r?\\n)?(?:\\$env:COHALL_PNPM_EXECUTABLE = '${powershellLiteral}'\\r?\\n)?(?:\\$env:COHALL_PNPM_STORE_DIR = '${powershellLiteral}'\\r?\\n)?(?:\\$env:COHALL_PNPM_GLOBAL_DIR = '${powershellLiteral}'\\r?\\n)?(?:\\$env:COHALL_PNPM_GLOBAL_BIN_DIR = '${powershellLiteral}'\\r?\\n\\$env:PATH = '${powershellLiteral}' \\+ ';' \\+ \\$env:PATH\\r?\\n)?\\$env:PATH = '${powershellLiteral}' \\+ ';' \\+ \\$env:PATH`,
    // Tasks installed by 0.17.1 and earlier run the worker once.
    `(?:while \\(\\$true\\) \\{\\r?\\n  )?& '(${powershellLiteral})' '(${powershellLiteral})' device`,
    "(?:exit \\$LASTEXITCODE|  if \\(\\$LASTEXITCODE -eq 0\\) \\{ exit 0 \\}\\r?\\n  Start-Sleep -Seconds 3\\r?\\n\\})(?:\\r?\\n)?$",
  ].join("\\r?\\n"),
)

const scheduledTaskEntrypoint = (output: string): string | undefined => {
  let value: unknown
  try {
    value = JSON.parse(output) as unknown
  } catch {
    return undefined
  }
  const decoded = Schema.decodeUnknownOption(ScheduledTaskAction)(value)
  if (decoded._tag === "None") return undefined
  const action = decoded.value
  // Tasks installed by 0.17.30 and earlier start PowerShell without conhost.
  const headless = /(?:^|[/\\])conhost\.exe$/i.test(action.Execute)
    ? /^--headless\s+"([^"]+)"\s+(.+)$/s.exec(action.Arguments)
    : undefined
  const [, executable, arguments_] = headless ?? ["", action.Execute, action.Arguments]
  if (!/(?:^|[/\\])(?:powershell|pwsh)\.exe$/i.test(executable ?? "")) return undefined
  const encoded =
    /^-NoLogo\s+-NoProfile\s+-NonInteractive\s+(?:-WindowStyle\s+Hidden\s+)?-EncodedCommand\s+([A-Za-z0-9+/]+={0,2})\s*$/i.exec(
      arguments_ ?? "",
    )?.[1]
  if (encoded === undefined) return undefined
  const bytes = Buffer.from(encoded, "base64")
  if (bytes.length % 2 !== 0 || bytes.toString("base64") !== encoded) return undefined
  // Recognize the complete installer bootstrap without executing the saved script.
  const bootstrap = scheduledTaskBootstrap.exec(bytes.toString("utf16le"))
  const [, node, entrypoint] = bootstrap ?? []
  if (
    node === undefined ||
    entrypoint === undefined ||
    !/(?:^|[/\\])node\.exe$/i.test(unquotePowershell(node))
  )
    return undefined
  return unquotePowershell(entrypoint)
}

const systemdLocaleEnvironment = { LC_ALL: "C", LANG: "C", LANGUAGE: "" } as const

const systemdEntrypoint = (output: string, command: "device" | "relay") => {
  const executable = output.match(/\bpath=(.*?)\s*;/)?.[1]?.trim()
  if (!executable || !/^node(?:js)?$/.test(basename(executable))) return executable

  // systemctl flattens argv. Only match a direct Node launch with unambiguous arguments.
  const args = output
    .match(/\bargv\[\]=([^;]+);/)?.[1]
    ?.trim()
    .split(/\s+/)
  if (args?.length !== 3 || args[0] !== executable || args[2] !== command) return executable
  return args[1]?.startsWith("/") ? args[1] : executable
}

// Task Scheduler owns the PowerShell wrapper, but stopping it can leave its Node child running.
// Start the replacement first because the worker being stopped may be running this command.
export const restartScheduledTask: CommandInvocation = {
  command: "powershell.exe",
  arguments: [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    String.raw`$ErrorActionPreference = 'Stop'
$task = @{ TaskName = 'Cohall Device'; TaskPath = '\' }
$scheduler = New-Object -ComObject Schedule.Service
$scheduler.Connect()
$instances = $scheduler.GetFolder($task.TaskPath).GetTask($task.TaskName).GetInstances(0)
$running = Get-CimInstance Win32_Process
$wrappers = @()
$workers = @()
foreach ($instance in $instances) {
  if (!$instance) { continue }
  $wrapper = $running | Where-Object { $_.ProcessId -eq $instance.EnginePID } | Select-Object -First 1
  if (!$wrapper -or !$wrapper.CreationDate) { continue }
  if ($wrapper.Name -eq 'conhost.exe') {
    $wrapper = $running | Where-Object {
      $_.ParentProcessId -eq $wrapper.ProcessId -and
      $_.CreationDate -ge $wrapper.CreationDate -and
      $_.Name -in 'powershell.exe', 'pwsh.exe'
    } | Select-Object -First 1
  }
  if (!$wrapper -or $wrapper.Name -notin 'powershell.exe', 'pwsh.exe' -or !$wrapper.CreationDate) { continue }
  if ($wrapper.ProcessId -ne $PID) { $wrappers += $wrapper }
  $workers += @($running | Where-Object {
    $_.Name -eq 'node.exe' -and
    $_.ParentProcessId -eq $wrapper.ProcessId -and
    $_.CreationDate -ge $wrapper.CreationDate -and
    $_.CommandLine -match '[\\/]cohall\.js\x22?\s+device\s*$'
  })
}
$callers = @($PID)
while ($parent = ($running | Where-Object { $_.ProcessId -eq $callers[-1] } | Select-Object -First 1).ParentProcessId) {
  if ($parent -in $callers) { break }
  $callers += $parent
}
# The replacement runs the old worker's tasks again, so its agents must not keep working.
# Find them now, because stopping the task can break the chain from a worker to its agents.
# An agent may be running this command, so leave its processes alone.
$agents = @()
$parents = @($workers)
while ($parents) {
  $parents = @(foreach ($parent in $parents) {
    $running | Where-Object { $_.ParentProcessId -eq $parent.ProcessId -and $_.CreationDate -ge $parent.CreationDate -and $_.ProcessId -notin $callers }
  })
  $agents += $parents
}
Stop-ScheduledTask @task -ErrorAction SilentlyContinue
while ((Get-ScheduledTask @task).State -eq 'Running') { Start-Sleep -Milliseconds 100 }
Start-ScheduledTask @task
# Stop wrappers before their workers so the respawn loop cannot launch a duplicate worker,
# and stop caller ancestors last so other wrappers, workers and agents are stopped first.
$targets = @($wrappers) + @($workers) + @($agents)
foreach ($old in @($targets | Where-Object { $_.ProcessId -notin $callers }) + @($targets | Where-Object { $_.ProcessId -in $callers })) {
  $process = Get-Process -Id $old.ProcessId -ErrorAction SilentlyContinue
  # Hold a handle while verifying Windows hasn't reused the PID during the restart.
  if (!$process -or !$process.Handle) { continue }
  $current = Get-CimInstance Win32_Process -Filter "ProcessId = $($old.ProcessId)"
  if ($current.CreationDate -ne $old.CreationDate) { continue }
  try {
    Stop-Process -InputObject $process -Force
  } catch {
    # A process can exit while Stop-Process is opening it. Check the original handle, not the PID.
    if (!$process.WaitForExit(1000)) { throw }
  }
}
# A final Get-Process miss sets PowerShell's exit status even with SilentlyContinue.
exit 0`,
  ],
}

export const serviceCandidates = (
  runtimePlatform: NodeJS.Platform,
  uid: number | undefined,
): ReadonlyArray<ManagedService> => {
  if (runtimePlatform === "linux") {
    const systemd = (
      manager: "systemd-user" | "systemd-system",
      unit: string,
      device: boolean,
    ): ManagedService => {
      const user = manager === "systemd-user" ? ["--user"] : []
      return {
        id: `${manager}:${unit}`,
        label: unit,
        manager,
        device,
        check: {
          command: "systemctl",
          arguments: [...user, "is-active", "--quiet", unit],
          environment: systemdLocaleEnvironment,
        },
        entrypoint: {
          inspect: {
            command: "systemctl",
            arguments: [...user, "show", "--property=ExecStart", "--value", unit],
          },
          parse: (output) => systemdEntrypoint(output, device ? "device" : "relay"),
        },
        restart: [{ command: "systemctl", arguments: [...user, "restart", unit] }],
      }
    }
    return [
      systemd("systemd-user", "cohall-relay.service", false),
      systemd("systemd-system", "cohall-relay.service", false),
      systemd("systemd-user", "cohall-device.service", true),
    ]
  }

  if (runtimePlatform === "darwin") {
    const domain = `gui/${uid ?? 0}`
    const launchd = (label: string, device: boolean): ManagedService => ({
      id: `launchd:${label}`,
      label,
      manager: "launchd",
      device,
      check: { command: "launchctl", arguments: ["print", `${domain}/${label}`] },
      activeOutput: /\bstate\s*=\s*running\b/,
      entrypoint: {
        inspect: { command: "launchctl", arguments: ["print", `${domain}/${label}`] },
        parse: (output) => output.match(/^\s*program\s*=\s*(.+)$/m)?.[1]?.trim(),
      },
      restart: [{ command: "launchctl", arguments: ["kickstart", "-k", `${domain}/${label}`] }],
    })
    return [launchd("com.cohall.relay", false), launchd("com.cohall.device", true)]
  }

  if (runtimePlatform === "win32") {
    return [
      {
        id: "scheduled-task:Cohall Device",
        label: "Cohall Device",
        manager: "scheduled-task",
        device: true,
        check: {
          command: "powershell.exe",
          arguments: [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "try { $task = Get-ScheduledTask -TaskName 'Cohall Device' -TaskPath '\\' -ErrorAction Stop } catch { if ($_.CategoryInfo.Category -eq 'ObjectNotFound') { exit 3 }; throw }; if ($null -eq $task -or $task.State -ne 'Running') { exit 3 }; exit 0",
          ],
        },
        entrypoint: {
          inspect: {
            command: "powershell.exe",
            arguments: [
              "-NoProfile",
              "-NonInteractive",
              "-Command",
              "@((Get-ScheduledTask -TaskName 'Cohall Device' -TaskPath '\\' -ErrorAction Stop).Actions) | Select-Object Execute, Arguments | ConvertTo-Json -Compress",
            ],
          },
          parse: scheduledTaskEntrypoint,
        },
        restart: [restartScheduledTask],
      },
    ]
  }

  return []
}

const defaultRunner: CommandRunner = {
  run: async (command, arguments_, timeoutMs = 300_000, environment, cwd) => {
    const result = await execa(command, arguments_, {
      ...(cwd === undefined ? {} : { cwd }),
      encoding: "utf8",
      maxBuffer: 1024 * 1024,
      timeout: timeoutMs,
      windowsHide: true,
      stdin: "ignore",
      ...(environment === undefined ? {} : { env: environment }),
      reject: false,
      stripFinalNewline: false,
    })
    return {
      // Non-numeric codes (timeouts, signals, spawn errors) use -1 so probes cannot confuse them with clean exits.
      exitCode: result.failed ? (result.exitCode ?? -1) : 0,
      stdout: result.stdout,
      stderr: result.stderr,
      ...(result.shortMessage === undefined ? {} : { error: result.shortMessage }),
    }
  },
}

const checked = async (
  runner: CommandRunner,
  invocation: CommandInvocation,
  timeoutMs?: number,
): Promise<CommandResult> => {
  const result = await runner.run(
    invocation.command,
    invocation.arguments,
    timeoutMs,
    invocation.environment,
    invocation.cwd,
  )
  if (result.exitCode === 0 || invocation.allowFailure === true) {
    return result
  }
  throw new CommandFailed(
    invocation,
    result.exitCode,
    result.stderr.trim() || result.stdout.trim() || result.error || "unknown error",
  )
}

const MISSING_USER_BUS =
  /failed to connect to (?:user scope )?bus(?: via local transport)?:\s*(?:\$DBUS_SESSION_BUS_ADDRESS and \$XDG_RUNTIME_DIR not defined|no medium found|no such file or directory|no such device or address|connection refused|host is down)\b/i

const NO_SYSTEMD_INIT = /system has not been booted with systemd/i

const isInactiveSystemdOutput = (result: CommandResult): boolean => {
  if ((result.exitCode !== 3 && result.exitCode !== 4) || result.stderr.trim() !== "") {
    return false
  }
  const state = result.stdout.trim()
  return state === "" || state === "inactive" || state === "unknown"
}

const isUserSystemdManagerInactive = async (
  runner: CommandRunner,
  service: ManagedService,
  uid: number | undefined,
): Promise<boolean> => {
  if (uid === undefined) return false
  const manager = await runner.run(
    service.check.command,
    ["is-active", `user@${uid}.service`],
    10_000,
    service.check.environment ?? systemdLocaleEnvironment,
  )
  return (
    isInactiveSystemdOutput(manager) ||
    (manager.exitCode === 1 && NO_SYSTEMD_INIT.test(manager.stderr.trim()))
  )
}

const isConfirmedInactive = async (
  service: ManagedService,
  result: CommandResult,
  options: {
    readonly runner?: CommandRunner
    readonly uid?: number
    readonly mustInspect?: boolean
  },
): Promise<boolean> => {
  const stderr = result.stderr.trim()
  if (service.manager === "systemd-user" || service.manager === "systemd-system") {
    if ((result.exitCode === 3 || result.exitCode === 4) && stderr === "") return true
    if (result.exitCode === 1 && options.mustInspect !== true) {
      if (NO_SYSTEMD_INIT.test(stderr)) return true
      // On root or headless hosts, a missing user bus is safe to skip only when user@<uid>.service is itself inactive.
      if (
        service.manager === "systemd-user" &&
        MISSING_USER_BUS.test(stderr) &&
        options.runner !== undefined
      ) {
        return isUserSystemdManagerInactive(options.runner, service, options.uid)
      }
    }
    return false
  }
  if (service.manager === "launchd") {
    return (
      (result.exitCode === 113 || result.exitCode === 3) &&
      (stderr === "" ||
        /could not find service|service cannot be found|no such process/i.test(stderr))
    )
  }
  return result.exitCode === 3 && stderr === ""
}

export const isServiceActive = async (
  service: ManagedService,
  result: CommandResult,
  options: {
    readonly runner?: CommandRunner
    readonly uid?: number
    readonly mustInspect?: boolean
  } = {},
): Promise<boolean> => {
  if (result.exitCode === 0) {
    return (
      service.activeOutput === undefined ||
      service.activeOutput.test(`${result.stdout}\n${result.stderr}`)
    )
  }
  if (await isConfirmedInactive(service, result, options)) {
    return false
  }
  throw new Error(
    `Could not inspect ${service.label}: ${result.stderr.trim() || result.stdout.trim() || result.error || `status ${result.exitCode}`}`,
  )
}

const activeServices = async (
  runner: CommandRunner,
  candidates: ReadonlyArray<ManagedService>,
  options: { readonly uid?: number; readonly mustInspectIds?: ReadonlySet<string> } = {},
): Promise<ReadonlyArray<ManagedService>> => {
  const active: Array<ManagedService> = []
  for (const service of candidates) {
    const result = await runner.run(
      service.check.command,
      service.check.arguments,
      10_000,
      service.check.environment,
    )
    if (
      await isServiceActive(service, result, {
        runner,
        ...(options.uid === undefined ? {} : { uid: options.uid }),
        mustInspect: options.mustInspectIds?.has(service.id) === true,
      })
    ) {
      active.push(service)
    }
  }
  return active
}

// A relay installed for its own account is upgraded separately, so it must not block the worker beside it.
const servicesOfInstallation = async (
  runner: CommandRunner,
  services: ReadonlyArray<ManagedService>,
  installation: Awaited<ReturnType<typeof resolvePackageInstallation>>,
  options: { readonly requireMatch?: boolean } = {},
): Promise<ReadonlyArray<ManagedService>> => {
  const matching: Array<ManagedService> = []
  let mismatch: Error | undefined
  for (const service of services) {
    if (service.entrypoint === undefined) {
      matching.push(service)
      continue
    }
    const inspect = service.entrypoint.inspect
    const result = await checked(
      runner,
      options.requireMatch === false ? { ...inspect, allowFailure: true } : inspect,
      10_000,
    )
    if (result.exitCode !== 0) continue
    const serviceEntrypoint = service.entrypoint.parse(`${result.stdout}\n${result.stderr}`)
    if (serviceEntrypoint === undefined) {
      if (options.requireMatch === false) continue
      throw new Error(
        `Could not determine the executable used by active ${service.label}${service.manager === "scheduled-task" ? ". Reinstall the task with cohall service install." : ""}`,
      )
    }
    const canonicalServiceEntrypoint = await realpath(serviceEntrypoint).catch((cause: unknown) => {
      mismatch ??= new Error(
        `Could not resolve the executable used by active ${service.label}: ${cause instanceof Error ? cause.message : String(cause)}`,
      )
      return undefined
    })
    if (canonicalServiceEntrypoint === undefined) continue
    if (canonicalServiceEntrypoint === installation.canonicalEntrypoint) {
      const servicePath = resolve(serviceEntrypoint)
      const sameEntrypoint =
        service.manager === "scheduled-task"
          ? servicePath.toLowerCase() === installation.entrypoint.toLowerCase()
          : servicePath === installation.entrypoint
      if (installation.manager === "pnpm" && !sameEntrypoint)
        throw new Error(
          `Active ${service.label} is pinned to a pnpm package directory that changes during upgrades. ${
            service.device
              ? "Run cohall service install through the global cohall command before upgrading."
              : `Update the relay service executable to ${installation.entrypoint} before upgrading.`
          }`,
        )
      matching.push(service)
      continue
    }
    mismatch ??= new Error(
      `Active ${service.label} uses ${serviceEntrypoint}, but this Cohall CLI uses ${installation.entrypoint}. Run the service executable's upgrade command so its installation is updated before restart.`,
    )
  }
  if (mismatch !== undefined && matching.length === 0 && options.requireMatch !== false)
    throw mismatch
  return matching
}

const readReceipt = async (path: string): Promise<RestartReceipt | undefined> =>
  readFile(path, "utf8")
    .then((content) => Schema.decodeUnknownOption(RestartReceipt)(JSON.parse(content)))
    .then((decoded) => (decoded._tag === "Some" ? decoded.value : undefined))
    .catch(() => undefined)

const installedVersion = async (entrypoint: string): Promise<string> => {
  const canonicalEntrypoint = await realpath(entrypoint)
  const metadata: unknown = JSON.parse(
    await readFile(join(dirname(dirname(canonicalEntrypoint)), "package.json"), "utf8"),
  )
  if (
    typeof metadata !== "object" ||
    metadata === null ||
    !("name" in metadata) ||
    metadata.name !== packageName ||
    !("version" in metadata) ||
    typeof metadata.version !== "string"
  ) {
    throw new Error(`Could not verify the installed ${packageName} version`)
  }
  return metadata.version
}

// The package target can change on every pnpm upgrade and npm can be invoked through a symlink.
export const restartReceiptPath = async (
  path: string,
  installation: Awaited<ReturnType<typeof resolvePackageInstallation>>,
): Promise<string> => {
  const root = await realpath(
    installation.globalRoot ??
      installation.globalDir ??
      installation.prefix ??
      installation.canonicalEntrypoint,
  )
  const key = hash("sha256", process.platform === "win32" ? root.toLowerCase() : root)
  return `${path.replace(/\.json$/, "")}-${installation.manager}-${key}.json`
}

// Older workers wrote one receipt for every installation. Claim only pending services
// we can still identify and leave the rest for their own upgrade.
const legacyRecovery = async (
  path: string,
  installation: Awaited<ReturnType<typeof resolvePackageInstallation>>,
  runner: CommandRunner,
  candidates: ReadonlyArray<ManagedService>,
) => {
  const receipt = await readReceipt(path)
  if (receipt === undefined || receipt.packageManager !== installation.manager) return
  const recorded = candidates.filter(
    ({ id }) => receipt.pendingServices.includes(id) || receipt.restartedServices.includes(id),
  )
  // A failed restart can leave the unit stopped but its executable still identifiable.
  const matching = await servicesOfInstallation(runner, recorded, installation, {
    requireMatch: false,
  })
  const ids = new Set(matching.map((service) => service.id))
  const { restartingService, ...rest } = receipt
  const subset = (matches: boolean): RestartReceipt => ({
    ...rest,
    pendingServices: receipt.pendingServices.filter((id) => ids.has(id) === matches),
    restartedServices: receipt.restartedServices.filter((id) => ids.has(id) === matches),
    ...(restartingService !== undefined && ids.has(restartingService) === matches
      ? { restartingService }
      : {}),
  })
  const previous = subset(true)
  if (previous.pendingServices.length === 0) return
  const remaining = subset(false)
  return {
    previous,
    consume: () =>
      remaining.pendingServices.length === 0
        ? rm(path, { force: true })
        : writePrivateConfigurationFile(path, remaining),
  }
}

const restartServices = async (
  runner: CommandRunner,
  services: ReadonlyArray<ManagedService>,
  statePath: string,
  state: RestartReceipt,
  preserveDeviceReceipt: boolean,
): Promise<RestartReceipt> => {
  let current = state
  for (const service of services) {
    const restarting = { ...current, restartingService: service.id }
    await writePrivateConfigurationFile(statePath, restarting)
    try {
      for (const invocation of service.restart) {
        await checked(runner, invocation, 60_000)
      }
    } catch (cause) {
      // A replacement worker confirms its own restart if systemd stops the command along with it.
      if (!(service.device && preserveDeviceReceipt)) {
        await writePrivateConfigurationFile(statePath, current)
      }
      throw cause
    }
    if (service.device && preserveDeviceReceipt) return restarting
    current = {
      ...current,
      pendingServices: current.pendingServices.filter((id) => id !== service.id),
      restartedServices: [...current.restartedServices, service.id],
    }
    await writePrivateConfigurationFile(statePath, current)
  }
  return current
}

const reportedRestartServices = (receipt: RestartReceipt): ReadonlyArray<string> =>
  receipt.restartingService === undefined ||
  receipt.restartedServices.includes(receipt.restartingService)
    ? receipt.restartedServices
    : [...receipt.restartedServices, receipt.restartingService]

const lookUpLatest = async (
  runner: CommandRunner,
  installation: Awaited<ReturnType<typeof resolvePackageInstallation>>,
  packageManagerExecutable: string,
): Promise<string> => {
  let lookupFlags = ["--global"]
  if (installation.manager === "bun") {
    const information = await checked(
      runner,
      { command: packageManagerExecutable, arguments: ["--version"] },
      10_000,
    )
    if (compareVersions(information.stdout.trim(), minimumBunLookupVersion) < 0) {
      throw new Error(
        `Latest upgrades require Bun ${minimumBunLookupVersion} or newer; upgrade Bun or use --to <exact-version>`,
      )
    }
  }
  if (installation.manager === "pnpm") {
    const information = await checked(
      runner,
      {
        command: packageManagerExecutable,
        arguments: ["--ignore-workspace", "--version"],
        environment: pnpmEnvironment(),
        ...(installation.globalRoot === undefined ? {} : { cwd: installation.globalRoot }),
      },
      10_000,
    )
    // pnpm 10 forwards view arguments to npm; pnpm 11 implements view itself.
    lookupFlags =
      compareVersions(information.stdout.trim(), "11.0.0") < 0 ? [] : ["--ignore-workspace"]
  }
  const lookup = await checked(
    runner,
    {
      command: packageManagerExecutable,
      arguments: [
        ...(installation.manager === "bun" ? ["pm"] : []),
        "view",
        ...lookupFlags,
        ...(installation.prefix === undefined ? [] : ["--prefix", installation.prefix]),
        `${packageName}@latest`,
        "version",
        "--json",
      ],
      ...(installation.manager === "pnpm" ? { environment: pnpmEnvironment() } : {}),
      ...(installation.globalRoot === undefined ? {} : { cwd: installation.globalRoot }),
    },
    30_000,
  )
  const response: unknown = JSON.parse(lookup.stdout)
  // npm 12 wraps even a single field result in an array.
  const latest: unknown = Array.isArray(response) && response.length === 1 ? response[0] : response
  if (typeof latest !== "string" || parseVersion(latest) === undefined) {
    throw new Error(`Could not resolve ${packageName}@latest to an exact semantic version`)
  }
  return latest
}

export const upgrade = async (options: UpgradeOptions): Promise<UpgradeResult> => {
  const target = normalizeUpgradeTarget(options.target)
  const runner = options.runner ?? defaultRunner
  const resolveExecutable = options.resolveExecutable ?? trustedExecutable
  const runtimePlatform = options.platform ?? process.platform
  const uid = options.uid ?? process.getuid?.()
  const candidates = await trustedServices(
    serviceCandidates(runtimePlatform, uid),
    resolveExecutable,
  )
  const entrypoint = options.entrypoint ?? process.argv[1]
  if (entrypoint === undefined) {
    throw new Error("Could not resolve the Cohall executable path")
  }
  const installation = await resolvePackageInstallation(entrypoint, {
    runner,
    platform: runtimePlatform,
    ...(options.resolveExecutable === undefined ? {} : { resolveExecutable }),
  })
  const legacyPath = options.statePath ?? join(dirname(configurationPath()), "upgrade-restart.json")
  const statePath = await restartReceiptPath(legacyPath, installation)
  const scoped = await readReceipt(statePath)
  const legacy =
    scoped === undefined
      ? await legacyRecovery(legacyPath, installation, runner, candidates)
      : undefined
  const previous = scoped ?? legacy?.previous
  const mustInspectIds = new Set(previous?.pendingServices ?? [])
  const save = async (receipt: RestartReceipt) => {
    await writePrivateConfigurationFile(statePath, receipt)
    await legacy?.consume()
  }

  const resolvePackageManager = async () =>
    installation.pnpmExecutable ?? resolveExecutable(installation.manager)
  const resolveLatest = async () => {
    const executable = await resolvePackageManager()
    return { executable, version: await lookUpLatest(runner, installation, executable) }
  }
  const resumable =
    previous?.version === options.currentVersion &&
    (target === previous.version || (target === "latest" && options.restart)) &&
    (await installedVersion(installation.entrypoint).catch(() => undefined)) === previous.version
  const pending = resumable
    ? candidates.filter((service) => previous.pendingServices.includes(service.id))
    : []
  let active = await activeServices(runner, pending, {
    ...(uid === undefined ? {} : { uid }),
    mustInspectIds,
  })
  // A worker restarted by its own upgrade can leave that record behind, so a newer release replaces it.
  // Without a registry answer, finish the recorded restart.
  let latest =
    resumable && target === "latest" && active.length > 0
      ? await resolveLatest().catch(() => undefined)
      : undefined
  const superseded =
    latest !== undefined && compareVersions(latest.version, options.currentVersion) > 0
  if (resumable && !superseded && (target === previous.version || active.length > 0)) {
    active = await servicesOfInstallation(runner, active, installation)
    if (options.dryRun || !options.restart) {
      return {
        upgraded: previous.fromVersion !== previous.version,
        from_version: previous.fromVersion,
        installed_version: previous.version,
        requested_version: previous.version,
        package_manager: previous.packageManager,
        services_restarted: previous.restartedServices,
        services_pending_restart: previous.pendingServices,
        resumed_after_restart: false,
        dry_run: options.dryRun,
      }
    }
    const activeIds = new Set(active.map((service) => service.id))
    const completedByRestart = pending.filter(
      (service) =>
        options.delegated === true &&
        service.device &&
        service.id === previous.restartingService &&
        activeIds.has(service.id),
    )
    const completedIds = new Set(completedByRestart.map((service) => service.id))
    const remaining = active.filter((service) => !completedIds.has(service.id))
    let resumed: RestartReceipt = {
      version: previous.version,
      fromVersion: previous.fromVersion,
      packageManager: previous.packageManager,
      pendingServices: previous.pendingServices.filter((id) => !completedIds.has(id)),
      restartedServices: [
        ...previous.restartedServices,
        ...completedByRestart.map((service) => service.id),
      ],
    }
    if (remaining.length > 0 || completedIds.size > 0) await save(resumed)
    if (remaining.length > 0) {
      resumed = await restartServices(
        runner,
        remaining,
        statePath,
        resumed,
        options.delegated === true,
      )
    }
    if (resumed.pendingServices.length === 0) {
      await rm(statePath, { force: true })
    }
    return {
      upgraded: previous.fromVersion !== previous.version,
      from_version: previous.fromVersion,
      installed_version: previous.version,
      requested_version: previous.version,
      package_manager: previous.packageManager,
      services_restarted: reportedRestartServices(resumed),
      services_pending_restart: resumed.pendingServices.filter(
        (id) => id !== resumed.restartingService,
      ),
      resumed_after_restart: true,
      dry_run: false,
    }
  }

  const services = await servicesOfInstallation(
    runner,
    await activeServices(runner, candidates, {
      ...(uid === undefined ? {} : { uid }),
      mustInspectIds,
    }),
    installation,
  )
  const pendingServices = [
    ...new Set([...(previous?.pendingServices ?? []), ...services.map((service) => service.id)]),
  ]

  if (target === "latest") latest ??= await resolveLatest()
  const resolvedTarget = latest?.version ?? target
  let nextVersion = await installedVersion(installation.entrypoint).catch((cause: unknown) => {
    if (target === "latest") {
      throw new Error(
        "Could not verify the installed version before upgrading latest; use --to <version> to repair this installation",
        { cause },
      )
    }
    return undefined
  })
  if (
    target === "latest" &&
    (compareVersions(resolvedTarget, options.currentVersion) < 0 ||
      compareVersions(resolvedTarget, nextVersion ?? options.currentVersion) < 0)
  ) {
    return {
      upgraded: false,
      from_version: options.currentVersion,
      installed_version: nextVersion ?? options.currentVersion,
      requested_version: target,
      package_manager: installation.manager,
      services_restarted: [],
      services_pending_restart: previous?.pendingServices ?? [],
      resumed_after_restart: false,
      dry_run: options.dryRun,
    }
  }

  if (options.dryRun) {
    return {
      upgraded: false,
      from_version: options.currentVersion,
      installed_version: options.currentVersion,
      requested_version: target,
      package_manager: installation.manager,
      services_restarted: [],
      services_pending_restart: pendingServices,
      resumed_after_restart: false,
      dry_run: true,
    }
  }

  let outdatedSkills: ReadonlyArray<string> = []
  if (nextVersion === undefined || resolvedTarget !== nextVersion) {
    // Only this version can recognize its own unedited skill, and installing replaces its files.
    outdatedSkills = await import("./install-skill.ts")
      .then(({ standardSkills }) => standardSkills())
      .catch(() => [])
    const install = packageInstallCommand(installation, resolvedTarget)
    const installExecutable = latest?.executable ?? (await resolvePackageManager())
    const download = packageDownloadCommand(installation, resolvedTarget)
    try {
      if (download !== undefined) {
        await prefetchPackage(
          runner,
          { ...download, command: installExecutable },
          resolvedTarget,
          options.onDownloadRetry,
        )
        const installed = await installedVersion(installation.entrypoint).catch(() => undefined)
        if (installed !== nextVersion) {
          throw new Error(
            "The installed Cohall version changed during download. Retry the upgrade.",
          )
        }
      }
      await checked(runner, { ...install, command: installExecutable })
    } catch (cause) {
      const diagnostic = commandDiagnostic(cause)
      const missingVersion =
        installation.manager === "npm" &&
        diagnostic.includes("code ETARGET") &&
        diagnostic.includes(`No matching version found for ${packageName}@${resolvedTarget}.`)
      const refusedPath =
        installation.manager === "npm" && diagnostic.includes("code EACCES")
          ? /^npm (?:error|ERR!) path (.+)$/m.exec(diagnostic)?.[1]
          : undefined
      if (
        !missingVersion &&
        refusedPath === undefined &&
        !missingTarball(diagnostic, resolvedTarget)
      )
        throw cause
      const installed = await installedVersion(installation.entrypoint).catch(() => undefined)
      if (installed === undefined || installed !== nextVersion) throw cause
      if (refusedPath !== undefined) {
        throw new Error(
          `This account may not change ${refusedPath}. Cohall ${installed} is still installed. Upgrade as the account that installed Cohall, or with sudo if that was root.`,
          { cause },
        )
      }
      if (missingVersion) {
        throw new Error(
          `npm could not find Cohall ${resolvedTarget}. Cohall ${installed} is still installed. Check the version or try again in a few minutes if it was just published.`,
          { cause },
        )
      }
      throw new Error(
        `Cohall ${resolvedTarget} is not downloadable yet. Cohall ${installed} is still installed. Try again in a few minutes.`,
        { cause },
      )
    }
    nextVersion = await installedVersion(installation.entrypoint)
  }
  if (nextVersion !== resolvedTarget) {
    throw new Error(`Installed Cohall ${nextVersion}, expected ${resolvedTarget}`)
  }
  const upgraded = nextVersion !== options.currentVersion
  if (upgraded && options.verifyEntrypoint) {
    const probe = await runner.run(process.execPath, [installation.entrypoint, "--version"], 10_000)
    if (probe.exitCode !== 0 || probe.stdout.trim() !== nextVersion) {
      throw new Error(
        `Installed Cohall ${nextVersion}, but the new CLI did not report that version. Keeping the worker running. Check cohall --version on the device.`,
      )
    }
  }
  for (const name of outdatedSkills) {
    // The upgrade has succeeded, and the earlier skill still works.
    await runner
      .run(
        process.execPath,
        [installation.entrypoint, "skill", "install", name, "--replace"],
        10_000,
      )
      .catch(() => undefined)
  }

  const initial: RestartReceipt = {
    version: nextVersion,
    fromVersion: options.currentVersion,
    packageManager: installation.manager,
    pendingServices,
    restartedServices: [],
  }
  if (initial.pendingServices.length > 0) {
    await save(initial)
  }
  const completed = options.restart
    ? await restartServices(runner, services, statePath, initial, options.delegated === true)
    : initial
  if (completed.pendingServices.length === 0) {
    await rm(statePath, { force: true })
  }
  return {
    upgraded,
    from_version: options.currentVersion,
    installed_version: nextVersion,
    requested_version: target,
    package_manager: installation.manager,
    services_restarted: reportedRestartServices(completed),
    services_pending_restart: completed.pendingServices.filter(
      (id) => id !== completed.restartingService,
    ),
    resumed_after_restart: false,
    dry_run: false,
  }
}
