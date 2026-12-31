import { execFile, spawn } from "node:child_process"
import { mkdtemp, open, readFile, rm } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, onTestFinished } from "vitest"

const cli = join(process.cwd(), "bin/cohall.js")

const serveTask = async (status: "completed" | "running" = "completed") => {
  const id = "11111111-1111-4111-8111-111111111111"
  const at = "2026-01-01T00:00:00.000Z"
  const task = {
    id,
    threadId: id,
    targetDeviceId: id,
    provider: "codex",
    status,
    result: "r".repeat(100_000),
    createdAt: at,
    updatedAt: at,
    ...(status === "completed" ? { completedAt: at, inboxPending: false } : {}),
  }
  const polled = Promise.withResolvers<void>()
  const relay = createServer((request, response) => {
    if (request.url?.includes("wait=")) polled.resolve()
    response.end(request.url?.endsWith("/report.txt") ? task.result : JSON.stringify(task))
  })
  const directory = await mkdtemp(join(tmpdir(), "cohall-output-"))
  onTestFinished(async () => {
    relay.closeAllConnections()
    relay.close()
    await rm(directory, { recursive: true, force: true })
  })
  await new Promise<void>((resolve) => relay.listen(0, "127.0.0.1", resolve))
  const env = {
    PATH: process.env.PATH ?? "",
    COHALL_CONFIG: join(directory, "client.json"),
    COHALL_RELAY_URL: `http://127.0.0.1:${(relay.address() as AddressInfo).port}`,
    COHALL_CLIENT_TOKEN: "output-test-token",
  }
  return { id, directory, env, polled: polled.promise }
}

it.skipIf(process.platform === "win32")(
  "reports a full disk without losing the result or leaving half a file behind",
  async () => {
    const { id, directory, env } = await serveTask()
    const path = join(directory, "output")
    const limited = async (command: string): Promise<unknown> => {
      const { code, stderr } = await new Promise<{ code: unknown; stderr: string }>((resolve) =>
        execFile(
          "bash",
          [
            "--norc",
            "-c",
            `trap '' XFSZ; ulimit -f 8; exec "$0" "$1" ${command}`,
            process.execPath,
            cli,
            path,
          ],
          { env },
          (error, _stdout, stderr) => resolve({ code: error?.code, stderr }),
        ),
      )
      expect(code).toBe(1)
      return JSON.parse(stderr)
    }
    expect(await limited(`download ${id} report.txt --output "$2"`)).toEqual({
      error: expect.stringContaining("EFBIG"),
    })
    await expect(readFile(path)).rejects.toMatchObject({ code: "ENOENT" })
    expect(await limited(`wait ${id} > "$2"`)).toEqual({
      error: expect.stringMatching(new RegExp(`EFBIG.*cohall status ${id}`)),
    })
  },
)

it("appends whole results to a file and exits quietly when its reader leaves", async () => {
  const { id, directory, env } = await serveTask()
  const path = join(directory, "results.json")
  const file = await open(path, "a")
  const run = (stdout: number | "pipe") => {
    const child = spawn(process.execPath, [cli, "status", id], {
      env,
      stdio: ["ignore", stdout, "pipe"],
    })
    let stderr = ""
    child.stderr?.on("data", (chunk) => (stderr += String(chunk)))
    if (stdout === "pipe") child.stdout?.destroy()
    return new Promise((resolve) => child.once("close", (code) => resolve({ code, stderr })))
  }
  const quiet = { code: 0, stderr: "" }
  try {
    expect(await run(file.fd)).toEqual(quiet)
    expect(await run(file.fd)).toEqual(quiet)
    expect(await run("pipe")).toEqual(quiet)
  } finally {
    await file.close()
  }
  const [first, second] = (await readFile(path, "utf8")).split("\n}\n")
  expect(JSON.parse(`${first}}`)).toMatchObject({ task_id: id, result: "r".repeat(100_000) })
  expect(second).toBe(first)
})

it.skipIf(process.platform === "win32")(
  "says how to get the result when an agent's shell stops a waiting command",
  async () => {
    const { id, env, polled } = await serveTask("running")
    const child = spawn(process.execPath, [cli, "send", "--target", id, "Run the tests"], {
      env,
      stdio: ["ignore", "ignore", "pipe"],
    })
    let stderr = ""
    child.stderr.on("data", (chunk) => (stderr += String(chunk)))
    const closed = new Promise((resolve) => child.once("close", (_, signal) => resolve(signal)))
    await polled
    child.kill("SIGTERM")
    expect(await closed).toBe("SIGTERM")
    expect(stderr).toContain(`Resume with cohall wait ${id}`)
  },
)
