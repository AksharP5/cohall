import { type FileHandle, mkdir, open, rename, rm } from "node:fs/promises"
import { platform } from "node:os"
import { dirname, join } from "node:path"

export const replacePrivateFile = async <T>(
  path: string,
  write: (file: FileHandle) => Promise<T>,
): Promise<T> => {
  const directory = dirname(path)
  const temporary = join(directory, `.cohall-${crypto.randomUUID()}.tmp`)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const file = await open(temporary, "wx", 0o600)
  try {
    let result: T
    try {
      if (platform() !== "win32") await file.chmod(0o600)
      result = await write(file)
      await file.sync()
    } finally {
      await file.close()
    }
    await rename(temporary, path)
    return result
  } finally {
    await rm(temporary, { force: true })
  }
}

export const writePrivateFile = async (path: string, content: string): Promise<void> =>
  replacePrivateFile(path, (file) => file.writeFile(content))

export const createPrivateFile = async (
  path: string,
  data: string | Uint8Array,
  signal?: AbortSignal,
): Promise<void> => {
  const file = await open(path, "wx", 0o600)
  try {
    await file.writeFile(data, signal === undefined ? {} : { signal })
    await file.sync()
    await file.close()
  } catch (cause) {
    await file.close().catch(() => undefined)
    // A partial file would block the next attempt.
    await rm(path, { force: true })
    throw cause
  }
}
