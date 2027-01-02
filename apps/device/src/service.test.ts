import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { execFile, spawn, type ExecFileException } from "node:child_process"
import { once } from "node:events"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { promisify } from "node:util"
import * as fc from "fast-check"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { deviceServicePlan, installDeviceService, restartDeviceService } from "./service.ts"
import { restartScheduledTask, serviceCandidates, type CommandRunner } from "./upgrade.ts"
import { findExecutable } from "@cohall/providers"

describe("device service plans", () => {
  afterEach(() => vi.unstubAllEnvs())

  beforeEach(() => {
    vi.stubEnv("PNPM_HOME", undefined)
    vi.stubEnv("XDG_DATA_HOME", undefined)
  })

  it.each(["/chosen config", "", "relative-config"])(
    "uses the Linux unit search path with XDG_CONFIG_HOME=%s",
    (configHome) => {
      vi.stubEnv("XDG_CONFIG_HOME", configHome)
      const plan = deviceServicePlan({
        platform: "linux",
        entrypoint: "/home/user/.local/lib/node_modules/@akshar5/cohall/bin/cohall.js",
        home: "/home/user",
        nodeExecutable: "/usr/bin/node",
        configPath: "/home/user/cohall/config.json",
      })
      expect(plan.file.path).toBe(
        join(
          configHome.startsWith("/") ? configHome : "/home/user/.config",
          "systemd",
          "user",
          "cohall-device.service",
        ),
      )
    },
  )

  it("finds Node.js after a snap update removes the revision that installed the service", () => {
    const { content } = deviceServicePlan({
      platform: "linux",
      entrypoint: "/home/user/.local/bin/cohall",
      home: "/home/user",
      nodeExecutable: "/snap/node/12346/bin/node",
      configPath: "/home/user/.config/cohall/config.json",
    }).file
    const servicePath = content.match(/^Environment="PATH=(.+)"$/m)?.[1]?.split(":")
    expect(servicePath?.[0]).toBe("/snap/node/12346/bin")
    expect(servicePath?.at(-1)).toBe("/snap/bin")
  })

  it("ignores relative XDG data directories in Linux service definitions", () => {
    const plan = () =>
      deviceServicePlan({
        platform: "linux",
        entrypoint: "/usr/bin/cohall",
        home: "/home/user",
        nodeExecutable: "/usr/bin/node",
        configPath: "/home/user/.config/cohall/config.json",
      })
    const fallback = plan()
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z][a-z0-9/.-]{0,40}$/), (directory) => {
        vi.stubEnv("XDG_DATA_HOME", directory)
        expect(plan()).toEqual(fallback)
      }),
    )
  })

  it.each(["linux", "darwin"] as const)(
    "keeps the selected configuration and Node runtime in an installed %s service",
    async (platform) => {
      const directory = await mkdtemp(join(tmpdir(), "cohall-service-context-"))
      vi.stubEnv("XDG_CONFIG_HOME", join(directory, "config"))
      const entrypoint = join(
        directory,
        "lib",
        "node_modules",
        "@akshar5",
        "cohall",
        "bin",
        "cohall.js",
      )
      const config = join(directory, "selected", "config.json")
      const previousConfig = process.env.COHALL_CONFIG
      process.env.COHALL_CONFIG = config
      try {
        await mkdir(dirname(entrypoint), { recursive: true })
        await writeFile(entrypoint, "#!/usr/bin/env node\n")
        await mkdir(join(directory, "bin"), { recursive: true })
        await symlink(entrypoint, join(directory, "bin", "cohall"), "file")
        const install = () =>
          installDeviceService({
            platform,
            entrypoint,
            home: directory,
            uid: 501,
            runner: { run: () => Promise.resolve({ exitCode: 0, stdout: "", stderr: "" }) },
          })
        const [result, ...others] = await Promise.all([install(), install(), install()])
        expect(others).toEqual([result, result])
        const content = await readFile(result.installed, "utf8")
        expect.soft(content).toContain("COHALL_CONFIG")
        expect.soft(content).toContain(config)
        expect.soft(content).toContain(dirname(process.execPath))
      } finally {
        if (previousConfig === undefined) delete process.env.COHALL_CONFIG
        else process.env.COHALL_CONFIG = previousConfig
        await rm(directory, { recursive: true, force: true })
      }
    },
  )

  it.skipIf(process.platform === "win32")(
    "says how to keep a Linux worker running after logout or without systemd",
    async ({ onTestFinished }) => {
      const directory = await mkdtemp(join(tmpdir(), "cohall-service-linger-"))
      onTestFinished(() => rm(directory, { recursive: true, force: true }))
      vi.stubEnv("XDG_CONFIG_HOME", join(directory, "config"))
      const entrypoint = join(directory, "lib/node_modules/@akshar5/cohall/bin/cohall.js")
      await mkdir(dirname(entrypoint), { recursive: true })
      await writeFile(entrypoint, "#!/usr/bin/env node\n")
      await mkdir(join(directory, "bin"))
      await symlink(entrypoint, join(directory, "bin", "cohall"), "file")
      const install = (linger: CommandRunner["run"]) =>
        installDeviceService({
          platform: "linux",
          entrypoint,
          home: directory,
          uid: 501,
          runner: {
            run: (command, ...rest) =>
              command === "loginctl"
                ? linger(command, ...rest)
                : Promise.resolve({ exitCode: 0, stdout: "", stderr: "" }),
          },
        })
      const replies = (stdout: string) => () => Promise.resolve({ exitCode: 0, stdout, stderr: "" })
      expect(await install(replies("yes\n"))).not.toHaveProperty("note")
      expect((await install(replies("no\n"))).note).toContain("enable-linger")
      const missing = await install(() => Promise.reject(new Error("Could not find loginctl")))
      expect(missing.note).toContain("enable-linger")
      const fail = () =>
        installDeviceService({
          platform: "linux",
          entrypoint,
          home: directory,
          uid: 501,
          runner: {
            run: () => Promise.reject(new Error("Could not find systemctl on PATH")),
          },
        })
      vi.stubEnv("XDG_RUNTIME_DIR", "/run/user/501")
      await expect(fail()).rejects.toThrow("run `cohall device`")
      await expect(fail()).rejects.not.toThrow("login session")
      // After su, the variable is missing or still names the previous user.
      for (const runtime of [undefined, "/run/user/1000"]) {
        vi.stubEnv("XDG_RUNTIME_DIR", runtime)
        await expect(fail()).rejects.toThrow("XDG_RUNTIME_DIR=/run/user/501 cohall service install")
      }
    },
  )

  it.skipIf(process.platform === "win32").each(["linux", "darwin"] as const)(
    "lets a %s service find the Bun executable that installed Cohall",
    async (platform) => {
      const directory = await realpath(await mkdtemp(join(tmpdir(), "cohall-service-bun-")))
      const globalDir = join(directory, ".bun/install/global")
      const entrypoint = join(globalDir, "node_modules/@akshar5/cohall/bin/cohall.js")
      const bun = join(directory, "mise/installs/bun/1.4.4/bin/bun")
      vi.stubEnv("XDG_CONFIG_HOME", join(directory, "config"))
      vi.stubEnv("COHALL_CONFIG", join(directory, "config/cohall/config.json"))
      try {
        await mkdir(dirname(entrypoint), { recursive: true })
        await writeFile(entrypoint, "#!/usr/bin/env node\n")
        const { installed } = await installDeviceService({
          platform,
          entrypoint,
          home: directory,
          uid: 501,
          resolveExecutable: async () => bun,
          runner: {
            run: async () => ({
              exitCode: 0,
              stdout: `${globalDir} node_modules (1 installed)`,
              stderr: "",
            }),
          },
        })
        const servicePath = (await readFile(installed, "utf8")).match(
          platform === "linux" ? /"PATH=(.+)"/ : /<key>PATH<\/key>\s*<string>(.+)<\/string>/,
        )?.[1]
        expect(servicePath?.split(":")).toContain(dirname(bun))
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    },
  )

  it.skipIf(process.platform === "win32").each(["linux", "darwin"] as const)(
    "starts an fnm installation on %s after the shell that installed the service is gone",
    async (platform) => {
      const directory = await realpath(await mkdtemp(join(tmpdir(), "cohall-service-fnm-")))
      const prefix = join(directory, "fnm/node-versions/v24.1.0/installation")
      const packageEntry = join(prefix, "lib/node_modules/@akshar5/cohall/bin/cohall.js")
      const shell = join(directory, "fnm_multishells/9330_1798185196100")
      vi.stubEnv("XDG_CONFIG_HOME", join(directory, "config"))
      vi.stubEnv("COHALL_CONFIG", join(directory, "config/cohall/config.json"))
      try {
        await mkdir(dirname(packageEntry), { recursive: true })
        await mkdir(join(prefix, "bin"))
        await writeFile(packageEntry, "#!/usr/bin/env node\n")
        await writeFile(join(prefix, "bin/node"), "#!/bin/sh\n")
        await symlink(packageEntry, join(prefix, "bin/cohall"))
        await mkdir(dirname(shell))
        await symlink(prefix, shell)
        const { installed } = await installDeviceService({
          platform,
          entrypoint: join(shell, "bin/cohall"),
          nodeExecutable: join(shell, "bin/node"),
          home: directory,
          uid: 501,
          runner: { run: async () => ({ exitCode: 0, stdout: "", stderr: "" }) },
        })
        const content = await readFile(installed, "utf8")
        expect(content).toContain(join(prefix, "bin/cohall"))
        expect(content).toContain(join(prefix, "bin"))
        expect(content).not.toContain("fnm_multishells")
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    },
  )

  it("starts a Windows fnm installation after the shell that installed the service is gone", async () => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), "cohall-service-fnm-win-")))
    const prefix = join(directory, "fnm", "node-versions", "v24.1.0", "installation")
    const packageEntry = join(prefix, "node_modules", "@akshar5", "cohall", "bin", "cohall.js")
    const nodeBinary = join(prefix, "node.exe")
    const shell = join(directory, "fnm_multishells", "9330_1798185196100")
    try {
      await mkdir(dirname(packageEntry), { recursive: true })
      await writeFile(packageEntry, "#!/usr/bin/env node\n")
      await writeFile(nodeBinary, "")
      await writeFile(
        join(prefix, "cohall.cmd"),
        '"%dp0%\\node.exe" "%dp0%\\node_modules\\@akshar5\\cohall\\bin\\cohall.js" %*\r\n',
      )
      await mkdir(dirname(shell))
      await symlink(prefix, shell, "junction")
      const commands: Array<ReadonlyArray<string>> = []
      await installDeviceService({
        platform: "win32",
        entrypoint: join(shell, "node_modules", "@akshar5", "cohall", "bin", "cohall.js"),
        nodeExecutable: join(shell, "node.exe"),
        runner: {
          run: async (command, args) => {
            commands.push([command, ...args])
            return { exitCode: 0, stdout: "", stderr: "" }
          },
        },
      })
      const install = commands[0]
      if (install === undefined) throw new Error("Missing installer command")
      expect(install[install.indexOf("-NodeExecutable") + 1]).toBe(nodeBinary)
      expect(install[install.indexOf("-Entrypoint") + 1]).toBe(packageEntry)
      expect(install.join(" ")).not.toContain("fnm_multishells")
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform === "win32").each(["linux", "darwin"] as const)(
    "preserves the existing %s service when a replacement cannot be written",
    async (platform) => {
      const directory = await mkdtemp(join(tmpdir(), "cohall-service-write-"))
      const entrypoint = join(directory, "lib/node_modules/@akshar5/cohall/bin/cohall.js")
      vi.stubEnv("XDG_CONFIG_HOME", join(directory, "config"))
      vi.stubEnv("COHALL_CONFIG", join(directory, "config/cohall/config.json"))
      try {
        await mkdir(dirname(entrypoint), { recursive: true })
        await mkdir(join(directory, "bin"))
        await writeFile(entrypoint, "#!/usr/bin/env node\n")
        await symlink(entrypoint, join(directory, "bin/cohall"))
        const installed = await installDeviceService({
          entrypoint,
          platform,
          home: directory,
          runner: { run: async () => ({ exitCode: 0, stdout: "", stderr: "" }) },
        })
        const original = await readFile(installed.installed, "utf8")
        const script = `
          import { installDeviceService } from ${JSON.stringify(new URL("./service.ts", import.meta.url).href)}
          await installDeviceService({
            entrypoint: ${JSON.stringify(entrypoint)},
            platform: ${JSON.stringify(platform)},
            home: ${JSON.stringify(directory)},
            runner: { run: async () => ({ exitCode: 0, stdout: "", stderr: "" }) },
          })
        `
        await expect(
          promisify(execFile)("/bin/sh", [
            "-c",
            'ulimit -f 0; exec "$@"',
            "cohall-service-write",
            process.execPath,
            "--input-type=module",
            "--eval",
            script,
          ]),
        ).rejects.toMatchObject({ stderr: expect.stringContaining("EFBIG") })
        expect(await readFile(installed.installed, "utf8")).toBe(original)
        expect(await readdir(dirname(installed.installed))).toEqual([
          platform === "linux" ? "cohall-device.service" : "com.cohall.device.plist",
        ])
        const replacementConfig = join(directory, "replacement.json")
        vi.stubEnv("COHALL_CONFIG", replacementConfig)
        await installDeviceService({
          entrypoint,
          platform,
          home: directory,
          runner: {
            run: async () => {
              expect(await readFile(installed.installed, "utf8")).toContain(replacementConfig)
              return { exitCode: 0, stdout: "", stderr: "" }
            },
          },
        })
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    },
  )

  it.skipIf(process.platform === "win32").each(
    (["linux", "darwin"] as const).flatMap((platform) =>
      ["npm", "PNPM_HOME", "XDG_DATA_HOME", "another folder"].map((providerLocation) => ({
        platform,
        providerLocation,
      })),
    ),
  )(
    "finds providers from $providerLocation in an installed $platform service",
    async ({ platform, providerLocation }) => {
      const directory = await mkdtemp(join(tmpdir(), "cohall-service-npm-prefix-"))
      const prefix = join(await realpath(directory), "custom npm tools")
      const bin = join(prefix, "bin")
      const entrypoint = join(prefix, "lib/node_modules/@akshar5/cohall/bin/cohall.js")
      const dataHome = join(directory, "data home")
      const providerBin =
        providerLocation === "npm"
          ? bin
          : providerLocation === "PNPM_HOME"
            ? join(directory, "pnpm home")
            : providerLocation === "XDG_DATA_HOME"
              ? join(dataHome, "pnpm")
              : join(directory, "other tools")
      const provider = join(providerBin, "codex")
      vi.stubEnv("XDG_CONFIG_HOME", join(directory, "config"))
      vi.stubEnv("COHALL_CONFIG", join(directory, "config/cohall/config.json"))
      vi.stubEnv("PNPM_HOME", providerLocation === "PNPM_HOME" ? providerBin : undefined)
      vi.stubEnv("XDG_DATA_HOME", dataHome)
      vi.stubEnv("PATH", providerBin)
      try {
        await mkdir(dirname(entrypoint), { recursive: true })
        await mkdir(bin)
        await mkdir(providerBin, { recursive: true })
        await writeFile(entrypoint, "#!/usr/bin/env node\n")
        await symlink(entrypoint, join(bin, "cohall"), "file")
        await writeFile(provider, "#!/bin/sh\nexit 0\n", { mode: 0o755 })
        expect(findExecutable("codex")).toBe(provider)

        const result = await installDeviceService({
          platform,
          entrypoint,
          home: join(directory, "home"),
          uid: 501,
          runner: { run: async () => ({ exitCode: 0, stdout: "", stderr: "" }) },
        })
        const content = await readFile(result.installed, "utf8")
        const servicePath =
          platform === "linux"
            ? content.match(/^Environment="PATH=(.+)"$/m)?.[1]
            : content.match(/<key>PATH<\/key>\s*<string>(.+)<\/string>/)?.[1]
        expect(servicePath?.split(":")).toContain(providerBin)
        vi.stubEnv("PATH", servicePath)
        expect(findExecutable("codex")).toBe(provider)
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    },
  )

  it.each([
    ["a hidden one", true, "--headless"],
    ["one installed by 0.17.30", true, "-WindowStyle Hidden"],
    ["one installed by 0.17.1", false, ""],
  ])("recognizes a Windows task with typographic apostrophes: %s", (_case, restarts, hiding) => {
    const bootstrap = [
      "$ErrorActionPreference = 'Stop'",
      "$env:COHALL_CONFIG = 'C:\\Users\\O\u2019\u2019Brien\\config.json'",
      "$env:PATH = 'C:\\node' + ';' + $env:PATH",
      ...(restarts ? ["while ($true) {"] : []),
      `${restarts ? "  " : ""}& 'C:\\node\\node.exe' 'C:\\Users\\O\u2019\u2019Brien\\cohall.js' device`,
      ...(restarts
        ? ["  if ($LASTEXITCODE -eq 0) { exit 0 }", "  Start-Sleep -Seconds 3", "}"]
        : ["exit $LASTEXITCODE"]),
    ].join("\r\n")
    const powerShell = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"
    const headless = hiding === "--headless"
    const action = JSON.stringify({
      Execute: headless ? "C:\\Windows\\System32\\conhost.exe" : powerShell,
      Arguments: [
        ...(headless ? ["--headless", `"${powerShell}"`] : []),
        "-NoLogo -NoProfile -NonInteractive",
        ...(headless || hiding === "" ? [] : [hiding]),
        `-EncodedCommand ${Buffer.from(bootstrap, "utf16le").toString("base64")}`,
      ].join(" "),
    })
    expect(serviceCandidates("win32", undefined)[0]?.entrypoint?.parse(action)).toBe(
      "C:\\Users\\O\u2019Brien\\cohall.js",
    )
  })

  it.each([false, true])(
    "recognizes a Windows task with a selected pnpm executable and default home, custom directories=%s",
    (customDirectories) => {
      const entrypoint = "C:\\cohall\\bin\\cohall.js"
      const bootstrap = [
        "$ErrorActionPreference = 'Stop'",
        "$env:COHALL_CONFIG = 'C:\\cohall\\config.json'",
        "$env:COHALL_PNPM_EXECUTABLE = 'C:\\tools\\pnpm.cmd'",
        ...(customDirectories
          ? [
              "$env:COHALL_PNPM_STORE_DIR = 'C:\\custom store\\v10'",
              "$env:COHALL_PNPM_GLOBAL_DIR = 'C:\\custom packages'",
              "$env:COHALL_PNPM_GLOBAL_BIN_DIR = 'C:\\user tools\\bin'",
              "$env:PATH = 'C:\\user tools\\bin' + ';' + $env:PATH",
            ]
          : []),
        "$env:PATH = 'C:\\node' + ';' + $env:PATH",
        `& 'C:\\node\\node.exe' '${entrypoint}' device`,
        "exit $LASTEXITCODE",
      ].join("\r\n")
      const action = JSON.stringify({
        Execute: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
        Arguments: `-NoLogo -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(bootstrap, "utf16le").toString("base64")}`,
      })
      expect(serviceCandidates("win32", undefined)[0]?.entrypoint?.parse(action)).toBe(entrypoint)
    },
  )

  it("keeps a Windows service on the global link while locating its installer in the package", async () => {
    const directory = await mkdtemp(join(tmpdir(), "cohall-service-link-"))
    try {
      const packagePath = join(directory, "node_modules", "@akshar5", "cohall")
      await mkdir(join(packagePath, "bin"), { recursive: true })
      await writeFile(join(packagePath, "bin", "cohall.js"), "#!/usr/bin/env node\n")
      await writeFile(
        join(directory, "cohall.cmd"),
        '@ECHO off\r\n"%_prog%" "%dp0%\\node_modules\\@akshar5\\cohall\\bin\\cohall.js" %*\r\n',
      )
      const link = join(directory, "global-command")
      await symlink(packagePath, link, "junction")
      const entrypoint = join(link, "bin", "cohall.js")
      const commands: Array<ReadonlyArray<string>> = []
      await installDeviceService({
        platform: "win32",
        entrypoint,
        runner: {
          run: async (command, args) => {
            commands.push([command, ...args])
            return { exitCode: 0, stdout: "", stderr: "" }
          },
        },
      })
      expect(commands.slice(1)).toEqual([
        [restartScheduledTask.command, ...restartScheduledTask.arguments],
      ])
      const command = commands[0]
      if (command === undefined) throw new Error("Missing installer command")
      expect(command[command.indexOf("-Entrypoint") + 1]).toBe(entrypoint)
      expect(command[command.indexOf("-File") + 1]).toBe(
        join(await realpath(packagePath), "deploy", "windows", "install-device.ps1"),
      )
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it("uses the exact global executable in a Linux user service", () => {
    vi.stubEnv("XDG_CONFIG_HOME", undefined)
    const plan = deviceServicePlan({
      platform: "linux",
      entrypoint: "/home/user/.local/lib/node_modules/@akshar5/cohall/bin/cohall.js",
      home: "/home/user",
      nodeExecutable: "/home/user/.nvm/versions/node/v24/bin/node",
      configPath: "/home/user/.config/cohall/config.json",
    })

    expect(plan.file.path).toBe("/home/user/.config/systemd/user/cohall-device.service")
    expect(plan.file.content).toContain("/home/user/.local/share/pnpm/bin")
    expect(plan.file.content).toContain(
      'ExecStart="/home/user/.local/lib/node_modules/@akshar5/cohall/bin/cohall.js" device',
    )
    // systemd otherwise stops the worker when any agent command runs out of memory.
    expect(plan.file.content).toContain("\nOOMPolicy=continue\n")
    // In a user service this makes root's files look foreign, and ssh then rejects its own settings.
    expect(plan.file.content).not.toContain("PrivateTmp")
    // Containers that run as another user must be able to read what an agent creates.
    expect(plan.file.content).not.toContain("UMask")
    expect(plan.commands).toEqual([
      { command: "systemctl", arguments: ["--user", "daemon-reload"] },
      {
        command: "systemctl",
        arguments: ["--user", "enable", "cohall-device.service"],
      },
      { command: "systemctl", arguments: ["--user", "restart", "cohall-device.service"] },
    ])
  })

  it("escapes a macOS executable path and targets the user launch domain", () => {
    const plan = deviceServicePlan({
      platform: "darwin",
      entrypoint: "/Users/A & B/bin/cohall",
      home: "/Users/A & B",
      nodeExecutable: "/Users/A & B/.nvm/versions/node/v24/bin/node",
      configPath: "/Users/A & B/selected/config.json",
      uid: 501,
    })

    expect(plan.file.content).toContain("/Users/A &amp; B/bin/cohall")
    expect(plan.file.content).toContain("/Users/A &amp; B/selected/config.json")
    expect(plan.file.content).toContain("/Users/A &amp; B/Library/pnpm/bin")
    // Agents inherit this class, which runs them several times slower.
    expect(plan.file.content).not.toContain("<string>Background</string>")
    expect(plan.commands.at(-1)).toEqual({
      command: "launchctl",
      arguments: ["kickstart", "-k", "gui/501/com.cohall.device"],
    })
  })

  it("keeps spaces, quotes, and systemd specifiers literal in service paths", () => {
    const plan = deviceServicePlan({
      platform: "linux",
      entrypoint: '/home/100%/bin/$cohall "cli"',
      home: "/home/100%",
      nodeExecutable: "/home/100%/node bin/node",
      configPath: '/home/100%/config "chosen"\nname.json',
    })

    expect(plan.file.content).toContain('Environment="PATH=/home/100%%/node bin:')
    expect(plan.file.content).toContain(
      'Environment="COHALL_CONFIG=/home/100%%/config \\"chosen\\"\\nname.json"',
    )
    expect(plan.file.content).toContain('ExecStart="/home/100%%/bin/$cohall \\"cli\\"" device')
  })

  it("rejects unsupported automatic service targets", () => {
    expect(() =>
      deviceServicePlan({
        platform: "win32",
        entrypoint: "C:\\cohall.cmd",
        home: "C:\\Users\\user",
        nodeExecutable: "C:\\Program Files\\nodejs\\node.exe",
        configPath: "C:\\Users\\user\\config.json",
      }),
    ).toThrow("supports Linux and macOS")
  })

  for (const platform of ["linux", "darwin", "win32"] as const) {
    const inactiveExitCode = { linux: 3, darwin: 113, win32: 3 }[platform]
    it(`only restarts an active ${platform} worker when the relay changes`, async () => {
      for (const active of [false, true]) {
        for (const absent of [false, true]) {
          const commands: string[][] = []
          const runner: CommandRunner = {
            run: async (command, args) => {
              commands.push([command, ...args])
              const success = commands.length > 1 || (!absent && (platform === "darwin" || active))
              return {
                exitCode: success ? 0 : inactiveExitCode,
                stdout: `state = ${active ? "running" : "waiting"}`,
                stderr: "",
              }
            },
          }
          const result = await restartDeviceService({ platform, uid: 501, runner })
          const expected = active && !absent
          expect(result).toMatchObject({ running: expected, restarted: expected })
          const restarts = {
            linux: [["systemctl", "--user", "restart", "cohall-device.service"]],
            darwin: [["launchctl", "kickstart", "-k", "gui/501/com.cohall.device"]],
            win32: [[restartScheduledTask.command, ...restartScheduledTask.arguments]],
          }
          expect(commands.slice(1)).toEqual(expected ? restarts[platform] : [])
          expect(commands[0]?.[0]).toBe(
            { linux: "systemctl", darwin: "launchctl", win32: "powershell.exe" }[platform],
          )
        }
      }
    })

    it(`surfaces a ${platform} service-manager probe failure instead of assuming the worker is stopped`, async () => {
      const failure = {
        linux: { exitCode: 1, stdout: "", stderr: "Failed to connect to bus: No medium found" },
        darwin: { exitCode: 1, stdout: "", stderr: "Could not find domain for" },
        win32: { exitCode: 1, stdout: "", stderr: "Access is denied." },
      }[platform]
      const runner: CommandRunner = {
        run: async (_command, arguments_) => {
          if (platform === "linux" && arguments_.includes("user@501.service")) {
            return { exitCode: 0, stdout: "active\n", stderr: "" }
          }
          return failure
        },
      }
      await expect(restartDeviceService({ platform, uid: 501, runner })).rejects.toThrow(
        "Could not inspect",
      )
    })
  }

  it("surfaces a Linux user-bus permission failure even when user@uid.service is inactive", async () => {
    const runner: CommandRunner = {
      run: async (_command, arguments_) => {
        if (arguments_.includes("user@501.service")) {
          return { exitCode: 3, stdout: "inactive\n", stderr: "" }
        }
        return {
          exitCode: 1,
          stdout: "",
          stderr: "Failed to connect to bus: Permission denied",
        }
      },
    }
    await expect(restartDeviceService({ platform: "linux", uid: 501, runner })).rejects.toThrow(
      "Could not inspect",
    )
  })

  it("reports no running worker when the Linux user bus is absent and user@uid.service is inactive", async () => {
    const environments: Array<Readonly<Record<string, string>> | undefined> = []
    const runner: CommandRunner = {
      run: async (_command, arguments_, _timeoutMs, environment) => {
        environments.push(environment)
        if (arguments_.includes("user@501.service")) {
          return { exitCode: 3, stdout: "inactive\n", stderr: "" }
        }
        return {
          exitCode: 1,
          stdout: "",
          stderr: "Failed to connect to bus: No medium found",
        }
      },
    }
    await expect(restartDeviceService({ platform: "linux", uid: 501, runner })).resolves.toEqual({
      running: false,
      restarted: false,
    })
    expect(environments).toEqual([
      { LC_ALL: "C", LANG: "C", LANGUAGE: "" },
      { LC_ALL: "C", LANG: "C", LANGUAGE: "" },
    ])
  })

  it.skipIf(process.platform === "win32")(
    "reports no running worker on a host without the service manager",
    async () => {
      const directory = await mkdtemp(join(tmpdir(), "cohall-no-service-manager-"))
      try {
        vi.stubEnv("PATH", directory)
        await expect(restartDeviceService({ platform: process.platform })).resolves.toEqual({
          running: false,
          restarted: false,
        })
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    },
  )

  it.skipIf(process.platform === "win32")(
    "rejects a service manager in a world-writable directory",
    async () => {
      const root = await realpath(await mkdtemp(join(tmpdir(), "cohall-service-")))
      const directory = join(root, "bin")
      const executable = join(directory, "systemctl")
      try {
        await mkdir(directory)
        await writeFile(executable, "#!/bin/sh\nexit 0\n")
        await chmod(executable, 0o755)
        await chmod(directory, 0o757)
        vi.stubEnv("PATH", directory)
        await expect(restartDeviceService({ platform: "linux" })).rejects.toThrow(
          `group- or world-writable path ${directory}`,
        )
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    },
  )
})

describe.runIf(process.platform === "win32").concurrent("Windows scheduled tasks", () => {
  it.each([false, true])(
    "installs a Windows task that keeps its configuration and restarts a crashed worker (custom pnpm: %s)",
    async (customPnpm) => {
      const directory = await mkdtemp(join(tmpdir(), "cohall Windows ' \u2019 & 100%-"))
      const env = {
        ...process.env,
        PNPM_HOME: undefined,
        COHALL_PNPM_EXECUTABLE: undefined,
        COHALL_PNPM_STORE_DIR: undefined,
        COHALL_PNPM_GLOBAL_DIR: undefined,
        COHALL_PNPM_GLOBAL_BIN_DIR: undefined,
      }
      const entrypoint = join(directory, "cohall.cjs")
      const config = join(directory, "chosen config.json")
      const pnpmHome = join(directory, "custom tools")
      const pnpmExecutable = join(pnpmHome, "pnpm.cmd")
      const pnpmStoreDir = join(directory, "custom store", "v10")
      const pnpmGlobalDir = join(directory, "custom packages")
      const pnpmGlobalBinDir = join(directory, "user tools", "bin")
      const harness = join(directory, "scheduler-fixture.ps1")
      const settingsFile = join(directory, "settings.json")
      const powerShell = join(
        process.env.SystemRoot ?? "C:\\Windows",
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe",
      )
      const inspection = serviceCandidates("win32", undefined)[0]?.entrypoint
      if (inspection === undefined) throw new Error("Missing Windows task inspection")
      try {
        await writeFile(
          entrypoint,
          `const { existsSync, writeFileSync } = require('node:fs')
const crashed = __filename + '.crashed'
if (!existsSync(crashed)) {
  writeFileSync(crashed, '')
  process.exit(7)
}
process.stdout.write(JSON.stringify({ config: process.env.COHALL_CONFIG, args: process.argv.slice(2), node: process.execPath, pnpmHome: process.env.PNPM_HOME, pnpmExecutable: process.env.COHALL_PNPM_EXECUTABLE, pnpmStoreDir: process.env.COHALL_PNPM_STORE_DIR, pnpmGlobalDir: process.env.COHALL_PNPM_GLOBAL_DIR, pnpmGlobalBinDir: process.env.COHALL_PNPM_GLOBAL_BIN_DIR, path: process.env.PATH, unrelated: process.env.COHALL_UNRELATED_SECRET }))`,
        )
        await writeFile(
          harness,
          `param($Installer, $NodeExecutable, $Entrypoint, $Config, $PnpmHome, $PnpmExecutable, $PnpmStoreDir, $PnpmGlobalDir, $PnpmGlobalBinDir, $Inspection, $SettingsFile)
$ErrorActionPreference = 'Stop'
Import-Module ScheduledTasks
function New-ScheduledTaskTrigger { param([switch]$AtLogOn, $User) return @{} }
function Register-ScheduledTask {
  param($TaskName, $Description, $Action, $Trigger, $Settings, [switch]$Force)
  $global:CohallTestAction = $Action
  $Settings | Select-Object DisallowStartIfOnBatteries, StopIfGoingOnBatteries, Priority | ConvertTo-Json | Set-Content -LiteralPath $SettingsFile -Encoding ASCII
}
function Get-ScheduledTask { param($TaskName, $TaskPath, $ErrorAction) return @{ Actions = @($global:CohallTestAction) } }
& $Installer -NodeExecutable $NodeExecutable -Entrypoint $Entrypoint -ConfigurationPath $Config -PnpmHome $PnpmHome -PnpmExecutable $PnpmExecutable -PnpmStoreDir $PnpmStoreDir -PnpmGlobalDir $PnpmGlobalDir -PnpmGlobalBinDir $PnpmGlobalBinDir | Out-Null
Invoke-Expression $Inspection
`,
        )
        const installed = await promisify(execFile)(
          powerShell,
          [
            "-NoProfile",
            "-NonInteractive",
            "-File",
            harness,
            "-Installer",
            resolve("deploy/windows/install-device.ps1"),
            "-NodeExecutable",
            process.execPath,
            "-Entrypoint",
            entrypoint,
            "-Config",
            config,
            ...(customPnpm
              ? [
                  "-PnpmHome",
                  pnpmHome,
                  "-PnpmExecutable",
                  pnpmExecutable,
                  "-PnpmStoreDir",
                  pnpmStoreDir,
                  "-PnpmGlobalDir",
                  pnpmGlobalDir,
                  "-PnpmGlobalBinDir",
                  pnpmGlobalBinDir,
                ]
              : []),
            "-Inspection",
            inspection.inspect.arguments.at(-1) ?? "",
            "-SettingsFile",
            settingsFile,
          ],
          { env: { ...env, COHALL_UNRELATED_SECRET: "not-service-state" } },
        )
        expect(JSON.parse(await readFile(settingsFile, "utf8"))).toEqual({
          DisallowStartIfOnBatteries: false,
          StopIfGoingOnBatteries: false,
          Priority: 4,
        })
        const action: unknown = JSON.parse(installed.stdout)
        if (
          typeof action !== "object" ||
          action === null ||
          !("Execute" in action) ||
          typeof action.Execute !== "string" ||
          !("Arguments" in action) ||
          typeof action.Arguments !== "string"
        ) {
          throw new Error("Installer did not register a runnable task")
        }
        expect(basename(action.Execute)).toBe("conhost.exe")
        expect(inspection.parse(installed.stdout)).toBe(entrypoint)
        // conhost would mix terminal codes into the output, so run the command it hosts.
        const hosted = `--headless "${powerShell}" `.toLowerCase()
        expect(action.Arguments.toLowerCase().startsWith(hosted)).toBe(true)
        const arguments_ = action.Arguments.slice(hosted.length).split(" ")
        const encoded = arguments_.at(-1)
        expect(encoded).toBeDefined()
        expect(Buffer.from(encoded ?? "", "base64").toString("utf16le")).not.toContain(
          "not-service-state",
        )
        const executed = await promisify(execFile)(powerShell, arguments_, { env, timeout: 20_000 })
        // PowerShell writes a progress record here when Start-Sleep first loads its module.
        expect(executed.stderr).not.toContain('S="Error"')
        const output: unknown = JSON.parse(executed.stdout)
        expect(output).toEqual({
          config,
          args: ["device"],
          node: process.execPath,
          ...(customPnpm && {
            pnpmHome,
            pnpmExecutable,
            pnpmStoreDir,
            pnpmGlobalDir,
            pnpmGlobalBinDir,
          }),
          path: expect.stringContaining(dirname(process.execPath) + ";"),
        })
        if (customPnpm) {
          expect(JSON.parse(executed.stdout).path).toContain(`${pnpmGlobalBinDir};`)
          expect(JSON.parse(executed.stdout).path).toContain(
            `${join(pnpmHome, "bin")};${pnpmHome};`,
          )
        }
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    },
    30_000,
  )

  it.for([
    { scheduler: "leaves", stopped: false, headless: false },
    { scheduler: "stops", stopped: true, headless: false },
    { scheduler: "stops conhost around", stopped: false, headless: true },
  ])(
    "stops only the running task's wrapper, worker and agents when Windows $scheduler the worker",
    { timeout: 60_000 },
    async ({ stopped, headless }, { onTestFinished }) => {
      const startWorker = async (command: (worker: string) => ReturnType<typeof spawn>) => {
        const directory = await mkdtemp(join(tmpdir(), "cohall-task-worker-"))
        const worker = join(directory, "cohall.js")
        const pidFile = join(directory, "pid")
        await writeFile(
          worker,
          `const agent = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"])
require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, JSON.stringify([process.ppid, process.pid, agent.pid]))
setInterval(() => {}, 1000)`,
        )
        const parent = command(worker)
        let exited: { code: number | null; signal: NodeJS.Signals | null } | undefined
        parent.once("exit", (code, signal) => {
          exited = { code, signal }
        })
        onTestFinished(async () => {
          parent.stdin?.destroy()
          parent.stdout?.destroy()
          parent.stderr?.destroy()
          if (parent.pid !== undefined && parent.pid !== process.pid && isRunning(parent.pid)) {
            process.kill(parent.pid)
          }
        })
        const started = await vi.waitFor(
          async (): Promise<
            | [number, number, number]
            | { readonly exited: { code: number | null; signal: NodeJS.Signals | null } }
          > => {
            try {
              return JSON.parse(await readFile(pidFile, "utf8"))
            } catch (cause) {
              if (exited !== undefined) return { exited }
              throw cause
            }
          },
          { timeout: 20_000 },
        )
        if (!Array.isArray(started)) {
          throw new Error(
            `Worker launcher exited before writing ${pidFile} (code ${started.exited.code}, signal ${started.exited.signal})`,
          )
        }
        const [wrapper, pid, agent] = started
        onTestFinished(async () => {
          for (const id of [wrapper, pid, agent]) {
            if (id !== process.pid && isRunning(id)) process.kill(id)
            if (id !== process.pid) await vi.waitFor(() => expect(isRunning(id)).toBe(false))
          }
          await rm(directory, { recursive: true, force: true })
        })
        return { parent, wrapper, pid, agent }
      }
      const isRunning = (pid: number): boolean => {
        try {
          return process.kill(pid, 0)
        } catch {
          return false
        }
      }
      const wrappedWorker = (worker: string) => {
        const script = `& '${process.execPath.replaceAll("'", "''")}' '${worker.replaceAll("'", "''")}' device`
        return spawn("powershell.exe", [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-EncodedCommand",
          Buffer.from(script, "utf16le").toString("base64"),
        ])
      }
      const headlessWorker = (worker: string) => {
        const systemRoot = process.env.SystemRoot ?? "C:\\Windows"
        const powerShell = join(
          systemRoot,
          "System32",
          "WindowsPowerShell",
          "v1.0",
          "powershell.exe",
        )
        const script = `while ($true) { & '${process.execPath.replaceAll("'", "''")}' '${worker.replaceAll("'", "''")}' device; if ($LASTEXITCODE -eq 0) { exit 0 }; Start-Sleep -Milliseconds 100 }`
        // conhost --headless exits immediately on Windows when stdio is redirected to NUL ("ignore").
        const child = spawn(
          join(systemRoot, "System32", "conhost.exe"),
          [
            "--headless",
            powerShell,
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-EncodedCommand",
            Buffer.from(script, "utf16le").toString("base64"),
          ],
          { stdio: "pipe", windowsHide: true },
        )
        child.stdout.resume()
        child.stderr.resume()
        return child
      }
      const byHand = await startWorker((worker) => spawn(process.execPath, [worker, "device"]))
      const unrelated = await startWorker(wrappedWorker)
      const orphan = await startWorker(wrappedWorker)
      const wrapperStopped = once(orphan.parent, "exit")
      orphan.parent.kill()
      await wrapperStopped
      expect(isRunning(orphan.pid)).toBe(true)
      const managed = await startWorker(headless ? headlessWorker : wrappedWorker)

      const taskScheduler = `
class SchedulerFixture {
  [void] Connect() {}
  [object] GetFolder([string]$path) { return $this }
  [object] GetTask([string]$name) { return $this }
  [object] GetInstances([int]$flags) { return @{ EnginePID = ${managed.parent.pid} } }
}
function New-Object { [SchedulerFixture]::new() }
function Stop-ScheduledTask { Stop-Process -Id ${[managed.parent.pid, ...(stopped ? [managed.pid] : [])].join(", ")} -Force }
function Start-ScheduledTask {}
function Get-ScheduledTask { @{ State = 'Ready' } }
`
      await promisify(execFile)(restartScheduledTask.command, [
        ...restartScheduledTask.arguments.slice(0, -1),
        `${taskScheduler}${restartScheduledTask.arguments.at(-1)}`,
      ])
      for (const id of [managed.wrapper, managed.pid, managed.agent])
        await vi.waitFor(() => expect(isRunning(id)).toBe(false))
      for (const { pid, agent } of [byHand, unrelated, orphan]) {
        expect(isRunning(pid)).toBe(true)
        expect(isRunning(agent)).toBe(true)
      }
    },
  )

  it("checks Windows task state through PowerShell before restarting", async () => {
    const directory = await mkdtemp(join(tmpdir(), "cohall-Windows-task-state-"))
    const harness = join(directory, "task-state.ps1")
    try {
      await writeFile(
        harness,
        `param($Check, $State)
function Get-ScheduledTask {
  [CmdletBinding()]
  param($TaskName, $TaskPath)
  if ($State -eq 'missing') { return $null }
  if ($State -eq 'not-found') {
    Write-Error -Message 'No MSFT_ScheduledTask objects found' -Category ObjectNotFound
    return
  }
  if ($State -eq 'error') {
    Write-Error -Message 'Access is denied' -Category PermissionDenied
    return
  }
  return @{ State = $State }
}
Invoke-Expression $Check
`,
      )
      const checkState = async (state: string) => {
        const restarts: Array<ReadonlyArray<string>> = []
        const runner: CommandRunner = {
          run: async (command, arguments_) => {
            if (arguments_ === restartScheduledTask.arguments) {
              restarts.push(arguments_)
              return { exitCode: 0, stdout: "", stderr: "" }
            }
            return new Promise((resolveResult) => {
              execFile(
                command,
                [
                  "-NoProfile",
                  "-NonInteractive",
                  "-File",
                  harness,
                  "-Check",
                  arguments_.at(-1) ?? "",
                  "-State",
                  state,
                ],
                (error: ExecFileException | null, stdout, stderr) =>
                  resolveResult({
                    exitCode:
                      typeof error?.code === "number" ? error.code : error === null ? 0 : -1,
                    stdout,
                    stderr,
                  }),
              )
            })
          },
        }

        if (state === "error") {
          await expect(restartDeviceService({ platform: "win32", runner })).rejects.toThrow(
            "Could not inspect",
          )
          expect(restarts).toHaveLength(0)
          return
        }
        const result = await restartDeviceService({ platform: "win32", runner })
        expect(result.running).toBe(state === "Running")
        expect(result.restarted).toBe(state === "Running")
        expect(restarts).toHaveLength(state === "Running" ? 1 : 0)
      }
      const states = ["Running", "Ready", "Disabled", "missing", "not-found", "error"]
      // Give every PowerShell process time to release the shared script, even on failure.
      const checks = await Promise.allSettled(states.map(checkState))
      for (const check of checks) {
        if (check.status === "rejected") throw check.reason
      }
    } finally {
      await rm(directory, { recursive: true })
    }
  })
})
