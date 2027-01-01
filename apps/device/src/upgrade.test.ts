import {
  chmod,
  chown,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises"
import { execFileSync } from "node:child_process"
import { once } from "node:events"
import { createServer } from "node:http"
import { homedir, tmpdir, userInfo } from "node:os"
import { dirname, join } from "node:path"
import { execa } from "execa"
import * as FastCheck from "fast-check"
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { DeviceId, DeviceOperation, OperationId, now } from "@cohall/protocol"
import { performDeviceOperation } from "./daemon.ts"
import { isPrivateGroup } from "./private-group.ts"
import { installDeviceService } from "./service.ts"
import {
  deviceVersionWarning,
  isTrustedGroupWritablePath,
  isTrustedHiddenOwnerPath,
  isTrustedSystemPath,
  normalizeUpgradeTarget,
  packageInstallCommand,
  packageInstallation,
  resolvePackageInstallation,
  restartReceiptPath,
  restartScheduledTask,
  pnpmServiceDirectories,
  serviceCandidates,
  trustedExecutable,
  upgrade,
  type CommandResult,
  type CommandRunner,
  type PackageManager,
  type UpgradeOptions,
} from "./upgrade.ts"

const temporaryDirectories: Array<string> = []
const packageName = "@akshar5/cohall"

it("runs pnpm discovery independently of project dispatch, including Windows cmd shims", async () => {
  const root = await mkdtemp(join(tmpdir(), "cohall-pnpm-dispatch-"))
  temporaryDirectories.push(root)
  const script = join(root, "manager.cjs")
  const executable = process.platform === "win32" ? join(root, "pnpm.cmd") : script
  await writeFile(
    script,
    `#!${process.execPath}\nif (process.env.COREPACK_ENABLE_PROJECT_SPEC !== "0") process.exit(1); process.stdout.write(${JSON.stringify(root)})`,
  )
  if (process.platform === "win32")
    await writeFile(executable, `@"${process.execPath}" "${script}" %*\r\n`)
  else await chmod(executable, 0o700)
  vi.stubEnv("COREPACK_ENABLE_PROJECT_SPEC", "1")
  await expect(pnpmServiceDirectories(executable, root)).resolves.toEqual({
    bin: root,
    store: root,
  })
  expect(process.env.COREPACK_ENABLE_PROJECT_SPEC).toBe("1")
})

const temporaryDirectory = async (): Promise<string> => {
  const path = await realpath(await mkdtemp(join(tmpdir(), "cohall-upgrade-")))
  temporaryDirectories.push(path)
  return path
}

const fixtureParent = async (directory: string) => {
  const parent = await realpath(directory)
  for (let path = parent; ; path = dirname(path)) {
    if (((await stat(path)).mode & 0o002) !== 0) return undefined
    if (dirname(path) === path) return parent
  }
}

const trustedTemporaryDirectory = async (): Promise<string> => {
  // Test runners can put both HOME and the checkout under /tmp.
  const parent =
    (await fixtureParent(homedir())) ??
    (await fixtureParent(".")) ??
    (await fixtureParent(userInfo().homedir))
  if (!parent)
    throw new Error("Upgrade tests need a home or checkout outside world-writable directories")
  const path = await mkdtemp(join(parent, ".cohall-upgrade-"))
  temporaryDirectories.push(path)
  return path
}

afterEach(async () => {
  vi.unstubAllEnvs()
  await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true })))
})

const npmGlobalCommand = async (
  entrypoint: string,
  platform: NodeJS.Platform = process.platform,
) => {
  const modules = dirname(dirname(dirname(dirname(entrypoint))))
  const prefix = platform === "win32" ? dirname(modules) : dirname(dirname(modules))
  if (platform === "win32") {
    await writeFile(
      join(prefix, "cohall.cmd"),
      '@ECHO off\r\n"%_prog%" "%dp0%\\node_modules\\@akshar5\\cohall\\bin\\cohall.js" %*\r\n',
    )
    return
  }
  const command = join(prefix, "bin", "cohall")
  await mkdir(dirname(command), { recursive: true })
  await symlink(entrypoint, command, "file")
}

const groupOfCurrentUser = (): string | undefined => {
  const { username, uid, gid } = userInfo()
  const group = execFileSync("getent", ["group", String(gid)], { encoding: "utf8" }).trim()
  const others = execFileSync("getent", ["passwd"], { encoding: "utf8" })
    .split("\n")
    .map((line) => line.split(":"))
    .filter(([, , id, primary]) => primary === String(gid) && id !== String(uid))
  return group === `${username}:x:${gid}:` && others.length === 0 ? group : undefined
}

const success = (stdout = ""): CommandResult => ({ exitCode: 0, stdout, stderr: "" })
let standardSkills: ReadonlyArray<string> = []
vi.mock("./install-skill.ts", () => ({ standardSkills: async () => standardSkills }))

const resolveExecutable = (command: string): Promise<string> =>
  Promise.resolve(command === "systemctl" ? "/usr/bin/systemctl" : command)

it.skipIf(process.platform !== "win32")(
  "runs Windows package-manager shims without interpreting prefix arguments",
  async () => {
    const root = await temporaryDirectory()
    const prefix = join(root, "global tools & packages")
    const entrypoint = join(prefix, "node_modules", "@akshar5", "cohall", "bin", "cohall.js")
    const metadata = join(dirname(dirname(entrypoint)), "package.json")
    const argumentsPath = join(root, "arguments.json")
    const script = join(root, "installer.cjs")
    const shim = join(root, "npm.cmd")
    await mkdir(dirname(entrypoint), { recursive: true })
    await writeFile(entrypoint, "")
    await npmGlobalCommand(entrypoint, "win32")
    await writeFile(metadata, JSON.stringify({ name: "@akshar5/cohall", version: "1.2.2" }))
    await writeFile(shim, `@ECHO off\r\n"${process.execPath}" "%~dp0installer.cjs" %*\r\n`)
    await writeFile(
      script,
      `const fs = require("node:fs")
if (process.argv[2] === "cache") process.exit(0)
fs.writeFileSync(${JSON.stringify(argumentsPath)}, JSON.stringify(process.argv.slice(2)))
fs.writeFileSync(${JSON.stringify(metadata)}, JSON.stringify({name: "@akshar5/cohall", version: "1.2.3"}))
`,
    )
    const options = {
      currentVersion: "1.2.2",
      target: "1.2.3",
      restart: false,
      dryRun: false,
      entrypoint,
      statePath: join(root, "receipt.json"),
      resolveExecutable: async (command: string) => {
        if (command === "npm") return shim
        throw new Error(`Could not find ${command} on PATH`)
      },
    }
    await expect(upgrade(options)).resolves.toMatchObject({ installed_version: "1.2.3" })
    expect(JSON.parse(await readFile(argumentsPath, "utf8"))).toEqual([
      "install",
      "--global",
      "--prefix",
      (await realpath(prefix)).replaceAll("\\", "/"),
      "@akshar5/cohall@1.2.3",
    ])

    await writeFile(script, 'console.error("fixture installer failed"); process.exit(12)\n')
    await expect(upgrade({ ...options, target: "1.2.4" })).rejects.toThrow(
      "failed with status 12: fixture installer failed",
    )
  },
)

describe("upgrade target", () => {
  it("warns when the CLI and running daemon use different installations", () => {
    expect(deviceVersionWarning("1.2.3", "1.2.3")).toBeUndefined()
    expect(deviceVersionWarning("1.2.3", undefined)).toBeUndefined()
    expect(deviceVersionWarning("1.2.3", "1.2.2")).toContain(
      "executable configured by the device service",
    )
  })

  it("accepts latest and exact semantic versions", () => {
    expect(normalizeUpgradeTarget(undefined)).toBe("latest")
    expect(normalizeUpgradeTarget("latest")).toBe("latest")
    expect(normalizeUpgradeTarget("v1.2.3")).toBe("1.2.3")
    expect(normalizeUpgradeTarget("1.2.3-beta.1")).toBe("1.2.3-beta.1")
  })

  it("rejects tags and command-like input", () => {
    expect(() => normalizeUpgradeTarget("next")).toThrow("exact semantic version")
    expect(() => normalizeUpgradeTarget("1.2.3; reboot")).toThrow("exact semantic version")
  })

  it("recognizes Linux package and service files under every supported system root", () => {
    FastCheck.assert(
      FastCheck.property(FastCheck.uuid(), (name) => {
        for (const root of [
          "/bin",
          "/sbin",
          "/usr/bin",
          "/usr/sbin",
          "/usr/lib/node_modules",
          "/usr/share/nodejs",
          "/nix/store",
        ]) {
          const file = `${root}/${name}/bin/tool`
          expect(isTrustedSystemPath("linux", file)).toBe(true)
          expect(isTrustedSystemPath("darwin", file)).toBe(false)
          expect(isTrustedSystemPath("linux", `${root}-${name}/bin/tool`)).toBe(false)
        }
        expect(isTrustedSystemPath("linux", `/home/${name}/bin/npm`)).toBe(false)
        expect(isTrustedSystemPath("linux", `/usr/local/bin/${name}`)).toBe(false)
      }),
      { seed: 56 },
    )
    for (const ancestor of ["/", "/usr", "/usr/share", "/home"])
      expect(isTrustedSystemPath("linux", ancestor)).toBe(true)
  })

  it("lets a sandboxed worker use package managers that root installed", () => {
    const hidden = { platform: "linux" as const, ownerUid: 65_534, home: "/var/home/user" }
    const npm = "lib/node_modules/npm/bin/npm-cli.js"
    for (const path of [`/usr/local/${npm}`, `/opt/node/${npm}`, "/opt", "/var/home", "/var"]) {
      expect(isTrustedHiddenOwnerPath({ ...hidden, path })).toBe(true)
      expect(isTrustedHiddenOwnerPath({ ...hidden, path, ownerUid: 1001 })).toBe(false)
      expect(isTrustedHiddenOwnerPath({ ...hidden, path, platform: "darwin" })).toBe(false)
    }
    for (const path of ["/var/home/other", "/srv/node", "/usr/local-tools"])
      expect(isTrustedHiddenOwnerPath({ ...hidden, path })).toBe(false)
  })
})

const installation = async (
  version: string,
  manager: PackageManager = "npm",
  platform: NodeJS.Platform = process.platform,
) => {
  const root = await temporaryDirectory()
  const prefix =
    manager === "bun"
      ? join(root, ".bun", "install", "global")
      : manager === "pnpm"
        ? join(root, "pnpm", "global", "5")
        : platform === "win32"
          ? root
          : join(root, "lib")
  const entrypoint = join(prefix, "node_modules", "@akshar5", "cohall", "bin", "cohall.js")
  const metadata = join(dirname(dirname(entrypoint)), "package.json")
  await mkdir(dirname(entrypoint), { recursive: true })
  await writeFile(entrypoint, "#!/usr/bin/env node\n")
  await writeFile(metadata, JSON.stringify({ name: "@akshar5/cohall", version }))
  if (manager === "npm") await npmGlobalCommand(entrypoint, platform)
  return { root, entrypoint, metadata }
}

const workerUnit = "systemd-user:cohall-device.service"
const linuxServices = [
  "systemd-user:cohall-relay.service",
  "systemd-system:cohall-relay.service",
  workerUnit,
]
const pendingReceipts = Array.from({ length: 2 ** linuxServices.length - 1 }, (_, index) => ({
  pendingServices: linuxServices.filter((_, bit) => ((index + 1) & (1 << bit)) !== 0),
}))

// The package metadata and restart receipt are real files. Only the npm/systemctl processes are fixtures.
const linuxUpgradeFixture = async (
  installedVersion: string,
  active: readonly string[] = [],
  latest = installedVersion,
) => {
  const { root, entrypoint, metadata } = await installation(installedVersion, "npm", "linux")
  const legacyPath = join(root, "receipt.json")
  const statePath = await restartReceiptPath(
    legacyPath,
    await resolvePackageInstallation(entrypoint, { platform: "linux" }),
  )
  const units = new Map(active.map((unit) => [unit, entrypoint]))
  const stopped = new Set<string>()
  const commands: string[] = []
  const installs: string[][] = []
  const restarts: string[] = []
  const run = (
    overrides: Partial<UpgradeOptions> = {},
    onRestart?: (unit: string) => CommandResult | Promise<CommandResult>,
  ) =>
    upgrade({
      currentVersion: installedVersion,
      restart: true,
      dryRun: false,
      entrypoint,
      platform: "linux",
      uid: 1000,
      statePath: legacyPath,
      resolveExecutable,
      runner: {
        run: async (command, args) => {
          commands.push([command, ...args].join(" "))
          if (command === "npm" && args[0] === "view") return success(JSON.stringify(latest))
          if (command === "npm" && args[0] === "cache") return success()
          if (command === "npm" && args[0] === "install") {
            const spec = args.at(-1)
            if (!spec?.startsWith(packageName + "@"))
              throw new Error(`Unexpected package spec: ${spec}`)
            installs.push([...args])
            await writeFile(
              metadata,
              JSON.stringify({ name: packageName, version: spec.slice(packageName.length + 1) }),
            )
            return success()
          }
          if (command === "/usr/bin/systemctl") {
            const unit = `systemd-${args.includes("--user") ? "user" : "system"}:${args.at(-1)}`
            if (args.includes("is-active"))
              return { ...success(), exitCode: units.has(unit) && !stopped.has(unit) ? 0 : 3 }
            if (args.includes("show") && units.has(unit))
              return success(`{ path=${units.get(unit)} ; }`)
            if (args.includes("restart")) {
              restarts.push(unit)
              return onRestart?.(unit) ?? success()
            }
          }
          throw new Error(`Unexpected upgrade command: ${command} ${args.join(" ")}`)
        },
      },
      ...overrides,
    })
  const seedReceipt = async (receipt: {
    version: string
    fromVersion: string
    pendingServices: readonly string[]
    restartedServices?: readonly string[]
    restartingService?: string
  }) => {
    const json = JSON.stringify({ packageManager: "npm", restartedServices: [], ...receipt })
    await writeFile(statePath, json)
    return json
  }
  return {
    root,
    entrypoint,
    metadata,
    statePath,
    units,
    stopped,
    commands,
    installs,
    restarts,
    run,
    seedReceipt,
  }
}

describe("latest upgrades", () => {
  it.each([
    ["2.0.0", "1.99.99"],
    ["1.10.0", "1.9.99"],
    ["1.2.10", "1.2.9"],
    ["1.2.3", "1.2.3-rc.10"],
    ["1.2.3-rc.10", "1.2.3-rc.9"],
    ["1.2.3-beta", "1.2.3-99"],
    ["1.2.3-beta.1", "1.2.3-beta"],
    ["1.2.4-rc.1+build.1", "1.2.3+build.99"],
  ])("leaves %s installed when latest is older (%s)", async (currentVersion, latest) => {
    const fixture = await linuxUpgradeFixture(currentVersion, linuxServices, latest)
    const result = await fixture.run()
    expect(result).toMatchObject({
      upgraded: false,
      installed_version: currentVersion,
      requested_version: "latest",
      services_restarted: [],
    })
    expect(fixture.commands).toContain(
      `npm view --global --prefix ${fixture.root} @akshar5/cohall@latest version --json`,
    )
    expect(fixture.installs).toEqual([])
    expect(fixture.restarts).toEqual([])
    expect(JSON.parse(await readFile(fixture.metadata, "utf8"))).toMatchObject({
      version: currentVersion,
    })
  })

  it("reports retained pending restarts when latest is older", async () => {
    const fixture = await linuxUpgradeFixture("1.2.3", [], "1.2.2")
    const pendingServices = [workerUnit]
    const receipt = await fixture.seedReceipt({
      version: "1.2.3",
      fromVersion: "1.2.2",
      pendingServices,
    })
    const result = await fixture.run({ restart: false })
    expect(result).toMatchObject({
      upgraded: false,
      installed_version: "1.2.3",
      services_pending_restart: pendingServices,
    })
    expect(await readFile(fixture.statePath, "utf8")).toBe(receipt)
    expect(fixture.installs).toEqual([])
    expect(fixture.restarts).toEqual([])
  })

  it.each(pendingReceipts)(
    "installs a newer latest when all pending services are inactive ($pendingServices)",
    async ({ pendingServices }) => {
      const fixture = await linuxUpgradeFixture("1.2.3", [], "1.2.4")
      await fixture.seedReceipt({ version: "1.2.3", fromVersion: "1.2.2", pendingServices })
      const result = await fixture.run()
      expect(fixture.installs.map((args) => args.at(-1))).toEqual([`${packageName}@1.2.4`])
      expect(result).toMatchObject({
        upgraded: true,
        from_version: "1.2.3",
        installed_version: "1.2.4",
        resumed_after_restart: false,
        services_pending_restart: pendingServices,
      })
    },
  )

  it.each([
    { target: "1.2.3", latest: "1.2.4", installed: "1.2.3", installs: 1, restarts: 1 },
    { target: "latest", latest: "1.2.4", installed: "1.2.4", installs: 0, restarts: 1 },
    { target: "latest", latest: "1.2.3", installed: "1.2.4", installs: 0, restarts: 0 },
  ])(
    "checks disk before recovering a stale $target receipt with latest=$latest",
    async ({ target, latest, installed, installs, restarts }) => {
      const pendingServices = [workerUnit]
      const fixture = await linuxUpgradeFixture("1.2.4", pendingServices, latest)
      const { metadata, statePath } = fixture
      const receipt = await fixture.seedReceipt({
        version: "1.2.3",
        fromVersion: "1.2.2",
        pendingServices,
      })
      const restartedVersions: string[] = []
      const result = await fixture.run({ currentVersion: "1.2.3", target }, async () => {
        restartedVersions.push(JSON.parse(await readFile(metadata, "utf8")).version)
        return success()
      })
      const installedTargets = fixture.installs.map((args) => args.at(-1))
      expect(result).toMatchObject({
        installed_version: installed,
        requested_version: target,
        resumed_after_restart: false,
        services_pending_restart: restarts === 0 ? pendingServices : [],
      })
      expect(installedTargets).toEqual(installs === 0 ? [] : [`${packageName}@${installed}`])
      expect(restartedVersions).toEqual(restarts === 0 ? [] : [installed])
      expect(JSON.parse(await readFile(metadata, "utf8"))).toMatchObject({ version: installed })
      if (restarts === 0) expect(await readFile(statePath, "utf8")).toBe(receipt)
    },
  )

  it.each([
    ["npm", '"1.2.3"', ""],
    ["npm", '["1.2.3"]', ""],
    ["bun", '"1.2.3"', ""],
    ["pnpm", '"1.2.3"', "10.28.1"],
    ["pnpm", '"1.2.3"', "11.0.9"],
  ] as const)(
    "pins a newer latest version before installing with %s response %s version %s",
    async (manager, stdout, pnpmVersion) => {
      vi.stubEnv("COHALL_PNPM_GLOBAL_BIN_DIR", undefined)
      const { root, entrypoint, metadata } = await installation("1.2.3-rc.1", manager)
      const invocations: Array<string> = []
      const lookupDirectories: Array<string | undefined> = []
      const runner: CommandRunner = {
        run: async (command, arguments_, _timeout, _environment, cwd) => {
          const invocation = [command, ...arguments_].join(" ")
          invocations.push(invocation)
          if (command === "bun" && arguments_[1] === "ls")
            return {
              ...success(),
              stdout: `${join(root, ".bun", "install", "global")} node_modules (1 installed)\n└── @akshar5/cohall@1.2.3`,
            }
          if (command === "pnpm" && arguments_[0] === "root")
            return { ...success(), stdout: join(root, "pnpm", "global", "5", "node_modules") }
          if (command === "pnpm" && arguments_.includes("--version"))
            return { ...success(), stdout: pnpmVersion }
          if (arguments_[0] === "--version") {
            return { exitCode: 0, stdout: "1.2.15\n", stderr: "" }
          }
          if (arguments_.includes("view")) {
            lookupDirectories.push(cwd)
            return { exitCode: 0, stdout, stderr: "" }
          }
          if (command === manager) {
            if (arguments_[0] === "cache" || arguments_.includes("store")) return success()
            await writeFile(metadata, JSON.stringify({ name: "@akshar5/cohall", version: "1.2.3" }))
            return success()
          }
          return { exitCode: 3, stdout: "", stderr: "" }
        },
      }

      const result = await upgrade({
        currentVersion: "1.2.3-rc.1",
        target: "latest",
        restart: false,
        dryRun: false,
        entrypoint,
        statePath: join(root, "receipt.json"),
        runner,
        resolveExecutable,
      })

      expect(result).toMatchObject({ upgraded: true, installed_version: "1.2.3" })
      expect(lookupDirectories).toEqual([
        manager === "pnpm" ? join(root, "pnpm", "global", "5") : undefined,
      ])
      if (manager === "pnpm")
        expect(invocations).toContain(
          pnpmVersion === "10.28.1"
            ? "pnpm view @akshar5/cohall@latest version --json"
            : "pnpm view --ignore-workspace @akshar5/cohall@latest version --json",
        )
      const pinned = `${packageName}@1.2.3`
      const expectedInstall = {
        npm: `npm install --global --prefix ${root.replaceAll("\\", "/")} ${pinned}`,
        bun: `bun add --global ${pinned}`,
        pnpm: `pnpm add --global --global-dir ${join(root, "pnpm", "global")} ${pinned}`,
      }
      expect(invocations).toContain(expectedInstall[manager])
      expect(invocations.some((invocation) => /(?:install|add).*@latest$/.test(invocation))).toBe(
        false,
      )
    },
  )

  it("refreshes only the skills nobody edited, once the new version is installed", async () => {
    const { root, entrypoint, metadata } = await installation("1.2.3")
    standardSkills = ["claude"]
    onTestFinished(() => void (standardSkills = []))
    const invocations: Array<string> = []
    const runner: CommandRunner = {
      run: async (command, args) => {
        if (command === process.execPath) {
          const { version } = JSON.parse(await readFile(metadata, "utf8")) as { version: string }
          invocations.push(`${version} ${args.slice(1).join(" ")}`)
          throw new Error("A read-only skill folder must not fail the upgrade")
        }
        if (args[0] === "install")
          await writeFile(metadata, JSON.stringify({ name: "@akshar5/cohall", version: "1.2.4" }))
        return command === "npm" ? success("") : { exitCode: 3, stdout: "", stderr: "" }
      },
    }
    const result = await upgrade({
      currentVersion: "1.2.3",
      target: "1.2.4",
      restart: false,
      dryRun: false,
      entrypoint,
      statePath: join(root, "receipt.json"),
      runner,
      resolveExecutable,
    })
    expect(result.upgraded).toBe(true)
    expect(invocations).toEqual(["1.2.4 skill install claude --replace"])
  })

  it("does not hand off a supervised worker to a stale executable", async () => {
    const { root, entrypoint } = await installation("1.2.4")
    const runner: CommandRunner = {
      run: async (command, args) =>
        command === process.execPath && args[1] === "--version"
          ? success("1.2.3\n")
          : { exitCode: 3, stdout: "", stderr: "" },
    }
    await expect(
      upgrade({
        currentVersion: "1.2.3",
        target: "1.2.4",
        restart: true,
        dryRun: false,
        verifyEntrypoint: true,
        entrypoint,
        statePath: join(root, "receipt.json"),
        runner,
        resolveExecutable,
      }),
    ).rejects.toThrow("Keeping the worker running")
  })

  it.each([
    ["1.2.3", "1.2.5"],
    ["1.2.5", "1.2.3"],
  ])(
    "guards a delegated latest operation with running %s and installed %s",
    async (running, installed) => {
      const { root, entrypoint } = await installation(installed)
      const invocations: Array<string> = []
      const runner: CommandRunner = {
        run: async (command, arguments_) => {
          invocations.push([command, ...arguments_].join(" "))
          return arguments_[0] === "view"
            ? { exitCode: 0, stdout: '"1.2.4"', stderr: "" }
            : { exitCode: 3, stdout: "", stderr: "" }
        },
      }
      const operation = DeviceOperation.make({
        id: OperationId.make("66666666-6666-4666-8666-666666666666"),
        kind: "upgrade",
        status: "assigned",
        targetDeviceId: DeviceId.make("11111111-1111-4111-8111-111111111111"),
        requestedVersion: "latest",
        restart: true,
        createdAt: now(),
        updatedAt: now(),
      })

      const { result, exitAfterAck } = await performDeviceOperation(operation, running, {
        exitOnUpgrade: true,
        runUpgrade: (options) =>
          upgrade({
            ...options,
            entrypoint,
            statePath: join(root, "receipt.json"),
            runner,
            resolveExecutable,
          }),
      })

      expect(exitAfterAck).toBe(false)
      expect(JSON.parse(result)).toMatchObject({
        installed_version: installed,
        requested_version: "latest",
      })
      expect(invocations.some((invocation) => invocation.startsWith("npm install"))).toBe(false)
    },
  )

  it.each(["npm", "bun"] as const)(
    "allows an exact %s version rollback without a latest lookup",
    async (manager) => {
      const { root, entrypoint, metadata } = await installation("1.2.5", manager)
      const invocations: Array<string> = []
      const runner: CommandRunner = {
        run: async (command, arguments_) => {
          invocations.push([command, ...arguments_].join(" "))
          if (command === "bun" && arguments_[1] === "ls")
            return {
              ...success(),
              stdout: `${join(root, ".bun", "install", "global")} node_modules (1 installed)`,
            }
          if (command !== manager) return { exitCode: 3, stdout: "", stderr: "" }
          if (arguments_.includes("view") || arguments_[0] === "--version") {
            throw new Error("Exact versions must not look up latest or check the manager version")
          }
          if (arguments_[0] === "cache") return success()
          await writeFile(metadata, JSON.stringify({ name: "@akshar5/cohall", version: "1.2.3" }))
          return success()
        },
      }

      await expect(
        upgrade({
          currentVersion: "1.2.5",
          target: "1.2.3",
          restart: false,
          dryRun: false,
          entrypoint,
          statePath: join(root, "receipt.json"),
          runner,
          resolveExecutable,
        }),
      ).resolves.toMatchObject({ installed_version: "1.2.3", requested_version: "1.2.3" })
      expect(invocations.some((invocation) => invocation.includes(" view "))).toBe(false)
    },
  )

  it.each(["npm", "pnpm"] as const)(
    "keeps Cohall installed when %s cannot finish downloading the new version",
    async (manager) => {
      const { root, entrypoint, metadata } = await installation("1.2.3", manager)
      const invocations: Array<string> = []
      const runner: CommandRunner = {
        run: async (command, arguments_) => {
          invocations.push([command, ...arguments_].join(" "))
          if (command === "pnpm" && arguments_[0] === "root")
            return success(join(root, "pnpm", "global", "5", "node_modules"))
          if (command !== manager) return { ...success(), exitCode: 3 }
          // Both managers remove the installed package before they download its replacement.
          if (arguments_[0] === "install" || arguments_[0] === "add")
            await rm(dirname(dirname(entrypoint)), { recursive: true })
          return { ...success(), exitCode: -1, error: "Command timed out" }
        },
      }

      await expect(
        upgrade({
          currentVersion: "1.2.3",
          target: "1.2.4",
          restart: true,
          dryRun: false,
          platform: "linux",
          entrypoint,
          statePath: join(root, "receipt.json"),
          runner,
          resolveExecutable,
        }),
      ).rejects.toThrow("Command timed out")
      expect(invocations.at(-1)).toContain("@akshar5/cohall@1.2.4")
      expect(JSON.parse(await readFile(metadata, "utf8"))).toMatchObject({ version: "1.2.3" })
    },
  )

  it.each(["1.2.14", "1.2.15-rc.1"])(
    "refuses a latest lookup on unsupported Bun %s",
    async (bunVersion) => {
      const { root, entrypoint } = await installation("1.2.3", "bun")
      const invocations: Array<string> = []
      const runner: CommandRunner = {
        run: async (command, arguments_) => {
          invocations.push([command, ...arguments_].join(" "))
          if (command === "bun" && arguments_[1] === "ls")
            return {
              ...success(),
              stdout: `${join(root, ".bun", "install", "global")} node_modules (1 installed)`,
            }
          return command === "bun" && arguments_[0] === "--version"
            ? { exitCode: 0, stdout: bunVersion, stderr: "" }
            : { exitCode: 3, stdout: "", stderr: "" }
        },
      }

      await expect(
        upgrade({
          currentVersion: "1.2.3",
          restart: true,
          dryRun: false,
          entrypoint,
          statePath: join(root, "receipt.json"),
          runner,
          resolveExecutable,
        }),
      ).rejects.toThrow("Latest upgrades require Bun 1.2.15 or newer")
      expect(invocations.filter((invocation) => invocation.startsWith("bun "))).toEqual([
        "bun pm ls --global",
        "bun --version",
      ])
    },
  )

  it("resolves latest through npm's custom global registry configuration", async () => {
    const { root, entrypoint } = await installation("99.0.0")
    const requests: Array<string> = []
    const registry = createServer((request, response) => {
      requests.push(request.url ?? "")
      response.setHeader("content-type", "application/json")
      response.end(
        JSON.stringify({
          name: "@akshar5/cohall",
          "dist-tags": { latest: "1.2.3" },
          versions: { "1.2.3": { name: "@akshar5/cohall", version: "1.2.3" } },
        }),
      )
    })
    registry.listen(0, "127.0.0.1")
    await once(registry, "listening")
    const address = registry.address()
    if (address === null || typeof address === "string")
      throw new Error("Registry did not bind a port")
    const registryUrl = `http://127.0.0.1:${address.port}/`
    await mkdir(join(root, "etc"))
    await writeFile(
      join(root, "etc", "npmrc"),
      `registry=${registryUrl}\n@akshar5:registry=${registryUrl}\n`,
    )
    const userConfig = join(root, "user-npmrc")
    await writeFile(userConfig, "")
    // npx exports its own globalconfig, overriding the test installation's etc/npmrc.
    const env = {
      ...Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !/^npm_config_/i.test(key)),
      ),
      npm_config_userconfig: userConfig,
      npm_config_cache: join(root, "cache"),
      npm_config_update_notifier: "false",
      npm_config_fetch_retries: "0",
      NO_PROXY: "127.0.0.1",
      no_proxy: "127.0.0.1",
    }
    const runner: CommandRunner = {
      run: async (command, arguments_) => {
        if (command !== "npm") return { exitCode: 3, stdout: "", stderr: "" }
        if (arguments_[0] !== "view") throw new Error("This test must never install a package")
        const result = await execa(command, arguments_, {
          cwd: root,
          env,
          extendEnv: false,
          reject: false,
        })
        return { exitCode: result.exitCode ?? 1, stdout: result.stdout, stderr: result.stderr }
      },
    }

    try {
      await expect(
        upgrade({
          currentVersion: "99.0.0",
          restart: false,
          dryRun: false,
          entrypoint,
          statePath: join(root, "receipt.json"),
          runner,
          resolveExecutable,
        }),
      ).resolves.toMatchObject({ installed_version: "99.0.0", upgraded: false })
      expect(requests.map((path) => decodeURIComponent(path))).toContain("/@akshar5/cohall")
    } finally {
      await new Promise<void>((resolve, reject) =>
        registry.close((error) => (error === undefined ? resolve() : reject(error))),
      )
    }
  })

  it("refuses latest when a stale process cannot verify the installed version", async () => {
    const { root, entrypoint, metadata } = await installation("1.2.5")
    await rm(metadata)
    const invocations: Array<string> = []
    const runner: CommandRunner = {
      run: async (command, arguments_) => {
        invocations.push([command, ...arguments_].join(" "))
        return arguments_[0] === "view"
          ? { exitCode: 0, stdout: '"1.2.4"', stderr: "" }
          : { exitCode: 3, stdout: "", stderr: "" }
      },
    }

    await expect(
      upgrade({
        currentVersion: "1.2.3",
        restart: false,
        dryRun: false,
        entrypoint,
        statePath: join(root, "receipt.json"),
        runner,
        resolveExecutable,
      }),
    ).rejects.toThrow("Could not verify the installed version before upgrading latest")
    expect(invocations.some((invocation) => invocation.startsWith("npm install"))).toBe(false)
  })

  it.each(['"latest"', '"1.2.3-01"', "[]", '["1.2.3", "1.2.4"]', "[123]"])(
    "leaves the installation and recovery state intact when latest is invalid: %s",
    async (stdout) => {
      const { root, entrypoint, metadata } = await installation("1.2.3")
      const statePath = join(root, "receipt.json")
      const receipt = JSON.stringify({
        version: "1.2.2",
        fromVersion: "1.2.1",
        packageManager: "npm",
        pendingServices: [],
        restartedServices: [],
      })
      await writeFile(statePath, receipt)
      const invocations: Array<string> = []
      const runner: CommandRunner = {
        run: async (command, arguments_) => {
          invocations.push([command, ...arguments_].join(" "))
          return arguments_[0] === "view"
            ? { exitCode: 0, stdout, stderr: "" }
            : { exitCode: 3, stdout: "", stderr: "" }
        },
      }

      await expect(
        upgrade({
          currentVersion: "1.2.3",
          restart: true,
          dryRun: false,
          entrypoint,
          statePath,
          runner,
          resolveExecutable,
        }),
      ).rejects.toThrow("Could not resolve @akshar5/cohall@latest")
      expect(invocations.some((invocation) => invocation.includes(" install "))).toBe(false)
      expect(JSON.parse(await readFile(metadata, "utf8"))).toMatchObject({ version: "1.2.3" })
      expect(await readFile(statePath, "utf8")).toBe(receipt)
    },
  )
})

describe("package installation", () => {
  it.skipIf(process.platform === "win32")(
    "skips directories when resolving trusted executables",
    async () => {
      const root = await trustedTemporaryDirectory()
      const first = join(root, "first")
      const second = join(root, "second")
      await Promise.all([
        mkdir(join(first, "npm"), { recursive: true }),
        mkdir(second, { mode: 0o700 }),
      ])
      await writeFile(join(second, "npm"), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
      vi.stubEnv("PATH", `${first}:${second}`)
      await expect(trustedExecutable("npm")).resolves.toBe(join(second, "npm"))
      await expect(trustedExecutable(join(first, "npm"))).rejects.toThrow("Could not find")
    },
  )

  it.each([
    ["/lib", "/", "linux"],
    ["C:", "C:/", "win32"],
  ] as const)("preserves npm root prefixes for %s", (root, prefix, platform) => {
    expect(
      packageInstallation(
        `${root}/node_modules/@akshar5/cohall/bin/cohall.js`,
        undefined,
        platform,
      ),
    ).toMatchObject({
      manager: "npm",
      prefix,
    })
  })

  const platforms = [
    { platform: "linux", name: "Linux" },
    { platform: "win32", name: "Windows" },
  ] as const
  it.each([
    { platform: "linux" as const, name: "Linux", localRoot: "project" },
    { platform: "linux" as const, name: "Linux", localRoot: "project/lib" },
    { platform: "win32" as const, name: "Windows", localRoot: "project" },
  ])(
    "rejects local npm at $localRoot on $name before changing an installation or service",
    async ({ platform, localRoot }) => {
      const root = await temporaryDirectory()
      const entrypoint = join(root, localRoot, "node_modules", packageName, "bin", "cohall.js")
      await mkdir(dirname(entrypoint), { recursive: true })
      await writeFile(entrypoint, "")
      await writeFile(
        join(dirname(dirname(entrypoint)), "package.json"),
        JSON.stringify({ name: packageName, version: "1.2.3" }),
      )
      const commands: Array<ReadonlyArray<string>> = []
      const runner: CommandRunner = {
        run: async (command, args) => {
          commands.push([command, ...args])
          return { exitCode: 1, stdout: "", stderr: "not installed" }
        },
      }
      const options = { entrypoint, platform, runner, resolveExecutable }
      await expect(
        upgrade({
          ...options,
          currentVersion: "1.2.3",
          target: "1.2.4",
          restart: true,
          dryRun: false,
          statePath: join(root, "receipt.json"),
        }),
      ).rejects.toThrow("verified global")
      await expect(installDeviceService({ ...options, home: root })).rejects.toThrow(
        "verified global",
      )
      expect(commands).toEqual([
        ["bun", "pm", "ls", "--global"],
        ["bun", "pm", "ls", "--global"],
      ])
    },
  )

  it.each(platforms)("preserves a verified custom npm prefix on $name", async ({ platform }) => {
    const root = await temporaryDirectory()
    const prefix = join(root, "custom global tools", "lib")
    const entrypoint = join(
      prefix,
      ...(platform === "win32" ? [] : ["lib"]),
      "node_modules",
      packageName,
      "bin",
      "cohall.js",
    )
    await mkdir(dirname(entrypoint), { recursive: true })
    await writeFile(entrypoint, "")
    const metadata = join(dirname(dirname(entrypoint)), "package.json")
    await writeFile(metadata, JSON.stringify({ name: packageName, version: "1.2.3" }))
    await npmGlobalCommand(entrypoint, platform)
    const commands: Array<ReadonlyArray<string>> = []
    await expect(
      upgrade({
        currentVersion: "1.2.3",
        target: "1.2.4",
        restart: false,
        dryRun: false,
        platform,
        entrypoint,
        statePath: join(root, "receipt.json"),
        resolveExecutable,
        runner: {
          run: async (command, args) => {
            commands.push([command, ...args])
            if (command !== "npm") return { ...success(), exitCode: 3 }
            if (args[0] === "cache") return success()
            await writeFile(metadata, JSON.stringify({ name: packageName, version: "1.2.4" }))
            return success()
          },
        },
      }),
    ).resolves.toMatchObject({ installed_version: "1.2.4", package_manager: "npm" })
    expect(commands.filter(([command]) => command === "npm")).toEqual([
      [
        "npm",
        "cache",
        "add",
        "--prefer-online",
        "--global",
        "--prefix",
        (await realpath(prefix)).replaceAll("\\", "/"),
        `${packageName}@1.2.4`,
      ],
      [
        "npm",
        "install",
        "--global",
        "--prefix",
        (await realpath(prefix)).replaceAll("\\", "/"),
        `${packageName}@1.2.4`,
      ],
    ])
    expect(commands.some(([command]) => command === "bun")).toBe(false)
  })

  it("does not overwrite a concurrent upgrade while waiting for the package", async () => {
    const { metadata, run } = await linuxUpgradeFixture("1.2.3")
    const commands: string[] = []
    await expect(
      run({
        target: "1.2.4",
        runner: {
          run: async (command, args) => {
            if (command !== "npm") return { ...success(), exitCode: 3 }
            commands.push(args.join(" "))
            await writeFile(metadata, JSON.stringify({ name: packageName, version: "1.2.5" }))
            return success()
          },
        },
      }),
    ).rejects.toThrow("version changed during download")
    expect(commands).toEqual([expect.stringMatching(/^cache add /)])
  })

  it("says which account can upgrade when npm may not replace the package", async () => {
    const { run } = await linuxUpgradeFixture("1.2.3")
    await expect(
      run({
        currentVersion: "1.2.3",
        target: "1.2.4",
        runner: {
          run: async (command, args) => {
            if (command !== "npm") return { ...success(), exitCode: 3 }
            if (args[0] !== "install") return success()
            return {
              ...success(),
              exitCode: 243,
              stderr:
                "npm error code EACCES\nnpm error syscall rename\nnpm error path /usr/lib/node_modules/@akshar5/cohall\nnpm error dest /usr/lib/node_modules/@akshar5/.cohall-x",
            }
          },
        },
      }),
    ).rejects.toThrow(
      "This account may not change /usr/lib/node_modules/@akshar5/cohall. Cohall 1.2.3 is still installed. Upgrade as the account that installed Cohall, or with sudo if that was root.",
    )
  })

  it.each([packageName, "another-package"])(
    "reports a missing npm version of %s without retrying or installing",
    async (name) => {
      const { run } = await linuxUpgradeFixture("1.2.3")
      const commands: string[] = []
      const detail = `No matching version found for ${name}@1.2.4.`
      await expect(
        run({
          currentVersion: "1.2.2",
          target: "1.2.4",
          runner: {
            run: async (command, args) => {
              if (command !== "npm") return { ...success(), exitCode: 3 }
              commands.push(args.join(" "))
              return {
                ...success(),
                exitCode: 1,
                stderr: [
                  "npm warn deprecated package\n".repeat(800),
                  `npm error code ETARGET\nnpm error notarget ${detail}`,
                  name === packageName ? "npm verbose log\n".repeat(1200) : "",
                ].join("\n"),
              }
            },
          },
        }),
      ).rejects.toThrow(
        name === packageName
          ? "npm could not find Cohall 1.2.4. Cohall 1.2.3 is still installed. Check the version or try again in a few minutes if it was just published."
          : detail,
      )
      expect(commands).toEqual([expect.stringMatching(/^cache add /)])
    },
  )

  it.each(["recovers after five minutes", "stays unavailable", "denies access"] as const)(
    "only retries the pinned download when the registry %s",
    async (outcome) => {
      const { root, entrypoint, metadata } = await installation("1.2.3", "npm", "linux")
      const commands: string[] = []
      const onDownloadRetry = vi.fn()
      vi.useFakeTimers({ toFake: ["setTimeout", "Date"] })
      try {
        const startedAt = Date.now()
        const operation = upgrade({
          currentVersion: "1.2.2",
          target: "1.2.4",
          onDownloadRetry,
          restart: true,
          dryRun: false,
          platform: "linux",
          uid: 1000,
          entrypoint,
          statePath: join(root, "receipt.json"),
          resolveExecutable,
          runner: {
            run: async (command, args) => {
              if (command !== "npm") return { ...success(), exitCode: 3 }
              commands.push(`${args[0]} ${args.at(-1)}`)
              if (args[0] === "install") {
                await writeFile(metadata, JSON.stringify({ name: packageName, version: "1.2.4" }))
                return success()
              }
              if (outcome === "recovers after five minutes" && Date.now() - startedAt >= 320_000) {
                return success()
              }
              const status = outcome === "denies access" ? "403 Forbidden" : "404 Not Found"
              return {
                ...success(),
                exitCode: 1,
                stderr: [
                  "npm warn deprecated dependency\n".repeat(700),
                  `npm error ${status} - GET https://registry.npmjs.org/@akshar5/cohall/-/cohall-1.2.4.tgz`,
                  outcome === "recovers after five minutes" ? "npm verbose log\n".repeat(1200) : "",
                ].join("\n"),
              }
            },
          },
        })
        if (outcome === "denies access") {
          await expect(operation).rejects.toThrow("403 Forbidden")
          expect(onDownloadRetry).not.toHaveBeenCalled()
          expect(commands).toHaveLength(1)
          return
        }
        await vi.waitFor(() => expect(onDownloadRetry).toHaveBeenCalledWith("1.2.4", 5_000))
        await vi.runAllTimersAsync()
        expect(Date.now() - startedAt).toBeLessThanOrEqual(360_000)
        const download = "cache @akshar5/cohall@1.2.4"
        expect(onDownloadRetry).toHaveBeenCalledTimes(
          commands.filter((c) => c === download).length - 1,
        )
        if (outcome === "recovers after five minutes") {
          await expect(operation).resolves.toMatchObject({ installed_version: "1.2.4" })
          expect(commands.at(-1)).toBe("install @akshar5/cohall@1.2.4")
          expect(new Set(commands.slice(0, -1))).toEqual(new Set([download]))
          return
        }
        await expect(operation).rejects.toThrow(
          "Cohall 1.2.4 is not downloadable yet. Cohall 1.2.3 is still installed. Try again in a few minutes.",
        )
        expect(new Set(commands)).toEqual(new Set([download]))
      } finally {
        vi.useRealTimers()
      }
    },
  )

  it.each(platforms)(
    "rejects an npm global command pointing to another installation on $name",
    async ({ platform }) => {
      const root = await temporaryDirectory()
      const entrypoint = join(
        root,
        ...(platform === "win32" ? [] : ["lib"]),
        "node_modules",
        packageName,
        "bin",
        "cohall.js",
      )
      await mkdir(dirname(entrypoint), { recursive: true })
      await writeFile(entrypoint, "")
      if (platform === "win32") {
        await writeFile(join(root, "cohall.cmd"), '@node "%dp0%\\other\\cohall.js" %*\r\n')
      } else {
        const other = join(root, "other.js")
        await writeFile(other, "")
        await mkdir(join(root, "bin"))
        await symlink(other, join(root, "bin", "cohall"), "file")
      }
      await expect(
        resolvePackageInstallation(entrypoint, {
          platform,
          resolveExecutable: async () => {
            throw new Error("Could not find manager on PATH")
          },
        }),
      ).rejects.toThrow("verified global")
    },
  )

  it.each([
    { version: "1.2.15 and 1.3.13", count: "1" },
    { version: "1.4.1", count: "1 installed" },
  ])("identifies custom Bun $version globals and pins the install root", async ({ count }) => {
    const root = await temporaryDirectory()
    const global = join(root, "custom Bun packages")
    const entrypoint = join(global, "node_modules", packageName, "bin", "cohall.js")
    await mkdir(dirname(entrypoint), { recursive: true })
    await writeFile(entrypoint, "")
    const metadata = join(dirname(dirname(entrypoint)), "package.json")
    await writeFile(metadata, JSON.stringify({ name: packageName, version: "1.2.3" }))
    const invocations: Array<{
      command: string
      args: ReadonlyArray<string>
      environment?: Readonly<Record<string, string>>
    }> = []
    const runner: CommandRunner = {
      run: async (command, args, _timeout, environment) => {
        invocations.push({ command, args, ...(environment === undefined ? {} : { environment }) })
        if (command === "bun" && args[1] === "ls")
          return {
            ...success(),
            stdout: `${global} node_modules (${count})\n\u001b[0m└── @akshar5/cohall@1.2.3\u001b[0m\n`,
          }
        if (command === "bun" && args[0] === "add") {
          expect(environment).toEqual({ BUN_INSTALL_GLOBAL_DIR: global })
          await writeFile(metadata, JSON.stringify({ name: packageName, version: "1.2.4" }))
          return success()
        }
        return { ...success(), exitCode: 3 }
      },
    }
    await expect(
      upgrade({
        currentVersion: "1.2.3",
        target: "1.2.4",
        restart: false,
        dryRun: false,
        entrypoint,
        statePath: join(root, "receipt.json"),
        runner,
        resolveExecutable,
      }),
    ).resolves.toMatchObject({ package_manager: "bun", installed_version: "1.2.4" })
    expect(invocations.filter(({ args }) => args[0] === "add")).toEqual([
      {
        command: "bun",
        args: ["add", "--global", `${packageName}@1.2.4`],
        environment: { BUN_INSTALL_GLOBAL_DIR: global },
      },
    ])
    expect(invocations.some(({ command }) => command === "npm")).toBe(false)
  })

  it("upgrades a Bun installation from a service that lacks the shell's Bun variables", async () => {
    const home = join(await temporaryDirectory(), "custom Bun home")
    const packageDirectory = join(home, "install", "global", "node_modules", packageName)
    const entrypoint = join(packageDirectory, "bin", "cohall.js")
    const metadata = join(packageDirectory, "package.json")
    await mkdir(dirname(entrypoint), { recursive: true })
    await writeFile(entrypoint, "")
    await writeFile(metadata, JSON.stringify({ name: packageName, version: "1.2.3" }))
    // Without BUN_INSTALL, Bun looks in the user's cache or home directory.
    const runner: CommandRunner = {
      run: async (_command, args, _timeout, environment) => {
        const selected = environment?.BUN_INSTALL ?? "/home/user/.cache/.bun"
        if (args[1] === "ls")
          return {
            ...success(),
            stdout: `${join(selected, "install", "global")} node_modules (1 installed)\n`,
          }
        if (args[0] !== "add") return { ...success(), exitCode: 3 }
        await writeFile(
          join(selected, "install", "global", "node_modules", packageName, "package.json"),
          JSON.stringify({ name: packageName, version: "1.2.4" }),
        )
        return success()
      },
    }
    await expect(
      upgrade({
        currentVersion: "1.2.3",
        target: "1.2.4",
        restart: false,
        dryRun: false,
        entrypoint,
        statePath: join(home, "receipt.json"),
        runner,
        resolveExecutable,
      }),
    ).resolves.toMatchObject({ package_manager: "bun", installed_version: "1.2.4" })
  })

  it("rejects a Bun installation when the selected manager reports a different global root", async () => {
    const root = await temporaryDirectory()
    const entrypoint = join(
      root,
      "selected",
      ".bun",
      "install",
      "global",
      "node_modules",
      packageName,
      "bin",
      "cohall.js",
    )
    const other = join(root, "other")
    await mkdir(dirname(entrypoint), { recursive: true })
    await writeFile(entrypoint, "")
    const runner: CommandRunner = {
      run: async () => ({ ...success(), stdout: `${other} node_modules (1 installed)` }),
    }
    await expect(
      resolvePackageInstallation(entrypoint, { runner, resolveExecutable }),
    ).rejects.toThrow("verified global")
  })

  it.skipIf(process.platform === "win32")(
    "preserves a selected manager symlink while validating both path ancestries",
    async () => {
      const root = await trustedTemporaryDirectory()
      const safe = join(root, "safe")
      const unsafe = join(root, "unsafe")
      await mkdir(safe, { mode: 0o700 })
      await mkdir(unsafe, { mode: 0o700 })
      const target = join(safe, "pnpm")
      const replacement = join(safe, "pnpm-next")
      for (const path of [target, replacement])
        await writeFile(path, "#!/bin/sh\nexit 0\n", { mode: 0o755 })
      const shim = join(root, "pnpm")
      await symlink(target, shim)
      await expect(trustedExecutable(shim, { preserveSymlink: true })).resolves.toBe(shim)
      await rm(shim)
      await symlink(replacement, shim)
      await expect(trustedExecutable(shim, { preserveSymlink: true })).resolves.toBe(shim)
      const unsafeShim = join(unsafe, "pnpm")
      await symlink(target, unsafeShim)
      await chmod(unsafe, 0o777)
      await expect(trustedExecutable(unsafeShim, { preserveSymlink: true })).rejects.toThrow(
        "group- or world-writable",
      )
    },
  )

  it.skipIf(process.platform === "win32")(
    "upgrades through an npm link to a launcher that dispatches on its command name",
    async () => {
      const root = await trustedTemporaryDirectory()
      const entrypoint = join(root, "lib", "node_modules", packageName, "bin", "cohall.js")
      const metadata = join(dirname(dirname(entrypoint)), "package.json")
      const commands = join(root, "commands")
      const launcher = join(root, "snap")
      await mkdir(dirname(entrypoint), { recursive: true })
      await mkdir(commands, { mode: 0o700 })
      await writeFile(entrypoint, "")
      await npmGlobalCommand(entrypoint)
      await writeFile(metadata, JSON.stringify({ name: packageName, version: "1.2.2" }))
      await writeFile(
        launcher,
        `#!/bin/sh
[ "\${0##*/}" = npm ] || { echo "unknown command $1" >&2; exit 64; }
case "$1" in
  view) echo '"1.2.3"' ;;
  install) echo '{"name":"${packageName}","version":"1.2.3"}' > '${metadata}' ;;
esac
`,
        { mode: 0o755 },
      )
      await symlink(launcher, join(commands, "node.npm"))
      await symlink("node.npm", join(commands, "npm"))
      vi.stubEnv("PATH", `${commands}:/usr/bin:/bin`)

      await expect(
        upgrade({
          currentVersion: "1.2.2",
          restart: false,
          dryRun: false,
          entrypoint,
          platform: "freebsd",
          statePath: join(root, "receipt.json"),
        }),
      ).resolves.toMatchObject({ upgraded: true, installed_version: "1.2.3" })
    },
  )

  it.skipIf(process.platform === "win32")(
    "uses a trusted PATH candidate when an earlier installation is unsafe",
    async () => {
      const root = await trustedTemporaryDirectory()
      const unsafe = join(root, "unsafe")
      const safe = join(root, "safe")
      for (const directory of [unsafe, safe]) {
        await mkdir(directory, { mode: 0o700 })
        await writeFile(join(directory, "npm"), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
      }
      await chmod(unsafe, 0o777)
      vi.stubEnv("PATH", `${unsafe}:${safe}`)

      await expect(trustedExecutable("npm")).resolves.toBe(join(safe, "npm"))
      await expect(trustedExecutable(join(unsafe, "npm"))).rejects.toThrow(
        "group- or world-writable",
      )
      await chmod(safe, 0o777)
      await expect(trustedExecutable("npm")).rejects.toThrow("group- or world-writable")
    },
  )

  it.skipIf(process.platform === "win32")(
    "rejects a package manager in a directory writable by a secondary group",
    async ({ skip }) => {
      const { uid, gid } = userInfo()
      // Linux user services can report unmapped host groups as 65534.
      const secondary = process.getgroups?.().find((group) => group !== gid && group !== 65_534)
      if (secondary === undefined) return skip("No mapped secondary group")
      const directory = join(await temporaryDirectory(), "bin")
      const executable = join(directory, "npm")
      await mkdir(directory)
      await writeFile(executable, "#!/bin/sh\nexit 0\n", { mode: 0o755 })
      await chown(directory, uid, secondary)
      await chmod(directory, 0o775)
      await expect(trustedExecutable(executable)).rejects.toThrow(
        `group- or world-writable path ${directory}`,
      )
    },
  )

  const ownGroup = process.platform !== "linux" ? undefined : groupOfCurrentUser()
  it.skipIf(ownGroup === undefined)(
    "uses package managers installed with Ubuntu's default umask",
    async () => {
      const root = await trustedTemporaryDirectory()
      const executable = join(root, "npm")
      await writeFile(executable, "#!/bin/sh\nexit 0\n")
      const { uid, gid } = userInfo()
      await chown(root, uid, gid)
      await chown(executable, uid, gid)
      await chmod(root, 0o775)
      await chmod(executable, 0o775)

      await expect(trustedExecutable(executable)).resolves.toBe(executable)
    },
  )

  it("trusts a group only when nobody else belongs to it", () => {
    const user = "root:x:0:0::/root:/bin/sh\nada:x:1000:1000::/home/ada:/bin/sh\n"
    expect(isPrivateGroup(1000, 1000, user, "ada:x:1000:\n")).toBe(true)
    expect(isPrivateGroup(1000, 1000, user, "ada:x:1000:ada\n")).toBe(true)
    expect(isPrivateGroup(1000, 1000, user, "ada:x:1000:grace\n")).toBe(false)
    expect(isPrivateGroup(1000, 1000, user, "ada:x:1000:ada,grace\n")).toBe(false)
    expect(isPrivateGroup(1000, 1000, `${user}grace:x:1001:1000::/:\n`, "ada:x:1000:\n")).toBe(
      false,
    )
    expect(isPrivateGroup(1000, 27, user, "sudo:x:27:ada\n")).toBe(false)
    expect(isPrivateGroup(1000, 1000, user, "")).toBe(false)
    expect(isPrivateGroup(1000, 1000, "", "ada:x:1000:\n")).toBe(false)
  })

  it.each(["/opt/homebrew", "/usr/local"])(
    "trusts macOS Homebrew package managers in %s independently of the Cohall prefix",
    (root) => {
      const homebrew = {
        platform: "darwin" as const,
        canonical: `${root}/lib/node_modules/npm/bin/npm-cli.js`,
        path: `${root}/lib`,
        uid: 501,
        ownerUid: 501,
        ownerGid: 80,
      }

      for (const platform of ["linux", "darwin"] as const) {
        for (const uid of [undefined, 501, 502]) {
          for (const ownerGid of [20, 80]) {
            expect(isTrustedGroupWritablePath({ ...homebrew, platform, uid, ownerGid })).toBe(
              platform === "darwin" && uid === homebrew.ownerUid && ownerGid === 80,
            )
          }
        }
      }
      expect(
        isTrustedGroupWritablePath({
          ...homebrew,
          canonical: `${root}/..tools/npm`,
          path: `${root}/..tools`,
        }),
      ).toBe(true)
      for (const path of ["/", "/opt", "/usr", "/Users/user/.local", `${root}-other`]) {
        expect(isTrustedGroupWritablePath({ ...homebrew, path })).toBe(false)
        expect(isTrustedGroupWritablePath({ ...homebrew, canonical: `${path}/bin/npm` })).toBe(
          false,
        )
      }
      expect(
        isTrustedGroupWritablePath({
          ...homebrew,
          path: root === "/opt/homebrew" ? "/usr/local/lib" : "/opt/homebrew/lib",
        }),
      ).toBe(false)
    },
  )

  it("preserves a custom npm prefix", () => {
    const installation = packageInstallation(
      "/home/user/.local/lib/node_modules/@akshar5/cohall/bin/cohall.js",
      undefined,
      "linux",
    )

    expect(installation).toEqual({
      manager: "npm",
      prefix: "/home/user/.local",
      entrypoint: "/home/user/.local/lib/node_modules/@akshar5/cohall/bin/cohall.js",
    })
    expect(packageInstallCommand(installation, "1.2.3")).toEqual({
      command: "npm",
      arguments: ["install", "--global", "--prefix", "/home/user/.local", "@akshar5/cohall@1.2.3"],
    })
  })

  it("recognizes Bun and pnpm global installs", () => {
    expect(
      packageInstallation(
        "/home/user/.bun/install/global/node_modules/@akshar5/cohall/bin/cohall.js",
      ).manager,
    ).toBe("bun")
    expect(
      packageInstallation(
        "/home/user/.local/share/pnpm/global/5/node_modules/@akshar5/cohall/bin/cohall.js",
      ).manager,
    ).toBe("pnpm")
  })

  it("refuses temporary package runners and source checkouts", () => {
    expect(() =>
      packageInstallation("/home/user/.npm/_npx/123/node_modules/@akshar5/cohall/bin/cohall.js"),
    ).toThrow("before using cohall upgrade or cohall service install")
    expect(() => packageInstallation("/work/cohall/bin/cohall.js")).toThrow(
      "device services require a global",
    )
    expect(() =>
      packageInstallation(
        "/home/user/.local/share/pnpm/store/v11/links/package/node_modules/@akshar5/cohall/bin/cohall.js",
        "/home/user/.local/share/pnpm/dlx/cache/node_modules/@akshar5/cohall/bin/cohall.js",
      ),
    ).toThrow("temporary package-runner cache")
  })
})

describe("Windows service upgrades", () => {
  const fixture = async (manager: "npm" | "pnpm" = "npm") => {
    const root = await temporaryDirectory()
    const entrypoint = join(
      root,
      manager === "pnpm" ? "pnpm/global/5" : "current ' & é",
      "node_modules/@akshar5/cohall/bin/cohall.js",
    )
    const other = join(root, "other", "node_modules/@akshar5/cohall/bin/cohall.js")
    const metadata = join(dirname(dirname(entrypoint)), "package.json")
    for (const path of [entrypoint, other]) {
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, "")
      await writeFile(
        join(dirname(dirname(path)), "package.json"),
        JSON.stringify({ name: "@akshar5/cohall", version: "1.2.3" }),
      )
    }
    if (manager === "npm") await npmGlobalCommand(entrypoint, "win32")
    const action = (path: string) => ({
      Execute: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      Arguments: `-NoLogo -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(
        `$ErrorActionPreference = 'Stop'\r\n$env:COHALL_CONFIG = 'C:\\chosen config.json'\r\n${manager === "pnpm" ? "$env:PNPM_HOME = 'C:\\custom tools'\r\n$env:PATH = 'C:\\custom tools\\bin;C:\\custom tools' + ';' + $env:PATH\r\n" : ""}$env:PATH = 'C:\\Program Files\\nodejs' + ';' + $env:PATH\r\n& 'C:\\Program Files\\nodejs\\node.exe' '${path.replaceAll("'", "''")}' device\r\nexit $LASTEXITCODE\r\n`,
        "utf16le",
      ).toString("base64")}`,
    })
    const invocations: Array<{ command: string; arguments: ReadonlyArray<string> }> = []
    const statePath = join(root, "receipt.json")
    const run = (definition: unknown, currentVersion = "1.2.3") =>
      upgrade({
        currentVersion,
        target: "1.2.4",
        restart: true,
        dryRun: false,
        platform: "win32",
        entrypoint,
        statePath,
        resolveExecutable: async (command) => command,
        runner: {
          run: async (command, arguments_) => {
            invocations.push({ command, arguments: arguments_ })
            if (command === "pnpm" && arguments_[0] === "root")
              return { ...success(), stdout: join(root, "pnpm", "global", "5", "node_modules") }
            if (arguments_.some((argument) => argument.includes("ConvertTo-Json"))) {
              return { exitCode: 0, stdout: JSON.stringify(definition), stderr: "" }
            }
            if (command === manager) {
              if (arguments_[0] === "cache" || arguments_.includes("store")) return success()
              await writeFile(
                metadata,
                JSON.stringify({ name: "@akshar5/cohall", version: "1.2.4" }),
              )
            }
            return success()
          },
        },
      })
    return { entrypoint, other, metadata, statePath, action, invocations, run }
  }

  it("upgrades a Windows pnpm task with its saved global home", async () => {
    const { entrypoint, action, run } = await fixture("pnpm")
    await expect(run(action(entrypoint))).resolves.toMatchObject({
      installed_version: "1.2.4",
      package_manager: "pnpm",
      services_restarted: ["scheduled-task:Cohall Device"],
    })
  })

  it("upgrades and restarts a Windows task using the same installation", async () => {
    const { entrypoint, action, invocations, run } = await fixture()
    await expect(run(action(entrypoint))).resolves.toMatchObject({
      installed_version: "1.2.4",
      services_restarted: ["scheduled-task:Cohall Device"],
    })
    expect(invocations.at(-1)).toEqual(restartScheduledTask)
    const inspection = invocations.findIndex(({ arguments: arguments_ }) =>
      arguments_.some((argument) => argument.includes("ConvertTo-Json")),
    )
    expect(inspection).toBeGreaterThanOrEqual(0)
    expect(inspection).toBeLessThan(invocations.findIndex(({ command }) => command === "npm"))
  })

  it.runIf(process.platform === "win32")(
    "accepts a Windows worker exiting during restart but reports a live worker that cannot stop",
    async () => {
      const worker = join(await temporaryDirectory(), "cohall.js")
      await writeFile(worker, "setTimeout(() => {}, 60000)")
      const restart = (when: "before-lookup" | "during-stop" | "still-running") =>
        execa(
          restartScheduledTask.command,
          [
            ...restartScheduledTask.arguments.slice(0, -1),
            `
class SchedulerFixture {
  [void] Connect() {}
  [object] GetFolder([string]$path) { return $this }
  [object] GetTask([string]$name) { return $this }
  [object[]] GetInstances([int]$flags) { return @(@{ EnginePID = $global:PID }) }
}
function New-Object { [SchedulerFixture]::new() }
function Stop-ScheduledTask {
  if ($env:EXIT_PHASE -eq 'before-lookup') { $child.Kill(); $child.WaitForExit() }
}
function Get-ScheduledTask { @{ State = 'Ready' } }
function Start-ScheduledTask { 'replacement started' }
function Stop-Process {
  param($InputObject, [switch]$Force)
  if ($InputObject.Id -ne $child.Id) { throw 'Unexpected process' }
  'stop attempted'
  if ($env:EXIT_PHASE -eq 'during-stop') { $child.Kill() }
  throw 'Cannot stop worker'
}
$child = Start-Process -FilePath $env:NODE_EXE -ArgumentList ('"' + $env:WORKER + '" device') -PassThru
try {
${restartScheduledTask.arguments.at(-1)}
} finally {
  if (!$child.HasExited) { $child.Kill(); $child.WaitForExit() }
}`,
          ],
          { reject: false, env: { NODE_EXE: process.execPath, WORKER: worker, EXIT_PHASE: when } },
        )
      expect(await restart("before-lookup")).toMatchObject({
        exitCode: 0,
        stdout: "replacement started",
      })
      expect(await restart("during-stop")).toMatchObject({
        exitCode: 0,
        stdout: expect.stringMatching(/^replacement started\r?\nstop attempted$/),
      })
      expect(await restart("still-running")).toMatchObject({
        exitCode: 1,
        stderr: expect.stringContaining("Cannot stop worker"),
      })
    },
    60_000,
  )

  it.each([
    "different installation",
    "unrecognized action",
    "multiple actions",
    "modified bootstrap",
    "non-Node runtime",
  ] as const)(
    "leaves files and services unchanged for a Windows task with %s",
    async (scenario) => {
      const { entrypoint, other, metadata, action, invocations, run } = await fixture()
      const current = action(entrypoint)
      const encoded = current.Arguments.split(" ").at(-1) ?? ""
      const bootstrap = Buffer.from(encoded, "base64").toString("utf16le")
      const definition =
        scenario === "different installation"
          ? action(other)
          : scenario === "unrecognized action"
            ? { Execute: "cohall.cmd", Arguments: "device" }
            : scenario === "multiple actions"
              ? [current, action(other)]
              : {
                  ...current,
                  Arguments: current.Arguments.replace(
                    encoded,
                    Buffer.from(
                      scenario === "modified bootstrap"
                        ? `exit 0\r\n${bootstrap}`
                        : bootstrap.replace("node.exe", "other-runner.exe"),
                      "utf16le",
                    ).toString("base64"),
                  ),
                }
      await expect(run(definition)).rejects.toThrow(
        scenario === "different installation" ? "uses" : "Could not determine the executable",
      )
      expect(
        invocations.some(
          ({ command, arguments: arguments_ }) =>
            command === "npm" || arguments_ === restartScheduledTask.arguments,
        ),
      ).toBe(false)
      expect(JSON.parse(await readFile(metadata, "utf8"))).toMatchObject({ version: "1.2.3" })
    },
  )

  it.skipIf(process.platform !== "win32").each(["npm", "pnpm"] as const)(
    "accepts Windows %s task paths with different letter casing",
    async (manager) => {
      const { entrypoint, action, run } = await fixture(manager)
      await expect(run(action(entrypoint.toUpperCase()))).resolves.toMatchObject({
        installed_version: "1.2.4",
      })
    },
  )

  it.each(["different installation", "unrecognized action"])(
    "preserves Windows restart recovery when the task uses a %s",
    async (scenario) => {
      const { entrypoint, other, metadata, statePath, action, invocations, run } = await fixture()
      await writeFile(metadata, JSON.stringify({ name: "@akshar5/cohall", version: "1.2.4" }))
      const receipt = JSON.stringify({
        version: "1.2.4",
        fromVersion: "1.2.3",
        packageManager: "npm",
        pendingServices: ["scheduled-task:Cohall Device"],
        restartedServices: [],
      })
      await writeFile(statePath, receipt)
      const definition =
        scenario === "different installation"
          ? action(other)
          : { Execute: "cohall.cmd", Arguments: "device" }

      await expect(run(definition, "1.2.4")).rejects.toThrow(
        scenario === "different installation" ? "uses" : "Could not determine the executable",
      )
      expect(
        invocations.some(
          ({ command, arguments: arguments_ }) =>
            command === "npm" || arguments_ === restartScheduledTask.arguments,
        ),
      ).toBe(false)
      expect(await readFile(statePath, "utf8")).toBe(receipt)

      await expect(run(action(entrypoint), "1.2.4")).resolves.toMatchObject({
        installed_version: "1.2.4",
        services_restarted: ["scheduled-task:Cohall Device"],
        services_pending_restart: [],
      })
      await expect(readFile(statePath, "utf8")).rejects.toMatchObject({ code: "ENOENT" })
    },
  )
})

describe("managed service upgrades", () => {
  it("orders relay restarts before the device daemon", () => {
    expect(serviceCandidates("linux", 1000).map((service) => service.id)).toEqual([
      "systemd-user:cohall-relay.service",
      "systemd-system:cohall-relay.service",
      "systemd-user:cohall-device.service",
    ])
    expect(serviceCandidates("darwin", 501).map((service) => service.id)).toEqual([
      "launchd:com.cohall.relay",
      "launchd:com.cohall.device",
    ])
  })

  it.each(["1.2.2", "1.2.3"])(
    "restarts exactly the active services when upgrading from %s",
    async (currentVersion) => {
      const target = "1.2.3"
      for (let mask = 0; mask < 2 ** linuxServices.length; mask++) {
        const active = linuxServices.filter((_, index) => (mask & (1 << index)) !== 0)
        for (const delegated of [false, true]) {
          const { run, root, statePath, installs, restarts } = await linuxUpgradeFixture(
            currentVersion,
            active,
          )
          const result = await run({ target, delegated }, async (id) => {
            expect(JSON.parse(await readFile(statePath, "utf8"))).toMatchObject({
              restartingService: id,
            })
            return success()
          })
          expect(installs).toEqual(
            currentVersion === target
              ? []
              : [["install", "--global", "--prefix", root, `${packageName}@${target}`]],
          )
          expect(restarts).toEqual(active)
          expect(result).toMatchObject({
            installed_version: target,
            upgraded: currentVersion !== target,
            services_restarted: active,
          })
          const worker = "systemd-user:cohall-device.service"
          if (delegated && active.includes(worker)) {
            expect(JSON.parse(await readFile(statePath, "utf8"))).toMatchObject({
              restartingService: worker,
              pendingServices: [worker],
            })
          } else {
            await expect(readFile(statePath)).rejects.toMatchObject({ code: "ENOENT" })
          }
        }
      }
    },
  )

  it("restarts the relay launched through Node alongside a directly launched worker", async () => {
    const relay = "systemd-user:cohall-relay.service"
    const fixture = await linuxUpgradeFixture("1.2.3", [workerUnit])
    fixture.units.set(relay, `/usr/bin/node ; argv[]=/usr/bin/node ${fixture.entrypoint} relay`)
    await expect(fixture.run({ target: "1.2.4", dryRun: true })).resolves.toMatchObject({
      services_pending_restart: [relay, workerUnit],
    })
    await fixture.run({ target: "1.2.4" })
    expect(fixture.restarts).toEqual([relay, workerUnit])
  })

  it("leaves a Node wrapper alone when it only takes Cohall as an argument", async () => {
    const fixture = await linuxUpgradeFixture("1.2.3", [workerUnit])
    fixture.units.set(
      "systemd-user:cohall-relay.service",
      `/usr/bin/node ; argv[]=/usr/bin/node /other.js ${fixture.entrypoint} relay`,
    )
    await fixture.run({ target: "1.2.4" })
    expect(fixture.restarts).toEqual([workerUnit])
  })

  it.each(linuxServices)(
    "refuses to restart %s backed by a different installation",
    async (unit) => {
      const fixture = await linuxUpgradeFixture("1.2.3")
      const other = await installation("1.2.3", "npm", "linux")
      fixture.units.set(unit, other.entrypoint)
      await expect(fixture.run({ target: "1.2.3" })).rejects.toThrow("uses")
      expect(fixture.installs).toEqual([])
      expect(fixture.restarts).toEqual([])
    },
  )

  it.each(["readable", "unreadable"])(
    "upgrades a worker beside a system relay from another installation that is %s",
    async (access) => {
      const systemRelay = "systemd-system:cohall-relay.service"
      const fixture = await linuxUpgradeFixture("1.2.3", [workerUnit])
      const other = await installation("1.2.3", "npm", "linux")
      fixture.units.set(
        systemRelay,
        access === "readable" ? other.entrypoint : join(other.root, "missing", "cohall"),
      )
      await expect(fixture.run({ target: "1.2.4" })).resolves.toMatchObject({
        installed_version: "1.2.4",
        services_restarted: [workerUnit],
        services_pending_restart: [],
      })
      expect(fixture.restarts).toEqual([workerUnit])
      expect(JSON.parse(await readFile(other.metadata, "utf8"))).toMatchObject({ version: "1.2.3" })
    },
  )

  it.each([
    { first: "deferred", target: "1.2.4" },
    { first: "failed", target: "1.2.5" },
  ])(
    "keeps a $first worker restart separate from a relay upgrade to $target",
    async ({ first, target }) => {
      const relayUnit = "systemd-system:cohall-relay.service"
      const worker = await linuxUpgradeFixture("1.2.3", [workerUnit])
      const relay = await linuxUpgradeFixture("1.2.4", [relayUnit])
      worker.units.set(relayUnit, relay.entrypoint)
      relay.units.set(workerUnit, worker.entrypoint)
      const statePath = join(await temporaryDirectory(), "upgrade-restart.json")
      const workerOptions = { target: "1.2.4", statePath }
      if (first === "deferred") {
        await worker.run({ ...workerOptions, restart: false })
      } else {
        await expect(
          worker.run(workerOptions, () => ({
            ...success(),
            exitCode: 1,
            stderr: "failed restart",
          })),
        ).rejects.toThrow("failed restart")
      }
      const relayOptions = { target, statePath }
      await expect(relay.run({ ...relayOptions, restart: false })).resolves.toMatchObject({
        installed_version: target,
        services_pending_restart: [relayUnit],
        resumed_after_restart: false,
      })
      await expect(
        worker.run({
          ...workerOptions,
          currentVersion: "1.2.4",
          entrypoint: join(worker.root, "bin", "cohall"),
        }),
      ).resolves.toMatchObject({
        from_version: "1.2.3",
        services_restarted: [workerUnit],
        services_pending_restart: [],
        resumed_after_restart: true,
      })
      await expect(relay.run({ ...relayOptions, currentVersion: target })).resolves.toMatchObject({
        from_version: "1.2.4",
        services_restarted: [relayUnit],
        services_pending_restart: [],
        resumed_after_restart: true,
      })
      expect(relay.restarts).toEqual([relayUnit])
    },
  )

  it("reports a stopped legacy worker without restarting the relay twice", async () => {
    const relayUnit = "systemd-user:cohall-relay.service"
    const fixture = await linuxUpgradeFixture("1.2.4", [relayUnit, workerUnit])
    fixture.stopped.add(workerUnit)
    const statePath = join(fixture.root, "upgrade-restart.json")
    await writeFile(
      statePath,
      JSON.stringify({
        fromVersion: "1.2.3",
        version: "1.2.4",
        packageManager: "npm",
        pendingServices: [workerUnit],
        restartedServices: [relayUnit],
      }),
    )
    const options = { target: "1.2.4", statePath }
    await expect(fixture.run(options)).resolves.toMatchObject({
      services_pending_restart: [workerUnit],
      resumed_after_restart: true,
    })
    expect(fixture.restarts).toEqual([])
    fixture.stopped.clear()
    await expect(fixture.run(options)).resolves.toMatchObject({ services_pending_restart: [] })
    expect(fixture.restarts).toEqual([workerUnit])
  })

  it.each([true, false])(
    "leaves a legacy worker restart for the replacement worker to confirm (relay pending: %s)",
    async (relayPending) => {
      const relayUnit = "systemd-system:cohall-relay.service"
      const worker = await linuxUpgradeFixture("1.2.4", [workerUnit])
      const relay = await linuxUpgradeFixture("1.2.4", [relayUnit])
      relay.units.set(workerUnit, worker.entrypoint)
      worker.units.set(relayUnit, relay.entrypoint)
      const statePath = join(await temporaryDirectory(), "upgrade-restart.json")
      const legacy = JSON.stringify({
        fromVersion: "1.2.3",
        version: "1.2.4",
        packageManager: "npm",
        pendingServices: relayPending ? [relayUnit, workerUnit] : [workerUnit],
        restartingService: workerUnit,
        restartedServices: relayPending ? [] : [relayUnit],
      })
      await writeFile(statePath, legacy)
      const options = { target: "1.2.4", statePath }
      await relay.run({ ...options, dryRun: true })
      expect(await readFile(statePath, "utf8")).toBe(legacy)
      await expect(relay.run(options)).resolves.toMatchObject({
        services_restarted: [relayUnit],
        services_pending_restart: [],
        resumed_after_restart: relayPending,
      })
      if (!relayPending) expect(await readFile(statePath, "utf8")).toBe(legacy)
      await expect(worker.run({ ...options, delegated: true })).resolves.toMatchObject({
        from_version: "1.2.3",
        services_restarted: [workerUnit],
        resumed_after_restart: true,
      })
      expect(worker.restarts).toEqual([])
      await expect(readFile(statePath)).rejects.toMatchObject({ code: "ENOENT" })
    },
  )

  it.each([0, 1, 2, 3])(
    "restarts a delegated worker once after any combination of relay restarts (mask %i)",
    async (mask) => {
      const active = [
        ...linuxServices.slice(0, 2).filter((_, index) => (mask & (1 << index)) !== 0),
        workerUnit,
      ]
      const { run, commands, statePath } = await linuxUpgradeFixture("1.2.2", active)
      const options = { target: "1.2.3", delegated: true }
      // Stopping the worker's unit also terminates the systemctl client it started.
      await expect(
        run(options, (unit) =>
          unit === workerUnit
            ? { ...success(), exitCode: 1, error: "Command was killed with SIGTERM" }
            : success(),
        ),
      ).rejects.toThrow("SIGTERM")
      const resumed = await run({ ...options, currentVersion: "1.2.3" })
      const expectedCommands = [
        ...(mask & 1 ? ["/usr/bin/systemctl --user restart cohall-relay.service"] : []),
        ...(mask & 2 ? ["/usr/bin/systemctl restart cohall-relay.service"] : []),
        "/usr/bin/systemctl --user restart cohall-device.service",
      ]
      expect(commands.filter((command) => command.includes(" restart "))).toEqual(expectedCommands)
      expect(resumed.services_restarted).toEqual(active)
      await expect(readFile(statePath, "utf8")).rejects.toMatchObject({ code: "ENOENT" })
    },
  )

  it.each([
    { delegated: true, latest: "1.2.3" },
    { delegated: false, latest: "1.2.3" },
    { delegated: true, latest: "registry unavailable" },
  ])(
    "verifies device restart recovery with delegated=$delegated and latest=$latest",
    async ({ delegated, latest }) => {
      const {
        run,
        statePath,
        seedReceipt,
        root,
        commands: invocations,
      } = await linuxUpgradeFixture("1.2.3", linuxServices, latest)
      await seedReceipt({
        version: "1.2.3",
        fromVersion: "1.2.2",
        pendingServices: [workerUnit],
        restartedServices: ["systemd-user:cohall-relay.service"],
        restartingService: workerUnit,
      })
      const preview = await run({ dryRun: true, delegated })
      expect(preview.services_pending_restart).toEqual([workerUnit])
      expect(await readFile(statePath, "utf8")).toContain(workerUnit)
      invocations.length = 0
      const result = await run({ delegated })
      expect(result.resumed_after_restart).toBe(true)
      expect(result.services_restarted).toEqual([
        "systemd-user:cohall-relay.service",
        "systemd-user:cohall-device.service",
      ])
      expect(invocations).toEqual([
        "/usr/bin/systemctl --user is-active --quiet cohall-device.service",
        `npm view --global --prefix ${root} @akshar5/cohall@latest version --json`,
        "/usr/bin/systemctl --user show --property=ExecStart --value cohall-device.service",
        ...(delegated ? [] : ["/usr/bin/systemctl --user restart cohall-device.service"]),
      ])
      await expect(readFile(statePath, "utf8")).rejects.toMatchObject({ code: "ENOENT" })
    },
  )

  it.each([true, false])(
    "resolves latest once when replacing a leftover restart record with delegated=%s",
    async (delegated) => {
      const { run, statePath, seedReceipt, commands, installs, restarts } =
        await linuxUpgradeFixture("1.2.3", [workerUnit], "1.2.4")
      await seedReceipt({
        version: "1.2.3",
        fromVersion: "1.2.2",
        pendingServices: [workerUnit],
        restartedServices: ["systemd-user:cohall-relay.service"],
        restartingService: workerUnit,
      })
      const result = await run({ target: "latest", delegated })
      expect(result).toMatchObject({ upgraded: true, installed_version: "1.2.4" })
      expect(commands.filter((command) => command.startsWith("npm view "))).toHaveLength(1)
      expect(installs.map((args) => args.at(-1))).toEqual([`${packageName}@1.2.4`])
      expect(restarts).toEqual([workerUnit])
      if (!delegated) {
        await expect(readFile(statePath, "utf8")).rejects.toMatchObject({ code: "ENOENT" })
      }
    },
  )

  it.each(["stopped worker", "changed installation"])(
    "keeps failed upgrade recovery intact after a %s",
    async (scenario) => {
      const { run, units, statePath, entrypoint, installs, restarts } = await linuxUpgradeFixture(
        "1.2.3",
        [workerUnit],
      )
      const target = "1.2.4"
      await expect(
        run({ target }, () => {
          if (scenario === "stopped worker") units.delete(workerUnit)
          return { ...success(), exitCode: 1, stderr: "fixture restart failed" }
        }),
      ).rejects.toThrow("fixture restart failed")
      const receipt = await readFile(statePath, "utf8")
      expect(JSON.parse(receipt)).toMatchObject({ pendingServices: [workerUnit] })
      if (scenario === "changed installation")
        units.set(workerUnit, (await installation("1.2.3", "npm", "linux")).entrypoint)
      restarts.length = 0
      installs.length = 0
      const retry = { target, currentVersion: target }

      if (scenario === "stopped worker") {
        for (const overrides of [{ dryRun: true }, { restart: false }, {}]) {
          await expect(run({ ...retry, ...overrides })).resolves.toMatchObject({
            services_restarted: [],
            services_pending_restart: ["systemd-user:cohall-device.service"],
          })
          expect(await readFile(statePath, "utf8")).toBe(receipt)
        }
      } else {
        await expect(run(retry)).rejects.toThrow("uses")
        expect(await readFile(statePath, "utf8")).toBe(receipt)
      }
      expect(installs).toEqual([])
      expect(restarts).toEqual([])
      units.set(workerUnit, entrypoint)
      await expect(run(retry)).resolves.toMatchObject({
        services_restarted: ["systemd-user:cohall-device.service"],
        services_pending_restart: [],
        resumed_after_restart: true,
      })
      await expect(readFile(statePath, "utf8")).rejects.toMatchObject({ code: "ENOENT" })
    },
  )

  it.each([true, false])(
    "carries an unfinished device restart into a new target with restart=%s",
    async (restart) => {
      const userRelay = "systemd-user:cohall-relay.service"
      const { run, units, entrypoint, statePath, restarts } = await linuxUpgradeFixture("1.2.3", [
        userRelay,
        workerUnit,
      ])
      await expect(
        run({ target: "1.2.4" }, (unit) => {
          if (unit !== workerUnit) return success()
          units.delete(unit)
          return { ...success(), exitCode: 1, stderr: "fixture restart failed" }
        }),
      ).rejects.toThrow("fixture restart failed")
      const previous = await readFile(statePath, "utf8")
      expect(JSON.parse(previous)).toMatchObject({
        pendingServices: ["systemd-user:cohall-device.service"],
        restartedServices: ["systemd-user:cohall-relay.service"],
      })
      restarts.length = 0
      const changedTarget = { currentVersion: "1.2.4", target: "1.2.5", restart }
      await expect(run({ ...changedTarget, dryRun: true })).resolves.toMatchObject({
        requested_version: "1.2.5",
        services_pending_restart: [
          "systemd-user:cohall-device.service",
          "systemd-user:cohall-relay.service",
        ],
      })
      expect(await readFile(statePath, "utf8")).toBe(previous)

      const result = await run(changedTarget)
      expect(result.installed_version).toBe("1.2.5")
      expect(result.services_pending_restart).toEqual([
        "systemd-user:cohall-device.service",
        ...(restart ? [] : ["systemd-user:cohall-relay.service"]),
      ])
      expect(JSON.parse(await readFile(statePath, "utf8"))).toMatchObject({
        version: "1.2.5",
        pendingServices: result.services_pending_restart,
      })
      expect(restarts).toEqual(restart ? [userRelay] : [])
      expect(units.has(workerUnit)).toBe(false)

      units.set(workerUnit, entrypoint)
      restarts.length = 0
      await expect(
        run({ ...changedTarget, currentVersion: "1.2.5", restart: true }),
      ).resolves.toMatchObject({ services_pending_restart: [] })
      expect(restarts).toEqual([...(restart ? [] : [userRelay]), workerUnit])
      await expect(readFile(statePath, "utf8")).rejects.toMatchObject({ code: "ENOENT" })
    },
  )

  it.each(pendingReceipts)(
    "preserves $pendingServices throughout a preview and a failed install",
    async ({ pendingServices }) => {
      const { run, statePath, seedReceipt } = await linuxUpgradeFixture("1.2.3")
      const receipt = await seedReceipt({ version: "1.2.2", fromVersion: "1.2.1", pendingServices })
      const invocations: Array<string> = []
      const runner: CommandRunner = {
        run: async (command, arguments_) => {
          invocations.push([command, ...arguments_].join(" "))
          if (arguments_.includes("is-active")) return { ...success(), exitCode: 3 }
          return { exitCode: 1, stdout: "", stderr: "Installation unavailable" }
        },
      }
      const options = { target: "1.2.4", runner }
      const preview = await run({ ...options, dryRun: true })
      expect(preview.requested_version).toBe("1.2.4")
      expect(invocations.some((invocation) => invocation.startsWith("npm install"))).toBe(false)
      expect(await readFile(statePath, "utf8")).toBe(receipt)

      await expect(run({ ...options, dryRun: false })).rejects.toThrow("Installation unavailable")
      expect(await readFile(statePath, "utf8")).toBe(receipt)
    },
  )

  it.each([undefined, "incomplete JSON"])(
    "repairs damaged package metadata during an upgrade: %s",
    async (content) => {
      const root = await temporaryDirectory()
      const entrypoint = join(root, "lib/node_modules/@akshar5/cohall/bin/cohall.js")
      const metadata = join(dirname(dirname(entrypoint)), "package.json")
      await mkdir(dirname(entrypoint), { recursive: true })
      await writeFile(entrypoint, "#!/usr/bin/env node\n")
      await npmGlobalCommand(entrypoint, "linux")
      if (content !== undefined) await writeFile(metadata, content)
      const runner: CommandRunner = {
        run: async (command, args) => {
          if (command !== "npm") return { exitCode: 3, stdout: "", stderr: "" }
          if (args[0] === "cache") return success()
          await writeFile(metadata, JSON.stringify({ name: "@akshar5/cohall", version: "1.2.3" }))
          return success()
        },
      }

      const result = await upgrade({
        platform: "linux" as const,
        currentVersion: "1.2.3",
        target: "1.2.3",
        restart: false,
        dryRun: false,
        entrypoint,
        statePath: join(root, "upgrade-restart.json"),
        runner,
        resolveExecutable,
      })

      expect(result.installed_version).toBe("1.2.3")
      expect(JSON.parse(await readFile(metadata, "utf8"))).toEqual({
        name: "@akshar5/cohall",
        version: "1.2.3",
      })
    },
  )

  it.each([
    { target: "1.2.4", restart: true, delegated: false },
    { target: "latest", restart: false, delegated: false },
    { target: "latest", restart: false, delegated: true },
  ])(
    "upgrades $target with restart=$restart, delegated=$delegated",
    async ({ target, restart, delegated }) => {
      const {
        run,
        root,
        statePath,
        commands: invocations,
        seedReceipt,
      } = await linuxUpgradeFixture("1.2.3", [], "1.2.4")
      const receipt = await seedReceipt({
        version: "1.2.3",
        fromVersion: "1.2.2",
        pendingServices: [workerUnit],
      })
      const options = { restart, delegated }
      await expect(run({ ...options, target: "invalid" })).rejects.toThrow("exact semantic version")
      expect(invocations).toEqual([])
      expect(await readFile(statePath, "utf8")).toBe(receipt)

      await expect(run({ ...options, target, dryRun: true })).resolves.toMatchObject({
        requested_version: target,
        services_pending_restart: ["systemd-user:cohall-device.service"],
      })
      expect(await readFile(statePath, "utf8")).toBe(receipt)
      expect(invocations.some((invocation) => invocation.startsWith("npm install"))).toBe(false)

      const result = await run({ ...options, target })
      expect(result.requested_version).toBe(target)
      expect(result.installed_version).toBe("1.2.4")
      expect(result.resumed_after_restart).toBe(false)
      expect(invocations).toContain(`npm install --global --prefix ${root} @akshar5/cohall@1.2.4`)
      expect(result.services_pending_restart).toEqual(["systemd-user:cohall-device.service"])
      expect(JSON.parse(await readFile(statePath, "utf8"))).toMatchObject({
        version: "1.2.4",
        pendingServices: ["systemd-user:cohall-device.service"],
      })
    },
  )
})

describe("pnpm service upgrades", () => {
  const fixture = async (
    layout: "classic" | "isolated" | "shared-store",
    customHome = false,
    separateGlobalDir = false,
  ) => {
    const root = await temporaryDirectory()
    const pnpmHome = join(root, customHome ? "custom tools" : "pnpm")
    const prefix = join(
      pnpmHome,
      separateGlobalDir ? "cohall packages" : "global",
      layout === "classic" ? "5" : "v11",
    )
    const installation = (version: string) =>
      layout === "classic" ? prefix : join(prefix, `install-${version}`)
    const packagePath = (version: string) =>
      layout === "shared-store"
        ? join(
            pnpmHome,
            separateGlobalDir ? "package cache" : "store",
            "v11",
            "links",
            version,
            "node_modules",
            "@akshar5",
            "cohall",
          )
        : join(
            installation(version),
            "node_modules",
            ".pnpm",
            `@akshar5+cohall@${version}`,
            "node_modules",
            "@akshar5",
            "cohall",
          )
    for (const version of ["1.2.3", "1.2.4"]) {
      const path = packagePath(version)
      await mkdir(join(path, "bin"), { recursive: true })
      await writeFile(join(path, "bin", "cohall.js"), "#!/usr/bin/env node\n")
      await writeFile(
        join(path, "package.json"),
        JSON.stringify({ name: "@akshar5/cohall", version }),
      )
      if (layout !== "classic") {
        const packageLink = join(installation(version), "node_modules", "@akshar5", "cohall")
        await mkdir(dirname(packageLink), { recursive: true })
        await symlink(path, packageLink, "junction")
      }
    }
    const link =
      layout === "classic"
        ? join(prefix, "node_modules", "@akshar5", "cohall")
        : join(prefix, "package-slot")
    const destination = (version: string) =>
      layout === "classic" ? packagePath(version) : installation(version)
    await mkdir(dirname(link), { recursive: true })
    await symlink(destination("1.2.3"), link, "junction")
    const entrypoint =
      layout === "classic"
        ? join(link, "bin", "cohall.js")
        : join(link, "node_modules", "@akshar5", "cohall", "bin", "cohall.js")
    return {
      root,
      pnpmHome,
      entrypoint,
      pinned:
        layout === "classic"
          ? await realpath(entrypoint)
          : join(installation("1.2.3"), "node_modules", "@akshar5", "cohall", "bin", "cohall.js"),
      globalDir: dirname(prefix),
      globalRoot: prefix,
      replace: async () => {
        await rm(link)
        await symlink(destination("1.2.4"), link, "junction")
        await rm(layout === "classic" ? packagePath("1.2.3") : installation("1.2.3"), {
          recursive: true,
        })
      },
    }
  }

  it.each([
    { layout: "classic", delegated: false, customHome: false, separateGlobalDir: false },
    { layout: "classic", delegated: true, customHome: false, separateGlobalDir: false },
    { layout: "isolated", delegated: false, customHome: false, separateGlobalDir: false },
    { layout: "isolated", delegated: true, customHome: false, separateGlobalDir: false },
    { layout: "shared-store", delegated: false, customHome: false, separateGlobalDir: false },
    { layout: "shared-store", delegated: true, customHome: false, separateGlobalDir: false },
    { layout: "shared-store", delegated: true, customHome: true, separateGlobalDir: false },
    { layout: "shared-store", delegated: true, customHome: true, separateGlobalDir: true },
  ] as const)(
    "restarts the new package after a $layout upgrade, delegated=$delegated, customHome=$customHome, separateGlobalDir=$separateGlobalDir",
    async ({ layout, delegated, customHome, separateGlobalDir }) => {
      const setup = await fixture(layout, customHome, separateGlobalDir)
      vi.stubEnv("XDG_CONFIG_HOME", join(setup.root, "config"))
      const pnpmHome = separateGlobalDir ? join(setup.root, "actual command home") : setup.pnpmHome
      vi.stubEnv("PNPM_HOME", pnpmHome)
      const globalBin = separateGlobalDir
        ? join(setup.root, "user tools", "bin")
        : join(pnpmHome, "bin")
      const managerExecutable = join(pnpmHome, "bin", "pnpm")
      const store = join(setup.root, "custom store", "v10")
      const corepack = join(setup.root, "node", "pnpm")
      let corepackFirst = false
      const selectedExecutable = async (command: string) =>
        command === "pnpm"
          ? corepackFirst
            ? corepack
            : managerExecutable
          : resolveExecutable(command)
      const service = await installDeviceService({
        platform: "linux",
        entrypoint: layout === "classic" ? setup.entrypoint : setup.pinned,
        home: setup.root,
        resolveExecutable: selectedExecutable,
        runner: {
          run: async (_command, args, _timeout, environment) => {
            if (args.includes("store")) {
              expect(args).toEqual([
                "--dir",
                setup.globalRoot,
                "--ignore-workspace",
                "store",
                "path",
              ])
              return { ...success(), stdout: store }
            }
            if (args[0] === "bin") {
              expect(args).toEqual(["bin", "--global"])
              expect(environment).toEqual({ COREPACK_ENABLE_PROJECT_SPEC: "0" })
              return { ...success(), stdout: globalBin }
            }
            return args[0] === "root"
              ? {
                  ...success(),
                  stdout: separateGlobalDir
                    ? `Warning: this project pins a package manager\n${setup.globalRoot}\n`
                    : setup.globalRoot,
                }
              : success()
          },
        },
      })
      const unit = await readFile(service.installed, "utf8")
      expect(unit).toContain(join(pnpmHome, "bin").replaceAll("\\", "\\\\").replaceAll("%", "%%"))
      expect(unit).toContain("PNPM_HOME=")
      const executable = unit.match(/^ExecStart=(".+") device$/m)?.[1]
      if (executable === undefined) throw new Error("Missing service executable")
      const saved: unknown = JSON.parse(executable)
      if (typeof saved !== "string") throw new Error("Invalid service executable")
      const bootPath = saved.replaceAll("%%", "%")
      const managerEnvironment = unit.match(/^Environment=("COHALL_PNPM_EXECUTABLE=.+")$/m)?.[1]
      if (managerEnvironment === undefined) throw new Error("Missing saved pnpm executable")
      const managerSetting: unknown = JSON.parse(managerEnvironment)
      if (typeof managerSetting !== "string") throw new Error("Invalid saved pnpm executable")
      const savedManager = managerSetting
        .replaceAll("%%", "%")
        .slice("COHALL_PNPM_EXECUTABLE=".length)
      expect(savedManager).toBe(managerExecutable)
      for (const [name, expected] of [
        ["COHALL_PNPM_STORE_DIR", store],
        ["COHALL_PNPM_GLOBAL_DIR", setup.globalDir],
        ["COHALL_PNPM_GLOBAL_BIN_DIR", globalBin],
      ] as const) {
        const setting = unit.match(new RegExp(`^Environment=("${name}=.+")$`, "m"))?.[1]
        if (setting === undefined) throw new Error(`Missing ${name}`)
        const value: unknown = JSON.parse(setting)
        expect(value).toBe(`${name}=${expected}`.replaceAll("%", "%%"))
        if (delegated) vi.stubEnv(name, expected)
      }
      expect(unit).toContain(globalBin.replaceAll("\\", "\\\\").replaceAll("%", "%%"))
      if (delegated) {
        vi.stubEnv("COHALL_PNPM_EXECUTABLE", savedManager)
        corepackFirst = separateGlobalDir
      }
      const statePath = join(setup.root, "receipt.json")
      let restartedVersion: unknown
      const runner: CommandRunner = {
        run: async (command, args, _timeout, environment) => {
          if (command === managerExecutable)
            expect(environment).toEqual({
              COREPACK_ENABLE_PROJECT_SPEC: "0",
              ...(delegated
                ? {
                    npm_config_global_dir: setup.globalDir,
                    pnpm_config_global_dir: setup.globalDir,
                    npm_config_global_bin_dir: globalBin,
                    pnpm_config_global_bin_dir: globalBin,
                    npm_config_store_dir: store,
                    pnpm_config_store_dir: store,
                  }
                : {}),
            })
          if (args[0] === "root") {
            expect(args).toEqual(["root", "--global"])
            return {
              ...success(),
              stdout: separateGlobalDir
                ? `Warning: this project pins a package manager\n${setup.globalRoot}\n`
                : setup.globalRoot,
            }
          }
          if (args.includes("is-active"))
            return { ...success(), exitCode: args.includes("cohall-device.service") ? 0 : 3 }
          if (args.includes("show"))
            return { ...success(), stdout: `{ path=${bootPath} ; argv[]=${bootPath} device ; }` }
          if (command === corepack) throw new Error("Used the shadowing Corepack shim")
          if (command === managerExecutable && args.includes("store")) return success()
          if (command === managerExecutable) {
            expect(args[args.indexOf("--global-dir") + 1]).toBe(setup.globalDir)
            // pnpm 12 rejects this option. The environment checked above carries the folder.
            expect(args).not.toContain("--global-bin-dir")
            await setup.replace()
          }
          if (args.includes("restart")) {
            const path = await realpath(bootPath)
            restartedVersion = JSON.parse(
              await readFile(join(dirname(dirname(path)), "package.json"), "utf8"),
            ).version
          }
          return success()
        },
      }
      const result = await upgrade({
        currentVersion: "1.2.3",
        target: "1.2.4",
        restart: true,
        dryRun: false,
        delegated,
        entrypoint: delegated ? bootPath : layout === "classic" ? setup.entrypoint : setup.pinned,
        platform: "linux",
        statePath,
        runner,
        resolveExecutable: selectedExecutable,
      })
      expect(result).toMatchObject({
        upgraded: true,
        installed_version: "1.2.4",
        services_restarted: ["systemd-user:cohall-device.service"],
        services_pending_restart: [],
      })
      expect(restartedVersion).toBe("1.2.4")
      if (delegated) {
        const resumed = await upgrade({
          currentVersion: "1.2.4",
          target: "1.2.4",
          restart: true,
          dryRun: false,
          delegated: true,
          entrypoint: bootPath,
          platform: "linux",
          statePath,
          runner,
          resolveExecutable: selectedExecutable,
        })
        expect(resumed.resumed_after_restart).toBe(true)
      }
      await expect(readFile(statePath)).rejects.toMatchObject({ code: "ENOENT" })
    },
  )

  it.each([
    { operation: "service install", conventionalPath: false },
    { operation: "upgrade", conventionalPath: false },
    { operation: "service install", conventionalPath: true },
    { operation: "upgrade", conventionalPath: true },
  ] as const)(
    "rejects project-local shared-store entrypoints before $operation, conventionalPath=$conventionalPath",
    async ({ operation, conventionalPath }) => {
      const setup = await fixture("shared-store")
      const projectPackage = join(
        setup.root,
        conventionalPath ? "project/global/5" : "project",
        "node_modules",
        "@akshar5",
        "cohall",
      )
      await mkdir(dirname(projectPackage), { recursive: true })
      await symlink(dirname(dirname(await realpath(setup.entrypoint))), projectPackage, "junction")
      const entrypoint = join(projectPackage, "bin", "cohall.js")
      const run = vi.fn(async (_command: string, args: ReadonlyArray<string>) =>
        args[0] === "root" ? { ...success(), stdout: setup.globalRoot } : success(),
      )
      const result =
        operation === "service install"
          ? installDeviceService({
              platform: "linux",
              home: setup.root,
              entrypoint,
              runner: { run },
              resolveExecutable,
            })
          : upgrade({
              currentVersion: "1.2.3",
              target: "1.2.4",
              restart: false,
              dryRun: false,
              entrypoint,
              statePath: join(setup.root, "receipt.json"),
              runner: { run },
              resolveExecutable,
            })
      await expect(result).rejects.toThrow("requires a global pnpm entrypoint")
      expect(run.mock.calls.every(([, args]) => args[0] === "root")).toBe(true)
    },
  )

  it.each([false, true])(
    "rejects a pinned service before updating packages, delegated=%s",
    async (delegated) => {
      const setup = await fixture("classic")
      const invocations: Array<string> = []
      const runner: CommandRunner = {
        run: async (command, args) => {
          invocations.push([command, ...args].join(" "))
          if (args[0] === "root") return { ...success(), stdout: setup.globalRoot }
          if (args.includes("is-active"))
            return { ...success(), exitCode: args.includes("cohall-device.service") ? 0 : 3 }
          if (args.includes("show"))
            return {
              ...success(),
              stdout: `{ path=${setup.pinned} ; argv[]=${setup.pinned} device ; }`,
            }
          return success()
        },
      }
      await expect(
        upgrade({
          currentVersion: "1.2.3",
          target: "1.2.4",
          restart: true,
          dryRun: false,
          delegated,
          entrypoint: delegated ? setup.pinned : setup.entrypoint,
          platform: "linux",
          statePath: join(setup.root, "receipt.json"),
          runner,
          resolveExecutable,
        }),
      ).rejects.toThrow("cohall service install")
      expect(
        invocations.some(
          (invocation) => invocation.startsWith("pnpm add ") || invocation.includes(" restart "),
        ),
      ).toBe(false)
      expect(
        JSON.parse(await readFile(join(dirname(dirname(setup.pinned)), "package.json"), "utf8"))
          .version,
      ).toBe("1.2.3")
    },
  )

  it.each([
    { state: "active", exitCode: 0, stdout: "active\n", stderr: "" },
    { state: "activating", exitCode: 3, stdout: "activating\n", stderr: "" },
    { state: "deactivating", exitCode: 3, stdout: "deactivating\n", stderr: "" },
    { state: "failed", exitCode: 3, stdout: "failed\n", stderr: "" },
    {
      state: "error",
      exitCode: 1,
      stdout: "",
      stderr: "Failed to connect to bus: Permission denied",
    },
  ])(
    "stops an upgrade before installation when the user bus is unavailable while user@uid.service is $state",
    async ({ exitCode, stdout, stderr }) => {
      const root = await temporaryDirectory()
      const entrypoint = join(root, "lib", "node_modules", "@akshar5", "cohall", "bin", "cohall.js")
      await mkdir(dirname(entrypoint), { recursive: true })
      await writeFile(entrypoint, "#!/usr/bin/env node\n")
      await writeFile(
        join(dirname(dirname(entrypoint)), "package.json"),
        JSON.stringify({ name: "@akshar5/cohall", version: "1.2.3" }),
      )
      await npmGlobalCommand(entrypoint, "linux")
      const invocations: Array<string> = []
      const runner: CommandRunner = {
        run: async (command, args) => {
          invocations.push([command, ...args].join(" "))
          if (args.includes("is-active") && args.includes("user@1000.service")) {
            return { exitCode, stdout, stderr }
          }
          if (args.includes("is-active") && args.includes("cohall-device.service")) {
            return {
              exitCode: 1,
              stdout: "",
              stderr: "Failed to connect to user scope bus via local transport: No medium found",
            }
          }
          if (args.includes("is-active")) {
            return { exitCode: 3, stdout: "inactive\n", stderr: "" }
          }
          return success()
        },
      }
      await expect(
        upgrade({
          currentVersion: "1.2.3",
          target: "1.2.4",
          restart: true,
          dryRun: false,
          entrypoint,
          platform: "linux",
          uid: 1000,
          statePath: join(root, "receipt.json"),
          runner,
          resolveExecutable,
        }),
      ).rejects.toThrow("Could not inspect cohall-device.service")
      expect(invocations.some((command) => command.includes(" install "))).toBe(false)
    },
  )

  it.each([
    "Failed to connect to bus: Permission denied",
    "Failed to connect to user scope bus via local transport: Permission denied",
  ])(
    "stops an upgrade when the user bus probe fails with a permission error even when user@uid.service is inactive (%s)",
    async (stderr) => {
      const root = await temporaryDirectory()
      const entrypoint = join(root, "lib", "node_modules", "@akshar5", "cohall", "bin", "cohall.js")
      await mkdir(dirname(entrypoint), { recursive: true })
      await writeFile(entrypoint, "#!/usr/bin/env node\n")
      await writeFile(
        join(dirname(dirname(entrypoint)), "package.json"),
        JSON.stringify({ name: "@akshar5/cohall", version: "1.2.3" }),
      )
      await npmGlobalCommand(entrypoint, "linux")
      const invocations: Array<string> = []
      const runner: CommandRunner = {
        run: async (command, args) => {
          invocations.push([command, ...args].join(" "))
          if (args.includes("--user")) return { exitCode: 1, stdout: "", stderr }
          return { exitCode: 3, stdout: "inactive\n", stderr: "" }
        },
      }
      await expect(
        upgrade({
          currentVersion: "1.2.3",
          target: "1.2.4",
          restart: true,
          dryRun: false,
          entrypoint,
          platform: "linux",
          uid: 0,
          statePath: join(root, "receipt.json"),
          runner,
          resolveExecutable,
        }),
      ).rejects.toThrow(/Could not inspect cohall-relay\.service:.*Permission denied/)
      expect(invocations.some((command) => command.includes(" install "))).toBe(false)
    },
  )

  it.each([
    "Failed to connect to bus: No medium found",
    "Failed to connect to user scope bus via local transport: $DBUS_SESSION_BUS_ADDRESS and $XDG_RUNTIME_DIR not defined (consider using --machine=<user>@.host --user to connect to bus of other user)",
  ])(
    "upgrades and restarts the Linux system relay when no user systemd bus exists and user@uid.service is inactive (%s)",
    async (userBusError) => {
      const root = await temporaryDirectory()
      const entrypoint = join(root, "lib", "node_modules", "@akshar5", "cohall", "bin", "cohall.js")
      const metadataPath = join(dirname(dirname(entrypoint)), "package.json")
      await mkdir(dirname(entrypoint), { recursive: true })
      await writeFile(entrypoint, "#!/usr/bin/env node\n")
      await writeFile(metadataPath, JSON.stringify({ name: "@akshar5/cohall", version: "1.2.3" }))
      await npmGlobalCommand(entrypoint, "linux")
      const restarts: Array<string> = []
      const probeEnvironments: Array<Readonly<Record<string, string>> | undefined> = []
      const runner: CommandRunner = {
        run: async (command, args, _timeoutMs, environment) => {
          if (command === "npm" && args[0] === "install") {
            await writeFile(
              metadataPath,
              JSON.stringify({ name: "@akshar5/cohall", version: "1.2.4" }),
            )
            return success()
          }
          if (args.includes("is-active")) {
            probeEnvironments.push(environment)
          }
          if (args.includes("--user")) {
            return { exitCode: 1, stdout: "", stderr: userBusError }
          }
          if (args.includes("is-active") && args.includes("user@0.service")) {
            return { exitCode: 3, stdout: "inactive\n", stderr: "" }
          }
          if (args.includes("is-active")) return success()
          if (args.includes("show")) return success(`{ path=${entrypoint} ; }`)
          if (args.includes("restart")) {
            restarts.push(args.at(-1) ?? "")
            return success()
          }
          return success()
        },
      }
      await expect(
        upgrade({
          currentVersion: "1.2.3",
          target: "1.2.4",
          restart: true,
          dryRun: false,
          entrypoint,
          platform: "linux",
          uid: 0,
          statePath: join(root, "receipt.json"),
          runner,
          resolveExecutable,
        }),
      ).resolves.toMatchObject({
        installed_version: "1.2.4",
        services_restarted: ["systemd-system:cohall-relay.service"],
      })
      expect(restarts).toEqual(["cohall-relay.service"])
      expect(probeEnvironments.length).toBeGreaterThanOrEqual(5)
      for (const environment of probeEnvironments) {
        expect(environment).toEqual({ LC_ALL: "C", LANG: "C", LANGUAGE: "" })
      }
    },
  )
})
