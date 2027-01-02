#!/usr/bin/env node

import { version } from "@cohall/protocol/version"
import { commandHelp, isGuideCommand } from "./help.ts"
import { commandOutput } from "./command-output.ts"

const main = async (): Promise<void> => {
  const command = process.argv[2] ?? "help"
  if (command === "--version" || command === "version") {
    return commandOutput.print(version)
  }
  const commandArguments = process.argv.slice(3)
  const help = commandHelp(command, commandArguments)
  if (help !== undefined) {
    return commandOutput.print(help)
  }
  if (isGuideCommand(command)) {
    const { runGuide } = await import("./guides.ts")
    await runGuide(command, commandArguments)
    return
  }
  if (["device", "mcp"].includes(command) && process.argv.length > 3) {
    throw new Error(`${command} does not accept arguments`)
  }
  if (command === "relay") {
    if (commandArguments.length === 0) {
      const { runRelay } = await import("@cohall/relay")
      await runRelay()
      return
    }
    const { runRelayCommand } = await import("./relay-command.ts")
    return commandOutput.print(JSON.stringify(await runRelayCommand(commandArguments), null, 2))
  }
  if (command === "device") {
    const { keepWorkerLog } = await import("./worker-log.ts")
    keepWorkerLog()
    const [{ Effect }, { loadDeviceConfiguration }, { runDaemon }] = await Promise.all([
      import("effect"),
      import("./config.ts"),
      import("./daemon.ts"),
    ])
    const configuration = await Effect.runPromise(loadDeviceConfiguration)
    const controller = new AbortController()
    const stop = () => controller.abort()
    // Agents run in their own process groups, so closing the worker's terminal doesn't reach them.
    const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const
    for (const signal of signals) process.on(signal, stop)
    try {
      await Effect.runPromise(runDaemon(configuration), { signal: controller.signal }).catch(
        (cause: unknown) => {
          if (!controller.signal.aborted) throw cause
        },
      )
    } finally {
      for (const signal of signals) process.off(signal, stop)
    }
    return
  }
  // Agent hosts can launch a fresh MCP server for each conversation.
  // Node falls back to normal compilation when its cache is disabled or unwritable.
  const { enableCompileCache } = await import("node:module")
  enableCompileCache?.()
  if (command === "mcp") {
    const [{ Effect }, { loadTaskUpdateConfiguration }, { runMcp }] = await Promise.all([
      import("effect"),
      import("./config.ts"),
      import("./mcp.ts"),
    ])
    const configuration = await Effect.runPromise(loadTaskUpdateConfiguration)
    await runMcp(configuration)
    return
  }
  const { runCli } = await import("./cli.ts")
  await runCli(command, commandArguments)
}

await main().catch((cause: unknown) => {
  const error = cause instanceof Error ? cause.message : String(cause)
  // npm only warns about an old Node.js, which then fails on whatever feature it lacks first.
  const outdated = Number.parseInt(process.versions.node, 10) < 24
  const next = `Cohall needs Node.js 24 or newer. This is ${process.versions.node}.`
  console.error(JSON.stringify({ error, ...(outdated ? { next } : {}) }, null, 2))
  process.exitCode = 1
})
