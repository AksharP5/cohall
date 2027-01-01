import { execFile } from "node:child_process"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"

it("connects a worker through the proxy named in its environment", async ({ onTestFinished }) => {
  const home = await mkdtemp(join(tmpdir(), "cohall-worker-proxy-"))
  onTestFinished(() => rm(home, { recursive: true, force: true }))
  const proxy = createServer()
  onTestFinished(() => void proxy.close())
  const tunnel = once(proxy, "connect")
  proxy.listen(0, "127.0.0.1")
  await once(proxy, "listening")
  const address = proxy.address()
  if (address === null || typeof address === "string") throw new Error("Missing proxy address")

  const worker = execFile(process.execPath, ["bin/cohall.js", "device"], {
    env: {
      ...process.env,
      HOME: home,
      COHALL_CONFIG: join(home, "config.json"),
      COHALL_RELAY_URL: "https://relay.invalid",
      COHALL_DEVICE_TOKEN: "device-token",
      COHALL_DEVICE_WORKSPACES_JSON: JSON.stringify([home]),
      COHALL_DEVICE_PROVIDERS: "codex",
      NODE_USE_ENV_PROXY: "1",
      HTTPS_PROXY: `http://127.0.0.1:${address.port}`,
      NO_PROXY: "",
      no_proxy: "",
    },
  })
  const exited = once(worker, "exit")
  onTestFinished(async () => {
    worker.kill()
    await exited
  })
  const stopped = exited.then(() => Promise.reject(new Error("The worker stopped early")))
  const [request, socket] = await Promise.race([tunnel, stopped])
  socket.destroy()
  expect(request.url).toBe("relay.invalid:443")
})
