import { execFile, type ExecFileException } from "node:child_process"
import { realpath } from "node:fs/promises"
import { homedir, userInfo } from "node:os"
import { dirname, isAbsolute, join } from "node:path"
import { providerDirectories } from "@cohall/providers/executables"
import { configurationPath } from "./config.ts"
import { writePrivateFile } from "./private-file.ts"
import {
  isServiceActive,
  resolvePackageInstallation,
  pnpmServiceDirectories,
  restartScheduledTask,
  serviceCandidates,
  trustedExecutable,
  type CommandResult,
  type CommandRunner,
} from "./upgrade.ts"

interface ServiceFile {
  readonly path: string
  readonly content: string
  readonly mode: number
}

export interface DeviceServicePlan {
  readonly file: ServiceFile
  readonly commands: ReadonlyArray<{
    readonly command: string
    readonly arguments: ReadonlyArray<string>
  }>
}

const xml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;")

const systemdArgument = (value: string): string =>
  `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%").replaceAll("\n", "\\n").replaceAll("\r", "\\r")}"`

const pnpmHomeDirectory = (platform: NodeJS.Platform, home: string): string => {
  if (process.env.PNPM_HOME) return process.env.PNPM_HOME
  const dataHome = process.env.XDG_DATA_HOME
  if (dataHome && isAbsolute(dataHome)) return join(dataHome, "pnpm")
  if (platform === "darwin") return join(home, "Library", "pnpm")
  if (platform !== "win32") return join(home, ".local", "share", "pnpm")
  return process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "pnpm") : join(home, ".pnpm")
}

export const deviceServicePlan = (options: {
  readonly platform: NodeJS.Platform
  readonly entrypoint: string
  readonly home: string
  readonly nodeExecutable: string
  readonly npmPrefix?: string
  readonly bunExecutable?: string
  readonly pnpm?: {
    readonly home: string
    readonly executable: string
    readonly globalDir: string
    readonly bin: string
    readonly store: string
  }
  readonly configPath: string
  readonly providerDirectories?: ReadonlyArray<string>
  readonly uid?: number
}): DeviceServicePlan => {
  const pnpmHome = options.pnpm?.home ?? pnpmHomeDirectory(options.platform, options.home)
  const standardPath = [
    dirname(options.nodeExecutable),
    ...(options.npmPrefix === undefined ? [] : [join(options.npmPrefix, "bin")]),
    join(options.home, ".local", "bin"),
    join(options.home, ".npm-global", "bin"),
    join(options.home, ".bun", "bin"),
    ...(options.bunExecutable === undefined ? [] : [dirname(options.bunExecutable)]),
    ...(options.pnpm === undefined ? [] : [options.pnpm.bin]),
    join(pnpmHome, "bin"),
    pnpmHome,
    ...(options.platform === "darwin" ? ["/opt/homebrew/bin"] : []),
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    // Snap updates delete the versioned directory that holds nodeExecutable.
    ...(options.platform === "linux" ? ["/snap/bin"] : []),
  ]
  // A service doesn't get the login shell's PATH, so keep the folders where setup found an agent.
  const servicePath = [...new Set([...standardPath, ...(options.providerDirectories ?? [])])].join(
    ":",
  )
  const environment = Object.entries({
    PATH: servicePath,
    COHALL_CONFIG: options.configPath,
    ...(options.pnpm && {
      PNPM_HOME: options.pnpm.home,
      COHALL_PNPM_EXECUTABLE: options.pnpm.executable,
      COHALL_PNPM_GLOBAL_DIR: options.pnpm.globalDir,
      COHALL_PNPM_STORE_DIR: options.pnpm.store,
      COHALL_PNPM_GLOBAL_BIN_DIR: options.pnpm.bin,
    }),
  })
  if (options.platform === "linux") {
    const configured = process.env.XDG_CONFIG_HOME
    const configHome =
      configured !== undefined && isAbsolute(configured)
        ? configured
        : join(options.home, ".config")
    const path = join(configHome, "systemd", "user", "cohall-device.service")
    return {
      file: {
        path,
        mode: 0o600,
        content: `[Unit]\nDescription=Cohall device agent\nAfter=network-online.target\nWants=network-online.target\n\n[Service]\nType=simple\n${environment.map(([key, value]) => `Environment=${systemdArgument(`${key}=${value}`)}`).join("\n")}\nExecStart=${systemdArgument(options.entrypoint)} device\nRestart=always\nRestartSec=3\nOOMPolicy=continue\nNoNewPrivileges=true\n\n[Install]\nWantedBy=default.target\n`,
      },
      commands: [
        { command: "systemctl", arguments: ["--user", "daemon-reload"] },
        { command: "systemctl", arguments: ["--user", "enable", "cohall-device.service"] },
        { command: "systemctl", arguments: ["--user", "restart", "cohall-device.service"] },
      ],
    }
  }
  if (options.platform === "darwin") {
    const label = "com.cohall.device"
    const path = join(options.home, "Library", "LaunchAgents", `${label}.plist`)
    const domain = `gui/${options.uid ?? 0}`
    return {
      file: {
        path,
        mode: 0o600,
        content: `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n  <key>Label</key>\n  <string>${label}</string>\n  <key>ProgramArguments</key>\n  <array>\n    <string>${xml(options.entrypoint)}</string>\n    <string>device</string>\n  </array>\n  <key>EnvironmentVariables</key>\n  <dict>\n${environment.map(([key, value]) => `    <key>${key}</key>\n    <string>${xml(value)}</string>`).join("\n")}\n  </dict>\n  <key>RunAtLoad</key>\n  <true/>\n  <key>KeepAlive</key>\n  <dict>\n    <key>NetworkState</key>\n    <true/>\n    <key>SuccessfulExit</key>\n    <false/>\n  </dict>\n  <key>ThrottleInterval</key>\n  <integer>3</integer>\n</dict>\n</plist>\n`,
      },
      commands: [
        { command: "launchctl", arguments: ["bootout", domain, path] },
        { command: "launchctl", arguments: ["bootstrap", domain, path] },
        { command: "launchctl", arguments: ["kickstart", "-k", `${domain}/${label}`] },
      ],
    }
  }
  throw new Error("Automatic device service installation supports Linux and macOS")
}

const defaultRunner: CommandRunner = {
  run: async (command, arguments_, timeoutMs = 60_000, environment) => {
    const executable = await trustedExecutable(command)
    return new Promise((resolve) => {
      execFile(
        executable,
        [...arguments_],
        {
          encoding: "utf8",
          maxBuffer: 1024 * 1024,
          timeout: timeoutMs,
          windowsHide: true,
          ...(environment === undefined ? {} : { env: { ...process.env, ...environment } }),
        },
        (error: ExecFileException | null, stdout, stderr) =>
          resolve({
            // Non-numeric codes come from timeouts, signals, or spawn failures, not a clean exit.
            exitCode: typeof error?.code === "number" ? error.code : error === null ? 0 : -1,
            stdout,
            stderr,
            ...(error === null ? {} : { error: error.message }),
          }),
      )
    })
  },
}

const checked = async (
  runner: CommandRunner,
  command: string,
  arguments_: ReadonlyArray<string>,
  allowFailure = false,
): Promise<CommandResult> => {
  const result = await runner.run(command, arguments_, 60_000)
  if (result.exitCode === 0 || allowFailure) {
    return result
  }
  throw new Error(
    `${command} failed: ${result.stderr.trim() || result.stdout.trim() || result.error || `status ${result.exitCode}`}`,
  )
}

const stableNodeExecutable = async (executable: string): Promise<string> =>
  /[\\/]fnm_multishells[\\/]/.test(executable)
    ? realpath(executable).catch(() => executable)
    : executable

export const installDeviceService = async (
  options: {
    readonly entrypoint?: string
    readonly nodeExecutable?: string
    readonly platform?: NodeJS.Platform
    readonly home?: string
    readonly uid?: number
    readonly runner?: CommandRunner
    readonly resolveExecutable?: (command: string) => Promise<string>
  } = {},
): Promise<{ readonly installed: string; readonly note?: string }> => {
  const installation = await resolvePackageInstallation(
    options.entrypoint ?? process.argv[1] ?? "",
    options,
  )
  const { entrypoint, canonicalEntrypoint, pnpmExecutable, globalDir, globalRoot } = installation
  const nodeExecutable = await stableNodeExecutable(options.nodeExecutable ?? process.execPath)
  const platform = options.platform ?? process.platform
  const home = options.home ?? homedir()
  const pnpm =
    pnpmExecutable === undefined || globalDir === undefined || globalRoot === undefined
      ? undefined
      : {
          home: pnpmHomeDirectory(platform, home),
          executable: pnpmExecutable,
          globalDir,
          ...(await pnpmServiceDirectories(pnpmExecutable, globalRoot, options.runner)),
        }
  const runner = options.runner ?? defaultRunner
  if (platform === "win32") {
    const script = join(
      dirname(dirname(canonicalEntrypoint)),
      "deploy",
      "windows",
      "install-device.ps1",
    )
    await checked(runner, "powershell.exe", [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      script,
      "-NodeExecutable",
      nodeExecutable,
      "-Entrypoint",
      entrypoint,
      "-ConfigurationPath",
      configurationPath(),
      ...(pnpm === undefined
        ? []
        : [
            "-PnpmHome",
            pnpm.home,
            "-PnpmExecutable",
            pnpm.executable,
            "-PnpmStoreDir",
            pnpm.store,
            "-PnpmGlobalDir",
            pnpm.globalDir,
            "-PnpmGlobalBinDir",
            pnpm.bin,
          ]),
    ])
    await checked(runner, restartScheduledTask.command, restartScheduledTask.arguments)
    return { installed: "scheduled-task:Cohall Device" }
  }
  const uid = options.uid ?? process.getuid?.()
  const plan = deviceServicePlan({
    platform,
    entrypoint,
    home,
    nodeExecutable,
    configPath: configurationPath(),
    providerDirectories: providerDirectories(),
    ...(installation.manager === "npm" && installation.prefix !== undefined
      ? { npmPrefix: installation.prefix }
      : {}),
    ...(installation.bunExecutable === undefined
      ? {}
      : { bunExecutable: installation.bunExecutable }),
    ...(pnpm === undefined ? {} : { pnpm }),
    ...(uid === undefined ? {} : { uid }),
  })
  await writePrivateFile(plan.file.path, plan.file.content)
  for (const [index, command] of plan.commands.entries()) {
    await checked(
      runner,
      command.command,
      command.arguments,
      platform === "darwin" && index === 0,
    ).catch((cause: unknown) => {
      if (platform !== "linux") throw cause
      const session = `XDG_RUNTIME_DIR=/run/user/${uid}`
      throw new Error(
        [
          cause instanceof Error ? cause.message : String(cause),
          ...(session === `XDG_RUNTIME_DIR=${process.env.XDG_RUNTIME_DIR}`
            ? []
            : [
                "This shell has no login session for your user, which is normal after su or sudo. Log in directly, for example over SSH, or run:",
                `  sudo loginctl enable-linger ${userInfo().username}`,
                `  ${session} cohall service install`,
              ]),
          "If this computer has no systemd user services, have its own supervisor run `cohall device`.",
        ].join("\n"),
        { cause },
      )
    })
  }
  const installed = plan.file.path
  if (platform !== "linux") return { installed }
  const lingering = await runner
    .run("loginctl", ["show-user", String(uid), "--property=Linger", "--value"], 10_000)
    .catch(() => undefined)
  if (lingering?.stdout.trim() === "yes") return { installed }
  return {
    installed,
    note: 'The worker stops when you log out. To keep it running and start it at boot, run: loginctl enable-linger "$USER". If that is refused, add sudo.',
  }
}

export interface DeviceServiceRestart {
  readonly running: boolean
  readonly restarted: boolean
  readonly service?: string
}

export const restartDeviceService = async (
  options: {
    readonly platform?: NodeJS.Platform
    readonly uid?: number
    readonly runner?: CommandRunner
  } = {},
): Promise<DeviceServiceRestart> => {
  const platform = options.platform ?? process.platform
  const runner = options.runner ?? defaultRunner
  const uid = options.uid ?? process.getuid?.()
  const service = serviceCandidates(platform, uid).find((candidate) => candidate.device)
  if (service === undefined) return { running: false, restarted: false }

  const check = await runner
    .run(service.check.command, service.check.arguments, 10_000, service.check.environment)
    .catch((cause: unknown) => {
      // A host without the service manager, such as a container, has no service to restart.
      if (cause instanceof Error && cause.message.startsWith("Could not find ")) return undefined
      throw cause
    })
  if (
    check === undefined ||
    !(await isServiceActive(service, check, {
      runner,
      ...(uid === undefined ? {} : { uid }),
    }))
  ) {
    return { running: false, restarted: false }
  }
  for (const command of service.restart) {
    await checked(runner, command.command, command.arguments, command.allowFailure)
  }
  return { running: true, restarted: true, service: service.label }
}
