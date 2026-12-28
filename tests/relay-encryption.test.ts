import { Database, lockRelay } from "../apps/relay/src/database.ts"
import { openCipher } from "../apps/relay/src/cipher.ts"
import { relayKey } from "../apps/relay/src/keys.ts"
import { encryptRelay, storageStatus } from "../apps/relay/src/storage.ts"
import { testDevice } from "../apps/relay/src/test-fixtures.ts"
import { RelayStore } from "../apps/relay/src/store.ts"
import { backupRelay, restoreRelay } from "../apps/device/src/relay-migration.ts"
import { AttachmentName } from "../packages/protocol/src/index.ts"
import { Effect, ManagedRuntime } from "effect"
import { randomBytes } from "node:crypto"
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { expect, it, onTestFinished, vi } from "vitest"

const fixture = async () => {
  const root = await mkdtemp(join(tmpdir(), "cohall-at-rest-"))
  const source = join(root, "relay")
  const keys = join(root, "keys")
  const database = join(source, "cohall.db")
  const token = "owner-credential-only-for-this-test"
  const backup = join(root, "backup")
  const target = join(root, "new")
  await mkdir(source, { mode: 0o700 })
  onTestFinished(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })
  vi.stubEnv("COHALL_DATA_DIR", source)
  vi.stubEnv("COHALL_TOKEN", token)
  vi.stubEnv("COHALL_RELAY_KEY_DIR", keys)
  vi.stubEnv("COHALL_RELAY_KEY_FILE", undefined)
  return { source, root, keys, database, token, backup, target }
}

it("encrypts live history and WAL, and recovers a running relay's backup with its original credential", async () => {
  const { source, database, token, root, backup, target } = await fixture()
  const runtime = ManagedRuntime.make(RelayStore.layer(database))
  const marker = "synthetic secret in this relay"
  const data = Buffer.from(marker).toString("base64")
  const worker = testDevice()
  try {
    const store = await runtime.runPromise(RelayStore.Service)
    const run = Effect.runSync
    run(store.upsertDevice(worker))
    const invite = run(
      store.createPairing({
        label: "CI",
        roles: ["client"],
        scope: { tasks: "own", targets: [worker.id] },
      }),
    )
    const client = run(store.exchangePairing(invite.token)).credentials[0]
    if (!client) throw new Error("Missing test credential")
    const task = run(
      store.createDelegation(
        { prompt: marker, context: marker, attachments: [{ name: "input", data }] },
        worker.id,
        client.session,
      ),
    )
    run(store.assignTask(task.id))
    run(store.acceptTask(task.id, worker.id))
    run(
      store.finishTask(task.id, worker.id, marker, "provider-session", [{ name: "output", data }]),
    )
    const result = await backupRelay(backup)
    if (!result.key_file) throw new Error("Missing key location")
    const recovery = await readFile(result.key_file, "utf8")
    expect(JSON.stringify(result)).not.toContain(recovery.trim())
    expect((await readdir(backup)).sort()).toEqual(["cohall.db", "manifest.json"])
    expect((await stat(database + "-wal")).size).toBeGreaterThan(0)
    for (const directory of [source, backup]) {
      for (const name of await readdir(directory)) {
        const file = await readFile(join(directory, name))
        for (const value of [marker, token, recovery.trim(), "provider-session", client.token])
          expect(file.includes(value), name).toBe(false)
      }
    }
    expect(() => encryptRelay()).toThrow("already using")
    const keyCopy = join(root, "recovery.key")
    await copyFile(result.key_file, keyCopy)
    vi.stubEnv("COHALL_DATA_DIR", target)
    vi.stubEnv("COHALL_RELAY_KEY_DIR", join(root, "replacement-keys"))
    await expect(restoreRelay(backup)).rejects.toThrow("Missing relay key")
    const restored = await restoreRelay(backup, keyCopy)
    expect(restored.key_file).not.toBe(result.key_file)
    expect(await readFile(join(target, "owner-token"), "utf8")).toBe(token + "\n")
    expect(storageStatus().storage).toBe("encrypted")
    const recovered = ManagedRuntime.make(RelayStore.layer(join(target, "cohall.db")))
    try {
      const copy = await recovered.runPromise(RelayStore.Service)
      expect(run(copy.authenticateSession(client.token, "client"))?.scope).toEqual(
        client.session.scope,
      )
      expect(run(copy.getTask(task.id))).toMatchObject({ prompt: marker, result: marker })
      expect(
        Buffer.from(run(copy.readAttachment(task.id, AttachmentName.make("output")))).toString(),
      ).toBe(marker)
    } finally {
      await recovered.dispose()
    }
  } finally {
    await runtime.dispose()
  }
})

it("rejects incorrect keys, modified credentials and swapped or truncated snapshots before publishing a restore", async () => {
  const { database, root, backup, target } = await fixture()
  const source = new Database(database, { initializeRelay: true })
  source.exec("CREATE TABLE sample(id);INSERT INTO sample VALUES(1)")
  const result = await backupRelay(backup)
  source.exec("INSERT INTO sample VALUES (2)")
  const second = join(root, "other")
  await backupRelay(second)
  source.close()
  const wrong = join(root, "wrong")
  await writeFile(wrong, randomBytes(32).toString("hex"), { mode: 0o600 })
  vi.stubEnv("COHALL_DATA_DIR", target)
  await expect(restoreRelay(backup, wrong)).rejects.toThrow("Wrong relay key")
  const manifest = join(backup, "manifest.json")
  const original = await readFile(manifest, "utf8")
  const tampered = original.replace(
    /("ciphertext": ")([0-9a-f])/,
    (_, prefix: string, digit: string) => prefix + (digit === "0" ? "1" : "0"),
  )
  await writeFile(manifest, tampered)
  await expect(restoreRelay(backup)).rejects.toThrow("authentication failed")
  await writeFile(manifest, original)
  const archive = join(backup, "cohall.db")
  await copyFile(join(second, "cohall.db"), archive)
  await expect(restoreRelay(backup)).rejects.toThrow("checksum")
  await writeFile(archive, (await readFile(archive)).subarray(0, 4096))
  await expect(restoreRelay(backup)).rejects.toThrow("checksum")
  expect(await readdir(root)).not.toContain("new")
  expect((await readdir(root)).some((name) => name.startsWith(".new.restore-"))).toBe(false)
  if (!result.key_file) throw new Error("Missing key location")
  const before = await readFile(database)
  vi.stubEnv("COHALL_DATA_DIR", join(root, "relay"))
  vi.stubEnv("COHALL_RELAY_KEY_FILE", wrong)
  expect(() => new Database(database, { initializeRelay: true })).toThrow("Wrong relay key")
  vi.stubEnv("COHALL_RELAY_KEY_FILE", undefined)
  await rename(result.key_file, join(root, "safe"))
  expect(() => new Database(database, { initializeRelay: true })).toThrow("Missing relay key")
  expect((await readFile(database)).equals(before)).toBe(true)
  await expect(stat(result.key_file)).rejects.toMatchObject({ code: "ENOENT" })
})

it("preserves a legacy relay until offline conversion and can export for older versions", async () => {
  const { database, backup, source, keys } = await fixture()
  const scheduledBackup = backup + "-scheduled"
  const db = new DatabaseSync(database)
  db.exec(
    `PRAGMA journal_mode=WAL;
     CREATE TABLE tasks(id INTEGER PRIMARY KEY,prompt);
     CREATE TABLE devices(id); CREATE TABLE messages(id); CREATE TABLE threads(id);
     INSERT INTO tasks VALUES(1,'still queued')`,
  )
  const lock = lockRelay(database)
  try {
    expect(() => encryptRelay()).toThrow("already using")
    expect(storageStatus()).toMatchObject({
      storage: "plaintext",
      next: expect.stringMatching(/backups.*unchanged/i),
    })
    const scheduled = await backupRelay(scheduledBackup)
    expect(scheduled).toMatchObject({
      encrypted: false,
      warning: expect.stringContaining("plaintext"),
    })
    expect(await readdir(source)).not.toContain("cohall.key-id")
    await expect(stat(keys)).rejects.toMatchObject({ code: "ENOENT" })
  } finally {
    lock.close()
    db.close()
  }
  expect(encryptRelay()).toMatchObject({
    changed: true,
    storage: "encrypted",
    next: expect.stringMatching(/plaintext backups.*owner token/i),
  })
  const originalBackup = join(scheduledBackup, "cohall.db")
  expect((await readFile(originalBackup)).includes("still queued")).toBe(true)
  expect(encryptRelay().changed).toBe(false)
  expect((await readFile(database)).includes("still queued")).toBe(false)
  const reopened = openCipher(database, relayKey(source), { readonly: true })
  try {
    expect(reopened.pragma("temp_store", { simple: true })).toBe(2)
    expect(reopened.prepare("SELECT prompt FROM tasks").get()).toEqual({ prompt: "still queued" })
  } finally {
    reopened.close()
  }
  await backupRelay(backup, { plaintext: true })
  const legacy = new DatabaseSync(join(backup, "cohall.db"), { readOnly: true })
  try {
    expect(legacy.prepare("SELECT prompt FROM tasks").get()).toEqual({ prompt: "still queued" })
  } finally {
    legacy.close()
  }
})

it.skipIf(process.platform === "win32")(
  "accepts a private mounted key and refuses publicly readable keys or keys inside the data",
  async () => {
    const { root, source, database } = await fixture()
    const file = join(root, "service-key")
    await writeFile(file, randomBytes(32).toString("hex"))
    await chmod(file, 0o644)
    vi.stubEnv("COHALL_RELAY_KEY_FILE", file)
    const create = () => new Database(database, { initializeRelay: true })
    expect(create).toThrow("private")
    await chmod(file, 0o440)
    const link = join(root, "symlink")
    await symlink(file, link)
    vi.stubEnv("COHALL_RELAY_KEY_FILE", undefined)
    vi.stubEnv("COHALL_RELAY_KEY_DIR", join(source, "keys"))
    expect(create).toThrow("outside")
    await expect(stat(database)).rejects.toMatchObject({ code: "ENOENT" })
    expect(await readdir(source)).toEqual([])
    vi.stubEnv("COHALL_RELAY_KEY_FILE", link)
    const db = create()
    db.exec("CREATE TABLE data(id)")
    db.close()
    expect(storageStatus()).toMatchObject({ storage: "encrypted", key_file: link })
    const backup = join(root, "mounted-backup")
    await backupRelay(backup)
    vi.stubEnv("COHALL_RELAY_KEY_FILE", undefined)
    vi.stubEnv("COHALL_RELAY_KEY_DIR", join(root, "replacement-keys"))
    vi.stubEnv("COHALL_DATA_DIR", join(root, "restored"))
    const restored = await restoreRelay(backup, link)
    expect(restored.key_file).not.toBe(link)
    expect(storageStatus().storage).toBe("encrypted")
  },
)

it("checks recovery key locations before creating a restore directory", async () => {
  const { database, backup, target } = await fixture()
  const source = new DatabaseSync(database)
  source.exec("CREATE TABLE data(id)")
  source.close()
  await backupRelay(backup)
  vi.stubEnv("COHALL_DATA_DIR", target)
  for (const parent of [target, backup]) {
    vi.stubEnv("COHALL_RELAY_KEY_DIR", join(parent, "private", "keys"))
    await expect(restoreRelay(backup)).rejects.toThrow("outside")
    await expect(stat(join(parent, "private"))).rejects.toMatchObject({ code: "ENOENT" })
    await expect(stat(target)).rejects.toMatchObject({ code: "ENOENT" })
  }
})

it.skipIf(process.platform === "win32")(
  "can still read a linked legacy relay without replacing the link or encrypting unrelated data",
  async () => {
    const { database, root, source } = await fixture()
    const original = join(root, "original")
    const db = new DatabaseSync(original)
    db.exec("CREATE TABLE sample(value);INSERT INTO sample VALUES (123)")
    db.close()
    await symlink(original, database)
    const linked = new Database(database, { initializeRelay: true })
    try {
      expect(linked.query("SELECT value FROM sample").get()).toEqual({ value: 123 })
    } finally {
      linked.close()
    }
    expect(() => encryptRelay()).toThrow("linked relay database")
    await rm(database)
    await rename(original, database)
    expect(() => encryptRelay()).toThrow("Expected a Cohall relay database")
    expect(await readdir(source)).not.toContain("cohall.key-id")
    expect(storageStatus().storage).toBe("plaintext")
  },
)
