import { fstatSync, writeFileSync } from "node:fs"

export const commandOutput = {
  // console.log hides write failures, and Node drops the rest of a partial write to a file.
  print: (text: string): void | Promise<void> => {
    if (fstatSync(1).isFile()) {
      writeFileSync(1, `${text}\n`)
      return
    }
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    const failed = (cause: NodeJS.ErrnoException) => {
      // The reader left, as in `cohall tasks | head -1`.
      if (cause.code === "EPIPE") process.exit(0)
      reject(new Error(`Could not write output: ${cause.message}`, { cause }))
    }
    // A failed write calls its callback and then emits "error".
    process.stdout.once("error", failed)
    process.stdout.write(`${text}\n`, (error) => {
      if (error) return failed(error)
      process.stdout.off("error", failed)
      resolve()
    })
    return promise
  },
}
