import { isRelayOutage, RelayClient } from "@cohall/client"
import {
  AttachmentName,
  maxAttachmentBytes,
  maxTaskAttachments,
  type InputAttachment,
  type TaskId,
} from "@cohall/protocol"
import { Effect, Schedule, Schema } from "effect"
import { constants, type Stats } from "node:fs"
import { lstat, mkdtemp, mkdir, open, readdir, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import type { DeviceConfiguration } from "./config.ts"
import { readBoundedFile } from "./bounded-file.ts"
import { matchesOpenFile } from "./file-identity.ts"

const readAttachment = async (
  path: string,
  name: AttachmentName,
  label: string,
  original?: Stats,
): Promise<InputAttachment> => {
  const handle = await open(
    path,
    constants.O_RDONLY |
      (process.platform === "win32" ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK),
  )
  try {
    const metadata = await handle.stat()
    const source = original ?? (await lstat(path))
    if (
      !metadata.isFile() ||
      !source.isFile() ||
      !(await matchesOpenFile(path, source, metadata)) ||
      metadata.size < 1 ||
      metadata.size > maxAttachmentBytes
    ) {
      throw new Error(`${label} ${name} must be a regular file of 1 to ${maxAttachmentBytes} bytes`)
    }
    const data = await readBoundedFile(handle, metadata.size)
    if (data.length !== metadata.size)
      throw new Error(`${label} ${name} changed size while reading`)
    return { name, data: data.toString("base64") }
  } finally {
    await handle.close()
  }
}

export const readInputAttachments = async (
  paths: ReadonlyArray<string>,
): Promise<ReadonlyArray<InputAttachment>> => {
  if (paths.length > maxTaskAttachments) {
    throw new Error(`A task supports at most ${maxTaskAttachments} input files`)
  }
  const names = new Set<string>()
  return Promise.all(
    paths.map(async (path) => {
      const name = Schema.decodeUnknownSync(AttachmentName)(basename(path))
      const key = name.normalize("NFC").toLocaleLowerCase("en-US")
      if (names.has(key)) throw new Error(`Attachment name ${name} is repeated`)
      names.add(key)
      const source = await lstat(path).catch((cause: NodeJS.ErrnoException) => {
        throw cause.code === "ENOENT" ? new Error(`Attachment ${path} does not exist`) : cause
      })
      if (!source.isFile()) throw new Error(`Attachment ${name} must be a regular file`)
      return readAttachment(path, name, "Attachment", source)
    }),
  )
}

export interface CollectedOutputs {
  readonly attachments: ReadonlyArray<InputAttachment>
  readonly problems: ReadonlyArray<string>
}

export interface TaskFiles {
  readonly directory: string
  readonly input: string
  readonly output: string
  readonly inputNames: ReadonlyArray<string>
  readonly collectOutputs: () => Promise<CollectedOutputs>
}

export const prepareTaskFiles = Effect.fn("TaskFiles.prepare")(function* (
  configuration: DeviceConfiguration,
  taskId: TaskId,
  inputNames: ReadonlyArray<AttachmentName>,
) {
  const client = RelayClient.make({ baseUrl: configuration.relayUrl, token: configuration.token })
  const root = yield* Effect.acquireRelease(
    Effect.tryPromise({
      // Agents check permissions against the real path, and macOS's temporary folder is a link.
      try: async () => mkdtemp(join(await realpath(tmpdir()), "cohall-task-")),
      catch: (cause) => cause,
    }),
    (root) =>
      // A read-only directory left by the provider must not turn its finished answer into a failure.
      Effect.promise(() =>
        rm(root, { recursive: true, force: true }).catch((cause: unknown) => {
          console.error(
            `Could not remove temporary task files at ${root}: ${cause instanceof Error ? cause.message : String(cause)}`,
          )
        }),
      ),
  )
  const input = join(root, "input")
  const output = join(root, "output")
  // Filesystem operations must finish before the scope can remove their directory.
  yield* Effect.tryPromise({ try: () => mkdir(input), catch: (cause) => cause }).pipe(
    Effect.uninterruptible,
  )
  yield* Effect.tryPromise({ try: () => mkdir(output), catch: (cause) => cause }).pipe(
    Effect.uninterruptible,
  )
  yield* Effect.forEach(
    inputNames,
    (name) =>
      client.readAttachment(taskId, name).pipe(
        // Retry only the interrupted download. A failed task won't be dispatched again.
        Effect.retry({
          while: isRelayOutage,
          schedule: Schedule.min([Schedule.exponential("1 second"), Schedule.spaced("5 seconds")]),
          times: 24,
        }),
        Effect.flatMap((data) =>
          Effect.tryPromise({
            try: () => writeFile(join(input, name), data, { flag: "wx", mode: 0o600 }),
            catch: (cause) => cause,
          }).pipe(Effect.uninterruptible),
        ),
      ),
    { concurrency: maxTaskAttachments, discard: true },
  )
  return {
    directory: root,
    input,
    output,
    inputNames,
    collectOutputs: () => collectOutputs(output),
  }
})

const collectOutputs = async (directory: string): Promise<CollectedOutputs> => {
  const attachments: Array<InputAttachment> = []
  const problems: Array<string> = []
  try {
    const entries = await readdir(directory, { withFileTypes: true })
    if (entries.length > maxTaskAttachments) {
      throw new Error(`A task can return at most ${maxTaskAttachments} files`)
    }
    const names = new Set<string>()
    for (const entry of entries) {
      try {
        const name = Schema.decodeUnknownSync(AttachmentName)(entry.name)
        if (!entry.isFile()) {
          throw new Error(`Output ${name} must be a regular file`)
        }
        const key = name.normalize("NFC").toLocaleLowerCase("en-US")
        if (names.has(key)) {
          throw new Error(`Output ${name} repeats another file name`)
        }
        attachments.push(await readAttachment(join(directory, name), name, "Output"))
        names.add(key)
      } catch (cause) {
        problems.push(cause instanceof Error ? cause.message : String(cause))
      }
    }
  } catch (cause) {
    problems.push(cause instanceof Error ? cause.message : String(cause))
  }
  return { attachments, problems }
}
