import { spawn, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import { createServer } from "node:net"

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

export const startRelay = (
  directory: string,
  port: number,
  token: string,
  onError?: (chunk: string) => void,
) => {
  const relay = spawn(process.execPath, ["bin/cohall.js", "relay"], {
    env: {
      ...process.env,
      COHALL_RELAY_HOST: "127.0.0.1",
      COHALL_RELAY_PORT: String(port),
      COHALL_DATA_DIR: directory,
      COHALL_TOKEN: token,
    },
    stdio: ["ignore", "ignore", onError ? "pipe" : "ignore"],
  })
  if (onError) relay.stderr?.setEncoding("utf8").on("data", onError)
  return relay
}

export const stop = async (child: ChildProcess | undefined): Promise<void> => {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const exited = once(child, "exit")
  const timeout = setTimeout(() => child.kill("SIGKILL"), 2_000)
  child.kill("SIGTERM")
  await exited.finally(() => clearTimeout(timeout))
}
