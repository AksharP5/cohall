import { Database } from "../../relay/src/database.ts"
import { RelayClient, exchangePairing } from "@cohall/client"
import { Device, DeviceId, SocketEvent, now, version } from "@cohall/protocol"
import { Effect } from "effect"
import { startRelay } from "../../relay/src/test-process.ts"
import { once } from "node:events"
import { createServer } from "node:http"
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { WebSocket, WebSocketServer } from "ws"
import { afterEach, describe, expect, it, vi } from "vitest"
import { StoredConfiguration, readStoredConfiguration, writeStoredConfiguration } from "./config.ts"
import { ownsPrivateGroup } from "./private-group.ts"
import { backupRelay, restoreRelay } from "./relay-migration.ts"
import { switchRelay } from "./relay-switch.ts"

vi.mock("./private-group.ts", { spy: true })

const directories: Array<string> = []

const temporary = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-relay-migration-"))
  directories.push(directory)
  vi.stubEnv("COHALL_CONFIG", join(directory, "config.json"))
  for (const name of [
    "COHALL_RELAY_URL",
    "COHALL_CLIENT_TOKEN",
    "COHALL_DEVICE_TOKEN",
    "COHALL_DEVICE_ID",
  ])
    vi.stubEnv(name, undefined)
  return directory
}

afterEach(async () => {
  vi.mocked(ownsPrivateGroup).mockReset()
  vi.unstubAllEnvs()
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })))
})

describe("relay migration", () => {
  it("backs up current rows without copying deleted task content from unused pages", async () => {
    const root = await temporary()
    const source = join(root, "source")
    const backup = join(root, "backup")
    await mkdir(source)
    vi.stubEnv("COHALL_DATA_DIR", source)
    vi.stubEnv("COHALL_TOKEN", "x".repeat(64))
    const database = new DatabaseSync(join(source, "cohall.db"))
    const marker = "pruned task content"
    try {
      database.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA secure_delete = OFF;
        CREATE TABLE tasks (id TEXT PRIMARY KEY, prompt TEXT NOT NULL);
      `)
      database.prepare("INSERT INTO tasks VALUES ('old', ?)").run(marker.repeat(4096))
      database.exec("DELETE FROM tasks; INSERT INTO tasks VALUES ('new', 'still queued')")
      await backupRelay(backup, { plaintext: true })
    } finally {
      database.close()
    }

    const path = join(backup, "cohall.db")
    expect((await readFile(path)).includes(marker)).toBe(false)
    const snapshot = new DatabaseSync(path, { readOnly: true })
    try {
      expect(snapshot.prepare("SELECT prompt FROM tasks").all()).toEqual([
        { prompt: "still queued" },
      ])
    } finally {
      snapshot.close()
    }
  })

  it.each(
    ["wal", "delete"].flatMap((journal) =>
      ["environment", "file-lf", "file-crlf"].map((source) => ({ journal, source })),
    ),
  )(
    "round-trips a $journal relay with a maximum-length $source credential",
    async ({ journal, source: credentialSource }) => {
      const root = await temporary()
      const source = join(root, "source")
      const backup = join(root, "backup")
      const target = join(root, "target")
      await mkdir(source)
      const encrypted = journal === "wal"
      const database = new Database(join(source, "cohall.db"), { initializeRelay: encrypted })
      database.exec(`PRAGMA journal_mode = ${journal}`)
      database.exec("CREATE TABLE sample (value TEXT NOT NULL); INSERT INTO sample VALUES ('kept')")
      database.close()
      const token = credentialSource === "file-lf" ? "\\".repeat(512) : "é".repeat(256)
      const newline = credentialSource === "file-crlf" ? "\r\n" : "\n"
      await writeFile(
        join(source, "owner-token"),
        `${credentialSource === "environment" ? "unused".repeat(8) : token}${newline}`,
        { mode: 0o600 },
      )
      vi.stubEnv("COHALL_TOKEN", credentialSource === "environment" ? token : undefined)

      vi.stubEnv("COHALL_DATA_DIR", source)
      const backedUp = await backupRelay(backup)
      expect(backedUp.warning).toContain("credentials")
      expect(backedUp.encrypted).toBe(encrypted)
      expect((await readdir(backup)).sort()).toEqual([
        "cohall.db",
        "manifest.json",
        ...(encrypted ? [] : ["owner-token"]),
      ])

      vi.stubEnv("COHALL_DATA_DIR", target)
      const restored = await restoreRelay(backup)
      expect(restored.data_directory).toBe(target)
      expect(await readFile(join(target, "owner-token"), "utf8")).toBe(`${token}\n`)
      await expect(readFile(join(target, "migration-manifest.json"), "utf8")).resolves.toContain(
        `"formatVersion": ${encrypted ? 2 : 1}`,
      )
      const restoredDatabase = new Database(join(target, "cohall.db"))
      expect(restoredDatabase.encrypted).toBe(true)
      expect(restoredDatabase.query("SELECT value FROM sample").get()).toEqual({ value: "kept" })
      restoredDatabase.close()
    },
  )

  it("says which setting points a backup at a relay with its own service environment", async () => {
    const root = await temporary()
    vi.stubEnv("COHALL_TOKEN", undefined)
    vi.stubEnv("COHALL_DATA_DIR", root)
    await expect(backupRelay(join(root, "backup"))).rejects.toThrow("Set COHALL_DATA_DIR")
    new DatabaseSync(join(root, "cohall.db")).close()
    await expect(backupRelay(join(root, "backup"))).rejects.toThrow("Set COHALL_TOKEN")
  })

  it("refuses to overwrite an existing relay data directory", async () => {
    const root = await temporary()
    const source = join(root, "source")
    const backup = join(root, "backup")
    const target = join(root, "target")
    await mkdir(source)
    const database = new DatabaseSync(join(source, "cohall.db"))
    database.exec("CREATE TABLE sample (value TEXT NOT NULL)")
    database.close()
    await writeFile(join(source, "owner-token"), `${"x".repeat(64)}\n`)

    vi.stubEnv("COHALL_DATA_DIR", source)
    await backupRelay(backup)
    await mkdir(target)
    vi.stubEnv("COHALL_DATA_DIR", target)
    await expect(restoreRelay(backup)).rejects.toThrow("already exists")
  })

  it.skipIf(process.platform === "win32")(
    "rejects unsafe backup parents before writing relay secrets",
    async () => {
      const root = await temporary()
      const source = join(root, "source")
      const shared = join(root, "shared")
      await Promise.all([mkdir(source), mkdir(shared)])
      await chmod(shared, 0o777)
      const database = new DatabaseSync(join(source, "cohall.db"))
      database.exec("CREATE TABLE sample (value TEXT NOT NULL)")
      database.close()
      await writeFile(join(source, "owner-token"), `${"x".repeat(64)}\n`)

      vi.stubEnv("COHALL_DATA_DIR", source)
      await expect(backupRelay(join(shared, "backup"))).rejects.toThrow(
        "must not be group- or world-writable",
      )
      await expect(readFile(join(shared, "backup", "owner-token"), "utf8")).rejects.toThrow()
    },
  )

  it.skipIf(process.platform === "win32")(
    "backs up beneath a folder writable only by the user's own group",
    async () => {
      const root = await temporary()
      const source = join(root, "source")
      const backups = join(root, "backups")
      await Promise.all([mkdir(source), mkdir(backups)])
      await chmod(backups, 0o775)
      const database = new DatabaseSync(join(source, "cohall.db"))
      database.exec("CREATE TABLE sample (value TEXT NOT NULL)")
      database.close()
      await writeFile(join(source, "owner-token"), `${"x".repeat(64)}\n`)
      vi.stubEnv("COHALL_DATA_DIR", source)

      vi.mocked(ownsPrivateGroup).mockResolvedValue(false)
      await expect(backupRelay(join(backups, "shared"))).rejects.toThrow("group- or world-writable")
      vi.mocked(ownsPrivateGroup).mockResolvedValue(true)
      await backupRelay(join(backups, "private"), { plaintext: true })
      await expect(readFile(join(backups, "private", "owner-token"), "utf8")).resolves.toBe(
        `${"x".repeat(64)}\n`,
      )
    },
  )

  it.skipIf(process.platform === "win32")("rejects symlinked backup members", async () => {
    const root = await temporary()
    const source = join(root, "source")
    const backup = join(root, "backup")
    const target = join(root, "target")
    await mkdir(source)
    const database = new DatabaseSync(join(source, "cohall.db"))
    database.exec("CREATE TABLE sample (value TEXT NOT NULL)")
    database.close()
    await writeFile(join(source, "owner-token"), `${"x".repeat(64)}\n`)

    vi.stubEnv("COHALL_DATA_DIR", source)
    await backupRelay(backup, { plaintext: true })
    await rm(join(backup, "owner-token"))
    await symlink(join(source, "owner-token"), join(backup, "owner-token"))
    vi.stubEnv("COHALL_DATA_DIR", target)
    await expect(restoreRelay(backup)).rejects.toThrow("must be a regular file")
  })

  it("verifies the saved pairing and a separate environment pairing before switching", async () => {
    const root = await temporary()
    const verified: Array<string> = []
    const savedId = DeviceId.make("11111111-1111-4111-8111-111111111111")
    const overrideId = DeviceId.make("22222222-2222-4222-8222-222222222222")
    vi.stubEnv("COHALL_DEVICE_ID", overrideId)
    vi.stubEnv("COHALL_DEVICE_TOKEN", "override-token")

    await writeStoredConfiguration(
      StoredConfiguration.make({
        version: 1,
        relayUrl: "https://old.example",
        deviceId: savedId,
        deviceName: "workstation",
        workspaces: [root],
        clientToken: "client-token",
        deviceToken: "device-token",
      }),
    )
    const result = await switchRelay({
      relayUrl: "https://new.example/",
      restart: true,
      verifyClient: (relayUrl, token) => {
        verified.push(`client:${relayUrl}:${token}`)
        return Promise.resolve()
      },
      verifyDevice: (relayUrl, token) => {
        verified.push(`device:${relayUrl}:${token}`)
        return Promise.resolve(token === "override-token" ? overrideId : savedId)
      },
      restartService: () =>
        Promise.resolve({ running: true, restarted: true, service: "cohall-device.service" }),
    })

    expect(result).toMatchObject({
      updated: true,
      relay_url: "https://new.example",
      verified_roles: ["client", "device"],
      service: { running: true, restarted: true },
    })
    expect(verified).toEqual([
      "client:https://new.example:client-token",
      "device:https://new.example:device-token",
      "device:https://new.example:override-token",
    ])
    await expect(readStoredConfiguration()).resolves.toMatchObject({
      relayUrl: "https://new.example",
      deviceId: savedId,
      clientToken: "client-token",
      deviceToken: "device-token",
    })
  })

  it.each(["restart failure", "--no-restart"])(
    "restarts a worker on the saved relay after %s",
    async (firstAttempt) => {
      const root = await temporary()
      const events: Array<string> = []
      let attempts = 0

      await writeStoredConfiguration(
        StoredConfiguration.make({
          version: 1,
          relayUrl: "https://old.example",
          deviceId: DeviceId.make("11111111-1111-4111-8111-111111111111"),
          deviceName: "workstation",
          workspaces: [root],
          clientToken: "client-token",
          deviceToken: "device-token",
        }),
      )
      const options = {
        relayUrl: "https://new.example",
        restart: true,
        verifyClient: async () => {
          events.push("client verified")
        },
        verifyDevice: async () => {
          events.push("device verified")
        },
        restartService: async () => {
          events.push("restart")
          attempts += 1
          if (firstAttempt === "restart failure" && attempts === 1) {
            throw new Error("transient restart failure")
          }
          return { running: true, restarted: true, service: "cohall-device.service" }
        },
      }
      const first = await switchRelay({ ...options, restart: firstAttempt !== "--no-restart" })
      expect(first.updated).toBe(true)
      expect(first.service.restarted).toBe(false)
      if (firstAttempt === "restart failure") {
        expect(first.warning).toContain("transient restart failure")
      }
      await expect(readStoredConfiguration()).resolves.toMatchObject({
        relayUrl: options.relayUrl,
      })
      events.length = 0

      const retry = await switchRelay(options)
      expect(retry).toMatchObject({ updated: false, service: { running: true, restarted: true } })
      expect(retry.warning).toBeUndefined()
      expect(events).toEqual(["client verified", "device verified", "restart"])
      expect(attempts).toBe(firstAttempt === "restart failure" ? 2 : 1)
      events.length = 0

      await switchRelay({ ...options, restart: false })
      expect(events).toEqual(["client verified", "device verified"])
    },
  )

  it.each(["settings", "credentials"] as const)(
    "rejects a relay switch when %s change during verification",
    async (change) => {
      const root = await temporary()
      const configuration = StoredConfiguration.make({
        version: 1,
        relayUrl: "https://old.example",
        deviceId: DeviceId.make("11111111-1111-4111-8111-111111111111"),
        deviceName: "workstation",
        workspaces: [root],
        providers: ["codex"],
        clientToken: "client-token",
        deviceToken: "device-token",
      })
      const changed = StoredConfiguration.make({
        ...configuration,
        ...(change === "settings"
          ? { deviceName: "renamed", providers: ["claude-code"] }
          : { clientToken: "new-client-token", deviceToken: "new-device-token" }),
      })
      const restartService = vi.fn().mockResolvedValue({ running: true, restarted: true })

      await writeStoredConfiguration(configuration)
      await expect(
        switchRelay({
          relayUrl: "https://new.example",
          restart: true,
          verifyClient: async () => undefined,
          verifyDevice: async () => writeStoredConfiguration(changed),
          restartService,
        }),
      ).rejects.toThrow("configuration changed")
      await expect(readStoredConfiguration()).resolves.toEqual(changed)
      expect(restartService).not.toHaveBeenCalled()
    },
  )

  it("leaves the current relay untouched on rejection and checks only one page on retry", async () => {
    await temporary()

    await writeStoredConfiguration(
      StoredConfiguration.make({
        version: 1,
        relayUrl: "https://old.example",
        deviceId: DeviceId.make("11111111-1111-4111-8111-111111111111"),
        deviceName: "client",
        workspaces: [],
        clientToken: "client-token",
      }),
    )
    const pages: Array<Record<string, string>> = []
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://localhost")
      pages.push(Object.fromEntries(url.searchParams))
      if (pages.length === 1 || request.headers.authorization !== "Bearer client-token") {
        response.writeHead(401).end(JSON.stringify({ error: "Unauthorized" }))
        return
      }
      const id = "11111111-1111-4111-8111-111111111111"
      response.end(
        JSON.stringify({
          devices: [{ id, name: "one", status: "online", version }],
          nextCursor: id,
        }),
      )
    })
    try {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const address = server.address()
      if (address === null || typeof address === "string")
        throw new Error("Expected a TCP listener")
      const options = { relayUrl: `http://127.0.0.1:${address.port}`, restart: false }
      await expect(switchRelay(options)).rejects.toMatchObject({ status: 401 })
      await expect(readStoredConfiguration()).resolves.toMatchObject({
        relayUrl: "https://old.example",
      })
      await expect(switchRelay(options)).resolves.toMatchObject({
        updated: true,
        verified_roles: ["client"],
      })
      expect(pages).toEqual([
        { view: "versions", limit: "1" },
        { view: "versions", limit: "1" },
      ])
    } finally {
      server.close()
    }
  })

  it("refuses remote HTTP before forwarding a stored credential", async () => {
    await temporary()
    let verified = false

    await writeStoredConfiguration(
      StoredConfiguration.make({
        version: 1,
        relayUrl: "https://old.example",
        deviceId: DeviceId.make("11111111-1111-4111-8111-111111111111"),
        deviceName: "client",
        workspaces: [],
        clientToken: "client-token",
      }),
    )
    await expect(
      switchRelay({
        relayUrl: "http://relay.example",
        restart: false,
        verifyClient: () => {
          verified = true
          return Promise.resolve()
        },
      }),
    ).rejects.toThrow("Refusing to send stored credentials over remote HTTP")
    expect(verified).toBe(false)
    await expect(readStoredConfiguration()).resolves.toMatchObject({
      relayUrl: "https://old.example",
    })

    await expect(
      switchRelay({
        relayUrl: "http://relay.example",
        restart: false,
        allowHttp: true,
        verifyClient: () => {
          verified = true
          return Promise.resolve()
        },
      }),
    ).resolves.toMatchObject({ updated: true, relay_url: "http://relay.example" })
    expect(verified).toBe(true)
  })

  it.each([401, 404])("verifies legacy device credentials after HTTP %s", async (status) => {
    const root = await temporary()
    const server = createServer((_request, response) => {
      response.writeHead(status, { "content-type": "application/json" })
      response.end(JSON.stringify({ error: "Legacy relay has no credential probe" }))
    })
    const sockets = new WebSocketServer({ noServer: true })
    let requestedPath: string | undefined
    server.on("upgrade", (request, socket, head) => {
      requestedPath = request.url
      sockets.handleUpgrade(request, socket, head, (websocket) => {
        sockets.emit("connection", websocket, request)
      })
    })
    sockets.on("connection", (socket) => {
      socket.once("message", () => {
        socket.send(
          JSON.stringify(
            SocketEvent.make({ _tag: "Connected", serverVersion: version, connectedAt: now() }),
          ),
        )
      })
    })

    try {
      await writeStoredConfiguration(
        StoredConfiguration.make({
          version: 1,
          relayUrl: "https://old.example",
          deviceId: DeviceId.make("11111111-1111-4111-8111-111111111111"),
          deviceName: "device",
          workspaces: [root],
          deviceToken: "device-token",
        }),
      )
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const address = server.address()
      if (address === null || typeof address === "string") {
        throw new Error("Expected a TCP listener")
      }
      await expect(
        switchRelay({ relayUrl: `http://127.0.0.1:${address.port}`, restart: false }),
      ).resolves.toMatchObject({ updated: true, verified_roles: ["device"] })
      expect(requestedPath).toBe("/ws/device")
    } finally {
      for (const socket of sockets.clients) {
        socket.terminate()
      }
      await new Promise<void>((resolve) => server.close(() => resolve()))
      sockets.close()
    }
  })

  it("switches a connected worker's relay address without taking its credential connection", async () => {
    const root = await temporary()
    const ownerToken = "relay-switch-test-owner-token".padEnd(64, "0")
    const { relay, port, baseUrl: relayUrl } = await startRelay(join(root, "relay"), ownerToken)
    const alias = `http://localhost:${port}`
    const exited = once(relay, "exit")
    const owner = RelayClient.make({ baseUrl: relayUrl, token: ownerToken })
    let worker: WebSocket | undefined
    try {
      const invite = await Effect.runPromise(
        owner.createPairing({ label: "Switching worker", roles: ["client", "device"] }),
      )
      const paired = await Effect.runPromise(exchangePairing(relayUrl, { token: invite.token }))
      const clientCredential = paired.credentials.find((entry) => entry.session.role === "client")
      const deviceCredential = paired.credentials.find((entry) => entry.session.role === "device")
      const deviceId = deviceCredential?.session.deviceId
      if (
        clientCredential === undefined ||
        deviceCredential === undefined ||
        deviceId === undefined
      )
        throw new Error("Expected paired worker credentials")
      const workerClient = RelayClient.make({ baseUrl: relayUrl, token: deviceCredential.token })
      expect(await Effect.runPromise(workerClient.verifyDeviceCredential())).toMatchObject({
        deviceId,
        device: null,
      })
      const configuration = StoredConfiguration.make({
        version: 1,
        relayUrl,
        deviceId,
        deviceName: "switching-worker",
        workspaces: [root],
        clientToken: clientCredential.token,
        deviceToken: deviceCredential.token,
      })
      const wrongId = DeviceId.make("22222222-2222-4222-8222-222222222222")
      const restartService = vi.fn().mockResolvedValue({ running: true, restarted: true })
      const mismatched = StoredConfiguration.make({ ...configuration, deviceId: wrongId })
      await writeStoredConfiguration(mismatched)
      await expect(switchRelay({ relayUrl: alias, restart: true, restartService })).rejects.toThrow(
        "do not match",
      )
      expect(await readStoredConfiguration()).toEqual(mismatched)
      expect(restartService).not.toHaveBeenCalled()
      await writeStoredConfiguration(configuration)
      worker = new WebSocket(`${relayUrl.replace("http", "ws")}/ws/device`)
      await once(worker, "open")
      const connected = once(worker, "message")
      worker.send(JSON.stringify({ _tag: "Authenticate", token: deviceCredential.token }))
      const [message] = await connected
      expect(JSON.parse(message.toString())._tag).toBe("Connected")
      worker.send(
        JSON.stringify({
          _tag: "DeviceHello",
          device: Device.make({
            id: deviceId,
            name: configuration.deviceName,
            hostname: "localhost",
            platform: "linux",
            architecture: process.arch,
            providers: ["codex"],
            capabilities: [],
            workspaces: [],
            version,
            status: "online",
            lastSeenAt: now(),
          }),
        }),
      )
      await vi.waitFor(async () => {
        expect((await Effect.runPromise(owner.devices()))[0]?.status).toBe("online")
      })
      vi.stubEnv("COHALL_DEVICE_ID", wrongId)
      await expect(switchRelay({ relayUrl: alias, restart: true, restartService })).rejects.toThrow(
        "do not match",
      )
      expect(await readStoredConfiguration()).toEqual(configuration)
      expect(restartService).not.toHaveBeenCalled()
      vi.stubEnv("COHALL_DEVICE_ID", undefined)
      await expect(switchRelay({ relayUrl, restart: false })).resolves.toMatchObject({
        updated: false,
        verified_roles: ["client", "device"],
      })
      await expect(switchRelay({ relayUrl: alias, restart: false })).resolves.toMatchObject({
        updated: true,
        relay_url: alias,
        verified_roles: ["client", "device"],
      })
      expect(worker.readyState).toBe(WebSocket.OPEN)
      expect((await Effect.runPromise(owner.devices()))[0]?.status).toBe("online")

      const probe = (token?: string) =>
        fetch(`${relayUrl}/api/device/credential`, {
          headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
        })
      expect((await probe(ownerToken)).status).toBe(200)
      expect((await probe()).status).toBe(401)
      expect((await probe(clientCredential.token)).status).toBe(401)
      await writeStoredConfiguration(
        StoredConfiguration.make({
          ...configuration,
          relayUrl: alias,
          deviceToken: clientCredential.token,
        }),
      )
      await expect(switchRelay({ relayUrl, restart: false })).rejects.toThrow()
      await expect(readStoredConfiguration()).resolves.toMatchObject({ relayUrl: alias })
      expect(worker.readyState).toBe(WebSocket.OPEN)

      const closed = once(worker, "close")
      await Effect.runPromise(owner.revokeAuthSession(deviceCredential.session.id))
      await closed
      expect((await probe(deviceCredential.token)).status).toBe(401)
      await writeStoredConfiguration(
        StoredConfiguration.make({ ...configuration, relayUrl: alias }),
      )
      await expect(switchRelay({ relayUrl, restart: false })).rejects.toThrow()
      await expect(readStoredConfiguration()).resolves.toMatchObject({ relayUrl: alias })
    } finally {
      worker?.terminate()
      if (relay.exitCode === null) relay.kill("SIGKILL")
      await exited
    }
  })
})
