import { randomUUID } from "node:crypto"
import { type FileHandle, mkdir, open, rename, rm } from "node:fs/promises"
import { platform } from "node:os"
import { dirname, join } from "node:path"

export const replacePrivateFile = async <T>(
  path: string,
  write: (file: FileHandle) => Promise<T>,
): Promise<T> => {
  const directory = dirname(path)
  const temporary = join(directory, `.cohall-${randomUUID()}.tmp`)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const file = await open(temporary, "wx", 0o600)
  try {
    let result: T
    try {
      if (platform() !== "win32") await file.chmod(0o600)
      result = await write(file)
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
