import { accessSync, constants, statSync } from "node:fs"
import { homedir, platform } from "node:os"
import { delimiter, dirname, extname, isAbsolute, join, resolve } from "node:path"

export const cliProviderExecutables = {
  codex: "codex",
  "claude-code": "claude",
  opencode: "opencode",
} as const

const executableCandidates = (command: string): ReadonlyArray<string> => {
  if (platform() !== "win32" || extname(command).length > 0) {
    return [command]
  }
  return (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD")
    .split(";")
    .filter((extension) => extension.length > 0)
    .map((extension) => `${command}${extension.toLowerCase()}`)
}

export const executableDirectories = (): ReadonlyArray<string> => {
  const home = homedir()
  const configured = (process.env.PATH ?? "").split(delimiter).filter(Boolean)
  const common =
    platform() === "win32"
      ? [
          process.env.APPDATA === undefined ? undefined : join(process.env.APPDATA, "npm"),
          process.env.LOCALAPPDATA === undefined
            ? undefined
            : join(process.env.LOCALAPPDATA, "pnpm"),
          join(home, ".bun", "bin"),
        ]
      : [
          join(home, ".local", "bin"),
          join(home, ".npm-global", "bin"),
          join(home, ".bun", "bin"),
          join(home, ".local", "share", "pnpm"),
          join(home, ".opencode", "bin"),
          "/opt/homebrew/bin",
          "/usr/local/bin",
        ]
  return [
    ...new Set(
      [...configured, ...common.filter((path) => path !== undefined)].map((path) => resolve(path)),
    ),
  ]
}

export const findExecutable = (command: string): string | undefined => {
  const paths =
    isAbsolute(command) || command.includes("/") || command.includes("\\")
      ? [""]
      : executableDirectories()
  const candidates = executableCandidates(command)
  for (const directory of paths) {
    for (const candidate of candidates) {
      const path = resolve(directory, candidate)
      try {
        if (!statSync(path, { throwIfNoEntry: false })?.isFile()) continue
        accessSync(path, platform() === "win32" ? constants.F_OK : constants.X_OK)
        return path
      } catch {
        continue
      }
    }
  }
  return undefined
}

export const providerDirectories = (): ReadonlyArray<string> =>
  Object.values(cliProviderExecutables)
    .map(findExecutable)
    .filter((path) => path !== undefined)
    .map((path) => dirname(path))
