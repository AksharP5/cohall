import { fstatSync, writeFileSync } from "node:fs"

const stopOnError = (cause: NodeJS.ErrnoException): never => {
  // The reader left, as in `cohall tasks | head -1`.
  if (cause.code === "EPIPE") process.exit(0)
  console.error(JSON.stringify({ error: `Could not write output: ${cause.message}` }, null, 2))
  process.exit(1)
}

export const commandOutput = {
  // console.log hides write failures, and Node drops the rest of a partial write to a file.
  print: (text: string): void | Promise<void> => {
    if (fstatSync(1).isFile()) {
      writeFileSync(1, `${text}\n`)
      return
    }
    if (process.stdout.listenerCount("error") === 0) process.stdout.on("error", stopOnError)
    const { promise, resolve } = Promise.withResolvers<void>()
    process.stdout.write(`${text}\n`, (error) => {
      if (error) stopOnError(error)
      resolve()
    })
    return promise
  },
}
