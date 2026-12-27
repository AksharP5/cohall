import { allowOptions, option, parseArguments } from "./arguments.ts"

export const runRelayCommand = async (raw: ReadonlyArray<string>) => {
  const arguments_ = parseArguments(raw)
  const action = arguments_.positionals[0]
  if (action === "status" || action === "encrypt") {
    allowOptions(arguments_, [])
    if (arguments_.positionals.length !== 1) throw new Error(`Usage: cohall relay ${action}`)
    const { storageStatus, encryptRelay } = await import("@cohall/relay/storage")
    if (action === "encrypt") return encryptRelay()
    const local = storageStatus()
    if (
      local.storage !== "not initialized" ||
      process.env.COHALL_DATA_DIR !== undefined ||
      process.platform !== "linux"
    )
      return local
    const { userRelayDirectory } = await import("./relay-service.ts")
    const directory = userRelayDirectory()
    if (directory === undefined) return local
    const status = storageStatus(directory)
    return {
      ...status,
      service: "systemd-user:cohall-relay.service",
      next: `Set COHALL_DATA_DIR to the displayed data_directory for other relay commands. ${status.next}`,
    }
  }
  if (action === "backup" || action === "restore") {
    allowOptions(arguments_, action === "backup" ? ["plaintext"] : ["key-file"])
    const directory = arguments_.positionals[1]
    if (directory === undefined || arguments_.positionals.length !== 2) {
      throw new Error(`Usage: cohall relay ${action} <directory>`)
    }
    const { backupRelay, restoreRelay } = await import("./relay-migration.ts")
    return action === "backup"
      ? backupRelay(directory, { plaintext: arguments_.options.has("plaintext") })
      : restoreRelay(directory, option(arguments_, "key-file"))
  }
  if (action === "use") {
    allowOptions(arguments_, ["allow-http", "no-restart"])
    if (arguments_.positionals.length !== 2) {
      throw new Error("Usage: cohall relay use <url> [--no-restart] [--allow-http]")
    }
    const { switchRelay } = await import("./relay-switch.ts")
    return switchRelay({
      relayUrl: arguments_.positionals[1] ?? "",
      restart: !arguments_.options.has("no-restart"),
      allowHttp: arguments_.options.has("allow-http"),
    })
  }
  throw new Error(
    "Usage: cohall relay [status|encrypt|backup <directory> [--plaintext]|restore <directory> [--key-file <path>]|use <url> [--no-restart] [--allow-http]]",
  )
}
