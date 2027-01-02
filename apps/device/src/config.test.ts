import {
  DeviceConfiguration,
  StoredConfiguration,
  configurationPath,
  credentialsForRelay,
  loadClientConfiguration,
  loadDeviceConfiguration,
  loadOwnerConfiguration,
  loadTaskUpdateConfiguration,
  normalizeRelayUrl,
  makeStoredConfiguration,
  readStoredConfiguration,
  relayDataDirectory,
  configurationForUpdate,
  writeStoredConfiguration,
} from "./config.ts"
import { writePrivateFile } from "./private-file.ts"
import { allowedWorkspace, openAllowedWorkspace, selectProviders } from "./daemon.ts"
import { DeviceId, Provider } from "@cohall/protocol"
import { Effect } from "effect"
import * as FastCheck from "fast-check"
import { execFile } from "node:child_process"
import { syncBuiltinESMExports } from "node:module"
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises"
import { homedir, platform, tmpdir } from "node:os"
import OperatingSystem from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { afterEach, describe, expect, it, vi } from "vitest"
import { parseProviders, parseWorkspaces } from "./config.ts"

const directories: Array<string> = []

const temporary = async (): Promise<string> => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "cohall-config-")))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  vi.restoreAllMocks()
  syncBuiltinESMExports()
  vi.unstubAllEnvs()
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

describe.skipIf(platform() === "win32" || platform() === "darwin")("XDG storage paths", () => {
  it.each([undefined, "", "relative/config"])(
    "uses the home defaults when XDG directories are %j",
    (value) => {
      vi.stubEnv("COHALL_CONFIG", undefined)
      vi.stubEnv("COHALL_DATA_DIR", undefined)
      vi.stubEnv("XDG_CONFIG_HOME", value)
      vi.stubEnv("XDG_DATA_HOME", value)

      expect(configurationPath()).toBe(join(homedir(), ".config", "cohall", "config.json"))
      expect(relayDataDirectory()).toBe(join(homedir(), ".local", "share", "cohall"))
    },
  )

  it("honors absolute XDG directories and explicit Cohall paths", async () => {
    const directory = await temporary()
    vi.stubEnv("COHALL_CONFIG", undefined)
    vi.stubEnv("COHALL_DATA_DIR", undefined)
    vi.stubEnv("XDG_CONFIG_HOME", join(directory, "config"))
    vi.stubEnv("XDG_DATA_HOME", join(directory, "data"))

    expect(configurationPath()).toBe(join(directory, "config", "cohall", "config.json"))
    expect(relayDataDirectory()).toBe(join(directory, "data", "cohall"))

    vi.stubEnv("COHALL_CONFIG", join(directory, "chosen.json"))
    vi.stubEnv("COHALL_DATA_DIR", join(directory, "chosen-data"))
    expect(configurationPath()).toBe(join(directory, "chosen.json"))
    expect(relayDataDirectory()).toBe(join(directory, "chosen-data"))
  })
})

describe("device workspace configuration", () => {
  it("creates a new profile directory only when saving settings", async () => {
    const directory = join(await temporary(), "missing", "profile")
    vi.stubEnv("COHALL_CONFIG", join(directory, "config.json"))
    const profile = await configurationForUpdate()
    await profile.check()
    await expect(stat(directory)).rejects.toMatchObject({ code: "ENOENT" })

    await profile.update(async () => ({ configuration: profile.initial }))
    expect(await readStoredConfiguration()).toBeDefined()
  })

  it("holds disk space for the new settings before spending a pairing token", async () => {
    const directory = await temporary()
    const path = join(directory, "config.json")
    vi.stubEnv("COHALL_CONFIG", path)
    const profile = await configurationForUpdate()
    let held = 0
    await profile.update(async () => {
      const [reserved = ""] = await readdir(directory)
      held = (await stat(join(directory, reserved))).size
      return { configuration: { ...profile.initial, clientToken: "new-client" } }
    })
    const saved = await readFile(path, "utf8")
    expect(held).toBeGreaterThan(saved.length)
    expect(saved).toBe(
      `${JSON.stringify({ ...profile.initial, clientToken: "new-client" }, null, 2)}\n`,
    )
  })

  it("syncs private replacements before renaming and completes short configuration writes", async () => {
    const directory = await temporary()
    const path = join(directory, "config.json")
    vi.stubEnv("COHALL_CONFIG", path)
    const probe = await open(join(directory, "probe"), "w")
    const prototype = Object.getPrototypeOf(probe) as typeof probe
    await probe.close()

    const originalSync = prototype.sync
    const originalWrite = prototype.write as (
      this: typeof probe,
      buffer: NodeJS.ArrayBufferView,
      offset?: number | null,
      length?: number | null,
      position?: number | null,
    ) => Promise<{ bytesWritten: number; buffer: NodeJS.ArrayBufferView }>
    let syncedBeforeDestination = false
    vi.spyOn(prototype, "sync").mockImplementation(async function (this: typeof probe) {
      if ((await stat(path).catch(() => undefined)) === undefined) syncedBeforeDestination = true
      return originalSync.call(this)
    })
    let writeCalls = 0
    const writeSpy = vi.spyOn(prototype, "write").mockImplementation(async function (
      this: typeof probe,
      buffer: NodeJS.ArrayBufferView,
      offset?: number | null,
      length?: number | null,
      position?: number | null,
    ) {
      if (position === undefined || position === null) {
        return originalWrite.call(this, buffer, offset, length, position)
      }
      writeCalls += 1
      const chunk = Math.min(length ?? buffer.byteLength, 17)
      return originalWrite.call(this, buffer, offset ?? 0, chunk, position)
    } as typeof prototype.write)

    const profile = await configurationForUpdate()
    await profile.update(async () => ({
      configuration: { ...profile.initial, clientToken: "chunked-client" },
    }))
    expect(syncedBeforeDestination).toBe(true)
    expect(writeCalls).toBeGreaterThan(5)
    expect(await readStoredConfiguration()).toMatchObject({ clientToken: "chunked-client" })

    const beforeZeroWrite = await readFile(path, "utf8")
    writeSpy.mockImplementation(async function (
      this: typeof probe,
      buffer: NodeJS.ArrayBufferView,
      offset?: number | null,
      length?: number | null,
      position?: number | null,
    ) {
      if (position === undefined || position === null) {
        return originalWrite.call(this, buffer, offset, length, position)
      }
      return { bytesWritten: 0, buffer }
    } as typeof prototype.write)
    const next = await configurationForUpdate()
    await expect(
      next.update(async () => ({
        configuration: { ...next.initial, clientToken: "never-saved" },
      })),
    ).rejects.toThrow("No space left to save configuration")
    expect(await readFile(path, "utf8")).toBe(beforeZeroWrite)
  })

  it.skipIf(platform() === "win32")(
    "rejects a newly linked directory while waiting to create a profile",
    async () => {
      const directory = await temporary()
      const selected = join(directory, "selected")
      vi.stubEnv("COHALL_CONFIG", join(selected, "profile", "config.json"))
      const profile = await configurationForUpdate()
      await symlink(directory, selected)
      await expect(profile.check()).rejects.toThrow("configuration changed")
    },
  )

  it.skipIf(platform() === "win32")(
    "does not transfer a worker identity when the profile changes during pairing",
    async () => {
      const directory = await temporary()
      const path = join(directory, "config.json")
      vi.stubEnv("COHALL_CONFIG", path)
      const original = join(directory, "first.json")
      const other = join(directory, "second.json")
      const first = await makeStoredConfiguration({
        relayUrl: "https://relay.example",
        deviceToken: "first",
      })
      const second = await makeStoredConfiguration({
        relayUrl: first.relayUrl,
        deviceToken: "second",
      })
      await writeFile(original, JSON.stringify(first))
      await writeFile(other, JSON.stringify(second))
      await symlink(original, path)
      const profile = await configurationForUpdate()
      await expect(
        profile.update(async () => {
          await rm(path)
          await symlink(other, path)
          return { configuration: { ...profile.initial, clientToken: "new-client" } }
        }),
      ).rejects.toThrow("configuration changed")
      expect(JSON.parse(await readFile(original, "utf8"))).toEqual(first)
      expect(await readStoredConfiguration()).toEqual(second)
    },
  )

  it.skipIf(platform() === "win32")(
    "updates a linked configuration in place without following links for other private files",
    async () => {
      const directory = await temporary()
      const target = join(directory, "settings.json")
      const path = join(directory, "config.json")
      vi.stubEnv("COHALL_CONFIG", path)
      const configuration = await makeStoredConfiguration({ relayUrl: "https://relay.example" })
      await writeFile(target, JSON.stringify(configuration))
      await symlink("settings.json", path)

      await writeStoredConfiguration({ ...configuration, deviceName: "renamed" })
      expect((await lstat(path)).isSymbolicLink()).toBe(true)
      expect((await stat(target)).mode & 0o777).toBe(0o600)
      const saved = await readFile(target, "utf8")
      expect(JSON.parse(saved)).toEqual({ ...configuration, deviceName: "renamed" })

      await writePrivateFile(path, "private")
      expect(await readFile(target, "utf8")).toBe(saved)
      expect(await readFile(path, "utf8")).toBe("private")
    },
  )

  it.skipIf(platform() === "win32")(
    "leaves dangling links and unrelated targets untouched on read and write",
    async () => {
      const directory = await temporary()
      const target = join(directory, "unrelated.json")
      const path = join(directory, "config.json")
      vi.stubEnv("COHALL_CONFIG", path)
      const configuration = await makeStoredConfiguration({ relayUrl: "https://relay.example" })
      await symlink(target, path)
      await expect(readStoredConfiguration()).rejects.toThrow("ENOENT")
      await expect(writeStoredConfiguration(configuration)).rejects.toThrow("ENOENT")

      await writeFile(target, "{}")
      await chmod(target, 0o644)
      await expect(readStoredConfiguration()).rejects.toThrow("Invalid Cohall configuration")
      await expect(writeStoredConfiguration(configuration)).rejects.toThrow(
        "Invalid Cohall configuration",
      )
      expect((await lstat(path)).isSymbolicLink()).toBe(true)
      expect((await stat(target)).mode & 0o777).toBe(0o644)
      expect(await readFile(target, "utf8")).toBe("{}")
    },
  )

  it.skipIf(platform() === "win32")(
    "rejects a directory supplied as a config file without changing its permissions",
    async () => {
      const directory = await temporary()
      vi.stubEnv("COHALL_CONFIG", directory)
      await chmod(directory, 0o750)

      await expect(readStoredConfiguration()).rejects.toThrow(
        "Configuration must be a regular file",
      )
      expect((await stat(directory)).mode & 0o777).toBe(0o750)
    },
  )

  it.skipIf(platform() === "win32")(
    "protects a custom config file without changing its existing parent directory",
    async () => {
      const directory = await temporary()
      const path = join(directory, "cohall.json")
      vi.stubEnv("COHALL_CONFIG", path)
      await chmod(directory, 0o755)
      const configuration = await makeStoredConfiguration({ relayUrl: "https://relay.example" })

      await Promise.all(
        ["first", "second"].map((deviceName) =>
          writeStoredConfiguration({ ...configuration, deviceName }),
        ),
      )

      expect((await stat(directory)).mode & 0o777).toBe(0o755)
      expect((await stat(path)).mode & 0o777).toBe(0o600)
      expect(["first", "second"]).toContain((await readStoredConfiguration())?.deviceName)
    },
  )

  it("preserves descriptions through reconfiguration and applies validated worker overrides", async () => {
    const directory = await temporary()
    vi.stubEnv("COHALL_CONFIG", join(directory, "config.json"))
    vi.stubEnv("COHALL_DEVICE_DESCRIPTION", undefined)
    const original = await makeStoredConfiguration({
      relayUrl: "https://relay.example",
      workspaces: [directory],
      deviceToken: "device-token",
    })
    await writeStoredConfiguration({ ...original, deviceDescription: "GPU experiments" })
    const updated = await makeStoredConfiguration({ relayUrl: original.relayUrl })
    expect(updated.deviceDescription).toBe("GPU experiments")
    await expect(Effect.runPromise(loadDeviceConfiguration)).resolves.toMatchObject({
      description: "GPU experiments",
    })
    vi.stubEnv("COHALL_DEVICE_DESCRIPTION", "iOS builds")
    await expect(Effect.runPromise(loadDeviceConfiguration)).resolves.toMatchObject({
      description: "iOS builds",
    })
    vi.stubEnv("COHALL_DEVICE_DESCRIPTION", "x".repeat(513))
    await expect(Effect.runPromise(loadDeviceConfiguration)).rejects.toThrow("512")
    vi.stubEnv("COHALL_DEVICE_DESCRIPTION", undefined)
    vi.stubEnv("COHALL_DEVICE_ID", "workstation")
    await expect(Effect.runPromise(loadDeviceConfiguration)).rejects.toThrow("UUID v4")
  })

  it("applies environment credentials and a name override before validating unsaved defaults", async () => {
    const directory = await temporary()
    vi.stubEnv("COHALL_CONFIG", join(directory, "missing.json"))
    vi.stubEnv("COHALL_RELAY_URL", "https://relay.example")
    vi.stubEnv("COHALL_CLIENT_TOKEN", "client-token")
    vi.stubEnv("COHALL_DEVICE_TOKEN", "device-token")
    vi.stubEnv("COHALL_DEVICE_WORKSPACES_JSON", JSON.stringify([directory]))
    vi.stubEnv("COHALL_DEVICE_NAME", "worker")
    vi.spyOn(OperatingSystem, "hostname").mockReturnValue("n".repeat(129))
    syncBuiltinESMExports()

    await expect(Effect.runPromise(loadClientConfiguration)).resolves.toMatchObject({
      token: "client-token",
    })
    await expect(Effect.runPromise(loadDeviceConfiguration)).resolves.toMatchObject({
      name: "worker",
    })
    vi.stubEnv("COHALL_DEVICE_NAME", undefined)
    await expect(Effect.runPromise(loadDeviceConfiguration)).rejects.toThrow("128")
  })

  it.skipIf(platform() === "win32")(
    "reads a private configuration when the filesystem refuses permission changes",
    async () => {
      const path = join(await temporary(), "config.json")
      vi.stubEnv("COHALL_CONFIG", path)
      const configuration = StoredConfiguration.make({
        version: 1,
        relayUrl: "https://relay.example",
        deviceId: DeviceId.make("11111111-1111-4111-8111-111111111111"),
        deviceName: "workstation",
        workspaces: [],
        clientToken: "client-token",
      })
      await writeStoredConfiguration(configuration)
      const handle = await open(path, "r")
      const refused = vi
        .spyOn(Object.getPrototypeOf(handle) as typeof handle, "chmod")
        .mockRejectedValue(new Error("EROFS: read-only file system, fchmod"))
      await handle.close()

      await expect(readStoredConfiguration()).resolves.toEqual(configuration)
      await chmod(path, 0o644)
      await expect(readStoredConfiguration()).rejects.toThrow("EROFS")
      refused.mockRestore()
      await expect(readStoredConfiguration()).resolves.toEqual(configuration)
      expect((await stat(path)).mode & 0o777).toBe(0o600)
    },
  )

  it("keeps older device names readable for client access and name repair", async () => {
    const directory = await temporary()
    const path = join(directory, "config.json")
    vi.stubEnv("COHALL_CONFIG", path)
    vi.stubEnv("COHALL_RELAY_URL", undefined)
    vi.stubEnv("COHALL_CLIENT_TOKEN", undefined)
    vi.stubEnv("COHALL_DEVICE_TOKEN", undefined)
    vi.stubEnv("COHALL_DEVICE_NAME", undefined)
    const legacy = {
      version: 1,
      relayUrl: "https://relay.example",
      deviceId: "11111111-1111-4111-8111-111111111111",
      deviceName: "n".repeat(129),
      workspaces: [directory],
      clientToken: "client-token",
      deviceToken: "device-token",
    }
    await writeFile(path, JSON.stringify(legacy))

    await expect(Effect.runPromise(loadClientConfiguration)).resolves.toMatchObject({
      token: legacy.clientToken,
    })
    await expect(Effect.runPromise(loadDeviceConfiguration)).rejects.toThrow("128")
    vi.stubEnv("COHALL_DEVICE_NAME", "worker")
    await expect(Effect.runPromise(loadDeviceConfiguration)).resolves.toMatchObject({
      name: "worker",
    })
    const repaired = await makeStoredConfiguration({
      relayUrl: legacy.relayUrl,
      deviceName: "worker",
    })
    await writeStoredConfiguration(repaired)
    expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({
      ...legacy,
      deviceName: "worker",
    })
  })

  it.each([128, 129])(
    "validates %i-character stored and environment device names",
    async (length) => {
      const directory = await temporary()
      const path = join(directory, "config.json")
      vi.stubEnv("COHALL_CONFIG", path)
      vi.stubEnv("COHALL_RELAY_URL", undefined)
      const configuration = StoredConfiguration.make({
        version: 1,
        relayUrl: "https://relay.example",
        deviceId: DeviceId.make("11111111-1111-4111-8111-111111111111"),
        deviceName: "workstation",
        workspaces: [directory],
        deviceToken: "device-token",
      })
      await writeStoredConfiguration(configuration)
      const saved = await readFile(path, "utf8")
      const name = "n".repeat(length)
      vi.stubEnv("COHALL_DEVICE_NAME", name)
      const draft = makeStoredConfiguration({ relayUrl: configuration.relayUrl, deviceName: name })
      if (length === 128) {
        await expect(draft).resolves.toMatchObject({ deviceName: name })
        await expect(Effect.runPromise(loadDeviceConfiguration)).resolves.toMatchObject({ name })
      } else {
        await expect(draft).rejects.toThrow("128")
        await expect(Effect.runPromise(loadDeviceConfiguration)).rejects.toThrow("128")
      }
      expect(await readFile(path, "utf8")).toBe(saved)
    },
  )

  it("retains credentials only for their issuing relay", () => {
    const configuration = StoredConfiguration.make({
      version: 1,
      relayUrl: "https://old-relay.example",
      deviceId: DeviceId.make("11111111-1111-4111-8111-111111111111"),
      deviceName: "test",
      workspaces: ["/workspace"],
      clientToken: "client-secret",
      deviceToken: "device-secret",
    })

    const addresses = [
      [
        "https://old-relay.example",
        "https://OLD-relay.example:443/",
        "https://old-relay.example/?#",
      ],
      ["http://old-relay.example", "http://old-relay.example:80/"],
      ["https://old-relay.example:8443"],
      ["https://new-relay.example"],
    ]
    const tokens = { clientToken: "client-secret", deviceToken: "device-secret" }
    for (const issuing of addresses) {
      for (const relayUrl of issuing) {
        for (const destination of addresses) {
          for (const target of destination) {
            expect(credentialsForRelay({ ...configuration, relayUrl }, target)).toEqual(
              issuing === destination ? tokens : {},
            )
          }
        }
      }
    }
  })

  it.each(["cohall.example.com", "100.101.102.103:8787", "localhost:8787"])(
    "says that the relay URL %s needs a scheme",
    (relayUrl) => {
      expect(() => normalizeRelayUrl(relayUrl)).toThrow("must start with http:// or https://")
    },
  )

  it("requires explicit credentials when the environment changes relays", async () => {
    const directory = await temporary()
    vi.stubEnv("COHALL_CONFIG", join(directory, "config.json"))
    vi.stubEnv("COHALL_RELAY_URL", "https://new-relay.example")
    vi.stubEnv("COHALL_DATA_DIR", join(directory, "relay"))
    vi.stubEnv("COHALL_CLIENT_TOKEN", undefined)
    vi.stubEnv("COHALL_DEVICE_TOKEN", undefined)
    vi.stubEnv("COHALL_TOKEN", undefined)

    await writeStoredConfiguration(
      StoredConfiguration.make({
        version: 1,
        relayUrl: "https://old-relay.example",
        deviceId: DeviceId.make("11111111-1111-4111-8111-111111111111"),
        deviceName: "test",
        workspaces: [directory],
        clientToken: "old-client-secret",
        deviceToken: "old-device-secret",
      }),
    )

    await expect(Effect.runPromise(loadClientConfiguration)).rejects.toThrow("No client credential")
    await expect(Effect.runPromise(loadDeviceConfiguration)).rejects.toThrow("No device credential")

    vi.stubEnv("COHALL_CLIENT_TOKEN", "new-client-secret")
    await expect(Effect.runPromise(loadClientConfiguration)).resolves.not.toHaveProperty(
      "deviceToken",
    )
    vi.stubEnv("COHALL_RELAY_URL", "https://old-relay.example")
    await expect(Effect.runPromise(loadClientConfiguration)).resolves.not.toHaveProperty(
      "deviceToken",
    )
    vi.stubEnv("COHALL_RELAY_URL", "https://new-relay.example")
    vi.stubEnv("COHALL_DEVICE_TOKEN", "new-device-secret")
    await expect(Effect.runPromise(loadClientConfiguration)).resolves.toMatchObject({
      relayUrl: "https://new-relay.example",
      token: "new-client-secret",
      deviceToken: "new-device-secret",
    })
    await expect(Effect.runPromise(loadDeviceConfiguration)).resolves.toMatchObject({
      relayUrl: "https://new-relay.example",
      token: "new-device-secret",
    })
  })

  it("uses the relay host's protected owner credential", async () => {
    const directory = await temporary()
    const dataDirectory = join(directory, "relay")
    const ownerToken = "\\".repeat(512)
    await mkdir(dataDirectory)
    await writeFile(join(dataDirectory, "owner-token"), `${ownerToken}\n`, { mode: 0o600 })
    vi.stubEnv("COHALL_CONFIG", join(directory, "config.json"))
    vi.stubEnv("COHALL_DATA_DIR", dataDirectory)
    vi.stubEnv("COHALL_TOKEN", undefined)
    vi.stubEnv("COHALL_CLIENT_TOKEN", undefined)
    vi.stubEnv("COHALL_RELAY_URL", undefined)

    for (const host of ["127.0.0.1", "127.8.3.2", "localhost", "[::1]"]) {
      const relayUrl = `http://${host}:8787`
      vi.stubEnv("COHALL_RELAY_URL", relayUrl)
      for (const clientToken of [undefined, "stored-client-secret"]) {
        await writeStoredConfiguration(
          StoredConfiguration.make({
            version: 1,
            relayUrl,
            deviceId: DeviceId.make("11111111-1111-4111-8111-111111111111"),
            deviceName: "worker",
            workspaces: [directory],
            ...(clientToken === undefined ? {} : { clientToken }),
          }),
        )
        for (const explicit of [undefined, "explicit-client-secret"]) {
          vi.stubEnv("COHALL_CLIENT_TOKEN", explicit)
          await expect(Effect.runPromise(loadClientConfiguration)).resolves.toMatchObject({
            token: explicit ?? clientToken ?? ownerToken,
          })
          await expect(Effect.runPromise(loadOwnerConfiguration)).resolves.toMatchObject({
            token: ownerToken,
          })
        }
      }
    }
    vi.stubEnv("COHALL_TOKEN", "x".repeat(513))
    await expect(Effect.runPromise(loadOwnerConfiguration)).rejects.toThrow("owner token")
  })

  it("requires an explicit owner credential for a non-loopback relay", async () => {
    const directory = await temporary()
    await writeFile(join(directory, "owner-token"), `${"x".repeat(32)}\n`, { mode: 0o600 })
    vi.stubEnv("COHALL_CONFIG", join(directory, "config.json"))
    vi.stubEnv("COHALL_DATA_DIR", directory)
    vi.stubEnv("COHALL_RELAY_URL", "https://another-relay.example")
    vi.stubEnv("COHALL_TOKEN", undefined)
    vi.stubEnv("COHALL_CLIENT_TOKEN", undefined)

    await expect(Effect.runPromise(loadOwnerConfiguration)).rejects.toThrow("No owner credential")
    await expect(Effect.runPromise(loadClientConfiguration)).rejects.toThrow("No client credential")
    await expect(Effect.runPromise(loadOwnerConfiguration)).rejects.toThrow(
      "set COHALL_TOKEN from the owner-token file",
    )
    vi.stubEnv("COHALL_RELAY_URL", "http://127.0.0.1:8787")
    vi.stubEnv("COHALL_DATA_DIR", join(directory, "unused"))
    await expect(Effect.runPromise(loadOwnerConfiguration)).rejects.toThrow(
      `${join(directory, "unused", "owner-token")}. Set COHALL_DATA_DIR`,
    )
    vi.stubEnv("COHALL_RELAY_URL", "https://another-relay.example")
    vi.stubEnv("COHALL_TOKEN", "y".repeat(32))
    await expect(Effect.runPromise(loadClientConfiguration)).resolves.toMatchObject({
      relayUrl: "https://another-relay.example",
      token: "y".repeat(32),
    })
  })

  it("keeps owner fallback separate from a saved device and allows device-only task updates", async () => {
    const directory = await temporary()
    const relayUrl = "http://127.0.0.1:8787"
    const ownerToken = "o".repeat(32)
    vi.stubEnv("COHALL_CONFIG", join(directory, "config.json"))
    vi.stubEnv("COHALL_DATA_DIR", directory)
    vi.stubEnv("COHALL_RELAY_URL", undefined)
    vi.stubEnv("COHALL_CLIENT_TOKEN", undefined)
    vi.stubEnv("COHALL_DEVICE_TOKEN", undefined)
    vi.stubEnv("COHALL_TOKEN", undefined)
    await writeFile(join(directory, "owner-token"), ownerToken)
    await writeStoredConfiguration(
      StoredConfiguration.make({
        version: 1,
        relayUrl,
        deviceId: DeviceId.make("11111111-1111-4111-8111-111111111111"),
        deviceName: "device-a",
        workspaces: [directory],
        deviceToken: "device-a-token",
      }),
    )

    await expect(Effect.runPromise(loadClientConfiguration)).rejects.toThrow("No client credential")
    expect(await Effect.runPromise(loadTaskUpdateConfiguration)).toEqual({
      relayUrl,
      deviceToken: "device-a-token",
    })

    vi.stubEnv("COHALL_TOKEN", ownerToken)
    expect(await Effect.runPromise(loadTaskUpdateConfiguration)).toEqual({
      relayUrl,
      token: ownerToken,
    })
    vi.stubEnv("COHALL_DEVICE_TOKEN", "device-b-token")
    expect(await Effect.runPromise(loadTaskUpdateConfiguration)).toEqual({
      relayUrl,
      token: ownerToken,
      deviceToken: "device-b-token",
    })

    vi.stubEnv("COHALL_DEVICE_TOKEN", undefined)
    vi.stubEnv("COHALL_TOKEN", "too-short")
    await expect(Effect.runPromise(loadTaskUpdateConfiguration)).rejects.toThrow(
      "No client credential",
    )
  })

  it("normalizes provider allowlists and advertises only installed selections", () => {
    const provider = FastCheck.constantFrom(...Provider.literals)
    FastCheck.assert(
      FastCheck.property(
        FastCheck.shuffledSubarray([...Provider.literals]),
        FastCheck.array(provider, { minLength: 1, maxLength: 15 }),
        (installed, requested) => {
          const configured = parseProviders(requested.join(" , "))
          expect(configured).toEqual([...new Set(requested)])
          const selected = selectProviders(installed, configured)
          for (const name of Provider.literals)
            expect(selected.includes(name)).toBe(
              installed.includes(name) && requested.includes(name),
            )
          expect(selectProviders(installed)).toEqual(installed)
        },
      ),
      { seed: 152, numRuns: 100 },
    )
    expect(() => parseProviders("codex,claude")).toThrow(
      'Unknown provider "claude". Choose from codex, claude-code, opencode, grok-bot.',
    )
  })

  it("expands ~ to the home folder and names a workspace that does not exist", async () => {
    const home = await realpath(homedir())
    await expect(Effect.runPromise(parseWorkspaces("~"))).resolves.toEqual([home])
    await expect(Effect.runPromise(parseWorkspaces("", '["~/cohall-missing"]'))).rejects.toThrow(
      `Workspace roots must be existing directories: ${join(homedir(), "cohall-missing")} does not exist`,
    )
  })

  it("canonicalizes existing roots and preserves commas in JSON paths", async () => {
    const directory = await temporary()
    const first = join(directory, "cohall,primary")
    const second = join(directory, "cohall-secondary")
    await Promise.all([mkdir(first), mkdir(second)])
    expect(
      await Effect.runPromise(parseWorkspaces("", JSON.stringify([first, second, first]))),
    ).toEqual([first, second])
  })

  it("accepts workspace lists exactly when every entry names an existing directory", async () => {
    const directory = await temporary()
    const file = join(directory, "project.txt")
    const missing = join(directory, "missing")
    await writeFile(file, "a file cannot be a provider working directory")
    for (const first of [directory, file, missing]) {
      for (const second of [directory, file, missing]) {
        const paths = [first, second]
        for (const roots of [
          parseWorkspaces(paths.join(",")),
          parseWorkspaces("", JSON.stringify(paths)),
        ]) {
          const result = Effect.runPromise(roots)
          if (first === directory && second === directory) {
            await expect(result).resolves.toEqual([directory])
          } else {
            await expect(result).rejects.toThrow("Workspace roots must be existing directories")
          }
        }
      }
    }
  })

  it("rejects a symlink that escapes an allowed workspace", async () => {
    const directory = await temporary()
    const root = join(directory, "root")
    const outside = join(directory, "outside")
    await Promise.all([mkdir(root), mkdir(outside)])
    const escape = join(root, "escape")
    await symlink(outside, escape)
    const configuration = DeviceConfiguration.make({
      relayUrl: "http://127.0.0.1:8787",
      token: "test",
      id: DeviceId.make("11111111-1111-4111-8111-111111111111"),
      name: "test",
      workspaces: [root],
    })
    await expect(allowedWorkspace(configuration, escape)).rejects.toThrow("outside")
    await expect(allowedWorkspace(configuration, root)).resolves.toBe(root)
  })

  it("protects provider startup from an authorized workspace replacement", async () => {
    const directory = await temporary()
    const workspace = join(directory, "workspace")
    const moved = join(directory, "moved")
    const outside = join(directory, "outside")
    await Promise.all([mkdir(workspace), mkdir(outside)])
    await writeFile(join(workspace, "marker"), "authorized")
    const configuration = DeviceConfiguration.make({
      relayUrl: "http://127.0.0.1:8787",
      token: "test",
      id: DeviceId.make("11111111-1111-4111-8111-111111111111"),
      name: "test",
      workspaces: [directory],
    })
    const authorized = await openAllowedWorkspace(configuration, workspace)
    try {
      await rename(workspace, moved)
      await symlink(outside, workspace)
      if (platform() !== "linux") {
        await expect(authorized.validate()).rejects.toThrow("changed before provider startup")
        return
      }
      await authorized.validate()
      const result = await promisify(execFile)(
        process.execPath,
        ["-e", 'process.stdout.write(require("node:fs").readFileSync("marker", "utf8"))'],
        { cwd: authorized.cwd },
      )
      expect(result.stdout).toBe("authorized")
    } finally {
      await authorized.close()
    }
  })
})
