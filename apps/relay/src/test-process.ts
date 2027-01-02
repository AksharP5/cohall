import { spawn, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import { createServer } from "node:net"
import { createInterface } from "node:readline"

export const availablePort = async (): Promise<number> => {
  const server = createServer()
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  )
  if (!address || typeof address === "string") throw new Error("Expected a TCP port")
  return address.port
}

interface RelayOptions {
  readonly args?: ReadonlyArray<string>
  readonly env?: NodeJS.ProcessEnv
  readonly onError?: ((chunk: string) => void) | undefined
  readonly port?: number
}

export const relayTimerArgs = (
  overrides: Readonly<Record<number, number>>,
): ReadonlyArray<string> => {
  const preload = `
    const overrides = ${JSON.stringify(overrides)};
    const original = globalThis.setTimeout;
    globalThis.setTimeout = (fn, delay, ...args) =>
      original(fn, typeof delay === "number" && Object.hasOwn(overrides, delay) ? overrides[delay] : delay, ...args);
  `
  return [
    "--import",
    `data:text/javascript,${encodeURIComponent(preload)}`,
    "bin/cohall.js",
    "relay",
  ]
}

export const spawnRelay = (
  directory: string,
  port: number,
  token: string,
  { args, env }: RelayOptions = {},
) =>
  spawn(process.execPath, args ?? ["bin/cohall.js", "relay"], {
    env: {
      ...(env ?? process.env),
      COHALL_RELAY_HOST: "127.0.0.1",
      COHALL_RELAY_PORT: String(port),
      COHALL_DATA_DIR: directory,
      COHALL_TOKEN: token,
    },
    stdio: ["ignore", "pipe", "pipe"],
  })

export const startRelay = async (directory: string, token: string, options: RelayOptions = {}) => {
  // A parallel test can claim the port after the probe closes. Wait for our
  // child to confirm its bind before sending any credentials to that address.
  for (let attempt = 1; ; attempt++) {
    const port = options.port ?? (await availablePort())
    const baseUrl = `http://127.0.0.1:${port}`
    const relay = spawnRelay(directory, port, token, options)
    let errors = ""
    const capture = (chunk: string) => {
      errors = (errors + chunk).slice(-4096)
    }
    relay.stderr.setEncoding("utf8").on("data", capture)
    const timeout = setTimeout(() => relay.kill("SIGKILL"), 10_000)
    const ready = await new Promise<boolean>((resolve, reject) => {
      relay.once("error", reject)
      relay.once("close", () => resolve(false))
      const output = createInterface({ input: relay.stdout })
      output.on("line", (line) => {
        if (line === `Cohall relay listening on ${baseUrl}`) resolve(true)
      })
    }).finally(() => clearTimeout(timeout))
    if (ready) {
      relay.stderr.off("data", capture)
      if (options.onError) relay.stderr.on("data", options.onError)
      return { relay, port, baseUrl }
    }
    if (options.port !== undefined || attempt >= 3 || !errors.includes("listen EADDRINUSE:")) {
      throw new Error(`Relay failed to start on port ${port}: ${errors.trim() || relay.signalCode}`)
    }
  }
}

export const stop = async (child: ChildProcess | undefined): Promise<void> => {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const exited = once(child, "exit")
  const timeout = setTimeout(() => child.kill("SIGKILL"), 2_000)
  child.kill("SIGTERM")
  await exited.finally(() => clearTimeout(timeout))
}
