import { homedir, platform } from "node:os"
import { isAbsolute, join, resolve } from "node:path"

export const defaultConfigDirectory = (): string => {
  if (platform() === "win32") {
    return join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "Cohall")
  }
  if (platform() === "darwin") {
    return join(homedir(), "Library", "Application Support", "Cohall")
  }
  const configHome = process.env.XDG_CONFIG_HOME
  return join(
    configHome !== undefined && isAbsolute(configHome) ? configHome : join(homedir(), ".config"),
    "cohall",
  )
}

export const defaultDataDirectory = (): string => {
  if (platform() === "win32") {
    return join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Cohall")
  }
  if (platform() === "darwin") {
    return join(homedir(), "Library", "Application Support", "Cohall", "relay")
  }
  const dataHome = process.env.XDG_DATA_HOME
  return join(
    dataHome !== undefined && isAbsolute(dataHome) ? dataHome : join(homedir(), ".local", "share"),
    "cohall",
  )
}

export const relayDataDirectory = (): string => {
  const directory = process.env.COHALL_DATA_DIR
  if (directory?.trim() === "")
    throw new Error("COHALL_DATA_DIR is blank. Unset it to use the default relay directory.")
  return resolve(directory ?? defaultDataDirectory())
}
