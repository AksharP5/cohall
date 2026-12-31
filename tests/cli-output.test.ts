import { execFile, spawn } from "node:child_process"
import { mkdtemp, open, readFile, rm } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { expect, it, onTestFinished } from "vitest"

const cli = join(process.cwd(), "bin/cohall.js")

const otherTaskId = "22222222-2222-4222-8222-222222222222"

const serveTask = async (
  status: "completed" | "running" = "completed",
  receiptStatus = 200,
  receiptId?: string,
) => {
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
    ...(status === "completed" ? { completedAt: at, inboxPending: true } : {}),
  }
  const polled = Promise.withResolvers<void>()
  let receipts = 0
  const relay = createServer((request, response) => {
    if (request.url?.startsWith("/api/inbox/")) {
      receipts++
      response.statusCode = receiptStatus
      response.end(
        JSON.stringify(
          receiptStatus === 200 ? { id: receiptId ?? id, status } : { error: "Unavailable" },
        ),
      )
      return
    }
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
  return { id, directory, env, polled: polled.promise, receipts: () => receipts }
}

it("rejects a different task before printing its answer or clearing its inbox entry", async () => {
  const { env, receipts } = await serveTask()
  await expect(
    promisify(execFile)(process.execPath, [cli, "wait", otherTaskId], { env }),
  ).rejects.toMatchObject({
    code: 1,
    stdout: "",
    stderr: expect.stringContaining(`Relay returned a different task than ${otherTaskId}`),
  })
  expect(receipts()).toBe(0)
})

it.each([
  [403, "Unavailable"],
  [404, "Unavailable"],
  [200, "different task"],
] as const)("warns on stderr when the receipt is invalid (%i, %s)", async (status, message) => {
  const { id, env } = await serveTask("completed", status, otherTaskId)
  const { stdout, stderr } = await promisify(execFile)(process.execPath, [cli, "wait", id], { env })
  const result = JSON.parse(stdout)
  expect(result).toMatchObject({ task_id: id, result: "r".repeat(100_000) })
  expect(result).not.toHaveProperty("inbox_warning")
  expect(JSON.parse(stderr)).toEqual({
    task_id: id,
    inbox_warning: expect.stringContaining(message),
  })
})

it.skipIf(process.platform !== "linux")(
  "reports the accepted task when a stream cannot save the submission",
  async () => {
    const { id, env, receipts } = await serveTask("running")
    const send = [process.execPath, cli, "send", "--no-wait", "--target", id, "Inspect"]
    await expect(
      promisify(execFile)("bash", ["--norc", "-c", 'exec "$@" > /dev/full', "bash", ...send], {
        env,
      }),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringMatching(new RegExp(`ENOSPC.*cohall wait ${id}`)),
    })
    expect(receipts()).toBe(0)
  },
)

it.skipIf(process.platform === "win32")(
  "reports a full disk without losing the result or leaving half a file behind",
  async () => {
    const { id, directory, env, receipts } = await serveTask()
    const path = join(directory, "output")
    const limited = async (command: string): Promise<unknown> => {
      const { code, stderr } = await new Promise<{ code: unknown; stderr: string }>((resolve) =>
        execFile(
          "bash",
          [
            "--norc",
            "-c",
            `trap '' XFSZ; ulimit -f 1; exec "$0" "$1" ${command}`,
            process.execPath,
            cli,
            path,
          ],
          { env: { ...env, HOME: directory } },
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
    expect(await limited("skill install agents")).toEqual({
      error: expect.stringContaining("EFBIG"),
    })
    const skill = join(directory, ".agents", "skills", "cohall", "SKILL.md")
    await expect(readFile(skill)).rejects.toMatchObject({ code: "ENOENT" })
    expect(await limited(`wait ${id} > "$2"`)).toEqual({
      error: expect.stringMatching(new RegExp(`EFBIG.*cohall status ${id}`)),
    })
    expect(receipts()).toBe(0)
  },
)

it("appends whole results to a file and exits quietly when its reader leaves", async () => {
  const { id, directory, env, receipts } = await serveTask()
  const path = join(directory, "results.json")
  const file = await open(path, "a")
  const run = (command: string, stdout: number | "pipe") => {
    const child = spawn(process.execPath, [cli, command, id], {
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
    expect(await run("status", file.fd)).toEqual(quiet)
    expect(await run("wait", "pipe")).toEqual(quiet)
    expect(receipts()).toBe(0)
    expect(await run("wait", file.fd)).toEqual(quiet)
    expect(receipts()).toBe(1)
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
