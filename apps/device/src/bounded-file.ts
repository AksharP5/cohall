import type { FileHandle } from "node:fs/promises"

const initialChunkBytes = 4096
const maxChunkBytes = 64 * 1024

export const readBoundedFile = async (handle: FileHandle, limit: number): Promise<Buffer> => {
  const target = limit + 1
  if (target <= initialChunkBytes) {
    const buffer = Buffer.allocUnsafe(target)
    let size = 0
    while (size < target) {
      const { bytesRead } = await handle.read({
        buffer,
        offset: size,
        length: target - size,
        position: null,
      })
      if (bytesRead === 0) break
      size += bytesRead
    }
    return buffer.subarray(0, size)
  }
  const chunks: Array<Buffer> = []
  let total = 0
  let chunkSize = initialChunkBytes
  while (total < target) {
    const nextSize = Math.min(chunkSize, target - total)
    const chunk = Buffer.allocUnsafe(nextSize)
    const { bytesRead } = await handle.read({
      buffer: chunk,
      offset: 0,
      length: nextSize,
      position: null,
    })
    if (bytesRead === 0) break
    chunks.push(bytesRead === nextSize ? chunk : chunk.subarray(0, bytesRead))
    total += bytesRead
    if (bytesRead === nextSize && chunkSize < maxChunkBytes) chunkSize *= 2
  }
  return chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, total)
}
