import { spawnSync } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, onTestFinished } from "vitest"

it("saves why a background worker stopped and keeps the log small", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-worker-log-"))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const config = join(directory, "config.json")
  const log = `${config}.log`
  const run = (command: string) =>
    spawnSync(process.execPath, ["bin/cohall.js", command], {
      encoding: "utf8",
      env: { ...process.env, COHALL_CONFIG: config, COHALL_RELAY_URL: "http://127.0.0.1:9" },
    })
  await writeFile(config, "not JSON")
  const { status, stderr } = run("device")
  expect(status).toBe(1)
  const saved = await readFile(log, "utf8")
  expect(saved).toBe(stderr)
  expect(saved).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z \{\n {2}"error": ".*config\.json/)

  run("device")
  expect((await readFile(log, "utf8")).startsWith(saved)).toBe(true)

  await writeFile(log, "x".repeat(1024 * 1024 + 1))
  run("device")
  expect(await readFile(`${log}.old`, "utf8")).toHaveLength(1024 * 1024 + 1)
  expect((await readFile(log, "utf8")).length).toBeLessThan(1_000)

  await rm(config)
  expect(JSON.parse(run("doctor").stdout)).toMatchObject({ worker_log: log })
})
