import { AttachmentName, maxAttachmentBytes, makeTaskId, makeDeviceId } from "@cohall/protocol"
import { Effect } from "effect"
import * as FastCheck from "fast-check"
import { execFileSync } from "node:child_process"
import { constants } from "node:fs"
import Filesystem from "node:fs/promises"
import { createServer } from "node:http"
import { type AddressInfo } from "node:net"
import {
  mkdir,
  mkdtemp,
  open,
  readFile,
  rm,
  symlink,
  truncate,
  writeFile,
  type FileHandle,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { syncBuiltinESMExports } from "node:module"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { DeviceConfiguration } from "./config.ts"
import { prepareTaskFiles, readInputAttachments } from "./task-attachments.ts"

const fileHandlePrototype = async (
  path: string,
): Promise<Pick<FileHandle, "stat" | "read" | "readFile">> => {
  const handle = await open(path)
  await handle.close()
  return Object.getPrototypeOf(handle) as Pick<FileHandle, "stat" | "read" | "readFile">
}

it("reads explicit local files within the size bound", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-input-file-"))
  try {
    const path = join(directory, "screen.png")
    await FastCheck.assert(
      FastCheck.asyncProperty(
        FastCheck.uint8Array({ minLength: 1, maxLength: 1024 }),
        async (bytes) => {
          await writeFile(path, bytes)
          expect(await readInputAttachments([path])).toEqual([
            { name: "screen.png", data: Buffer.from(bytes).toString("base64") },
          ])
        },
      ),
      { seed: 117, numRuns: 40, examples: [[Buffer.alloc(maxAttachmentBytes, 255)]] },
    )
    await expect(readInputAttachments([path, path])).rejects.toThrow("repeated")
    await writeFile(path, Buffer.alloc(maxAttachmentBytes + 1))
    await expect(readInputAttachments([path])).rejects.toThrow("regular file")
    await expect(readInputAttachments([`${path}.missing`])).rejects.toThrow(
      `Attachment ${path}.missing does not exist`,
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it.each([
  ["report: final.txt", ': " /'],
  [`${"報告書".repeat(16)}.txt`, "128 UTF-8 bytes"],
  [`${"quarterly-".repeat(14)}.txt`, "128 UTF-8 bytes"],
])("says which attachment to rename and why: %s", async (name, reason) => {
  const failure = await readInputAttachments([join(tmpdir(), name)]).catch(String)
  expect(failure).toContain(`Rename "${name}"`)
  expect(failure).toContain(reason)
})

it.each([512, 8 * 1024 * 1024])(
  "rejects an input resized to %s bytes after its size check",
  async (size) => {
    const directory = await mkdtemp(join(tmpdir(), "cohall-growing-input-"))
    const path = join(directory, "input.bin")
    await writeFile(path, Buffer.alloc(1_024))
    const prototype = await fileHandlePrototype(path)
    const originalStat = prototype.stat
    const stat = vi.spyOn(prototype, "stat").mockImplementation(async function (this: FileHandle) {
      const metadata = await originalStat.call(this)
      await truncate(path, size)
      return metadata
    })
    const readFileSpy = vi.spyOn(prototype, "readFile").mockImplementation(async () => {
      throw new Error("Unbounded file read")
    })
    try {
      await expect(readInputAttachments([path])).rejects.toThrow("changed size while reading")
      expect(readFileSpy).not.toHaveBeenCalled()
    } finally {
      stat.mockRestore()
      readFileSpy.mockRestore()
      await rm(directory, { recursive: true, force: true })
    }
  },
)

it("reads all bytes when an input read returns short chunks", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-short-input-"))
  const path = join(directory, "input.txt")
  await writeFile(path, "short read")
  const prototype = await fileHandlePrototype(path)
  const originalRead = prototype.read
  const read = vi.spyOn(prototype, "read").mockImplementation(function (this: FileHandle, options) {
    return originalRead.call(this, { ...options, length: Math.min(options?.length ?? 2, 2) })
  })
  try {
    expect(await readInputAttachments([path])).toEqual([
      { name: "input.txt", data: Buffer.from("short read").toString("base64") },
    ])
    expect(read.mock.calls.length).toBeGreaterThan(1)
  } finally {
    read.mockRestore()
    await rm(directory, { recursive: true, force: true })
  }
})

it.skipIf(process.platform === "win32").each(["input", "output"] as const)(
  "rejects an %s file replaced by a FIFO before opening it",
  async (direction) => {
    const configuration = DeviceConfiguration.make({
      relayUrl: "http://127.0.0.1:1",
      token: "unused-test-token",
      id: makeDeviceId(),
      name: "worker",
      workspaces: [process.cwd()],
    })
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const files = yield* prepareTaskFiles(configuration, makeTaskId(), [])
          yield* Effect.promise(async () => {
            const path = join(files[direction], "report.txt")
            await writeFile(path, "regular file before validation")
            const originalOpen = Filesystem.open
            const openSpy = vi
              .spyOn(Filesystem, "open")
              .mockImplementation(async (file, flags, mode) => {
                if (file === path) {
                  await rm(path)
                  execFileSync("mkfifo", [path])
                }
                return originalOpen(file, flags, mode)
              })
            syncBuiltinESMExports()
            const blocked = Symbol("FIFO open waited for a writer")
            let timer: ReturnType<typeof setTimeout> | undefined
            const reading = Promise.resolve().then(() =>
              direction === "input"
                ? readInputAttachments([path]).then(
                    () => undefined,
                    (cause: unknown) => String(cause),
                  )
                : files.collectOutputs().then(({ problems }) => problems.join()),
            )
            const outcome = await Promise.race([
              reading,
              new Promise<typeof blocked>((resolve) => {
                timer = setTimeout(() => resolve(blocked), 1_000)
              }),
            ])
            try {
              expect(outcome).toEqual(expect.stringContaining("regular file"))
            } finally {
              clearTimeout(timer)
              if (outcome === blocked) {
                // Keep a writer attached until a blocking regression releases its reader.
                const writer = await originalOpen(path, constants.O_RDWR | constants.O_NONBLOCK)
                try {
                  await reading
                } finally {
                  await writer.close()
                }
              }
              openSpy.mockRestore()
              syncBuiltinESMExports()
            }
          })
        }),
      ),
    )
  },
)

it.concurrent.each([502, 503, 504])(
  "recovers attachment bytes after HTTP %s, and stops on permanent failure",
  async (outage) => {
    const requests: Array<string> = []
    const server = createServer((request, response) => {
      requests.push(request.url ?? "")
      if (request.url?.includes("missing.txt")) return void response.writeHead(404).end()
      response.writeHead(requests.length === 1 ? outage : 200).end("notes")
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const configuration = DeviceConfiguration.make({
      relayUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      token: "device-token",
      id: makeDeviceId(),
      name: "worker",
      workspaces: [process.cwd()],
    })
    const stage = (...names: string[]) =>
      Effect.runPromise(
        Effect.scoped(
          prepareTaskFiles(
            configuration,
            makeTaskId(),
            names.map((name) => AttachmentName.make(name)),
          ).pipe(
            Effect.flatMap((files) =>
              Effect.promise(() => readFile(join(files.input, "notes.txt"), "utf8")),
            ),
          ),
        ),
      )
    try {
      await expect(stage("notes.txt")).resolves.toBe("notes")
      expect(requests).toHaveLength(2)
      requests.length = 0
      await expect(stage("notes.txt", "missing.txt")).rejects.toMatchObject({ status: 404 })
      expect(requests.filter((path) => path.endsWith("/missing.txt"))).toHaveLength(1)
      // The 404 cancels the other download before it retries.
      expect(requests.filter((path) => path.endsWith("/notes.txt")).length).toBeLessThan(2)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  },
)

it("stages input bytes and collects selected output before removing temporary files", async () => {
  const server = createServer(async (request, response) => {
    if (request.headers.authorization !== "Bearer device-token") {
      response.writeHead(401).end()
      return
    }
    response.writeHead(200).end("image")
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const port = (server.address() as AddressInfo).port
  const configuration = DeviceConfiguration.make({
    relayUrl: `http://127.0.0.1:${port}`,
    token: "device-token",
    id: makeDeviceId(),
    name: "worker",
    workspaces: [process.cwd()],
  })
  try {
    const input = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const files = yield* prepareTaskFiles(configuration, makeTaskId(), [
            AttachmentName.make("screen.png"),
          ])
          yield* Effect.promise(async () => {
            const report = {
              name: "report.txt",
              data: Buffer.from("answer").toString("base64"),
            }
            expect(await readFile(join(files.input, "screen.png"), "utf8")).toBe("image")
            await writeFile(join(files.output, "report.txt"), "answer")
            const nested = join(files.output, "nested")
            await mkdir(nested)
            expect(await files.collectOutputs()).toEqual({
              attachments: [report],
              problems: ["Output nested must be a regular file"],
            })
            await rm(nested, { recursive: true })
            if (process.platform !== "win32") {
              const linked = join(files.output, "linked.txt")
              await symlink(join(files.input, "screen.png"), linked)
              expect(await files.collectOutputs()).toEqual({
                attachments: [report],
                problems: ["Output linked.txt must be a regular file"],
              })
              await rm(linked)
            }
            expect(await files.collectOutputs()).toEqual({ attachments: [report], problems: [] })
            await writeFile(join(files.output, "report.txt"), Buffer.alloc(1_024))
            const prototype = await fileHandlePrototype(join(files.output, "report.txt"))
            const originalStat = prototype.stat
            const stat = vi.spyOn(prototype, "stat").mockImplementation(async function (
              this: FileHandle,
            ) {
              const metadata = await originalStat.call(this)
              await truncate(join(files.output, "report.txt"), 8 * 1024 * 1024)
              return metadata
            })
            const readFileSpy = vi.spyOn(prototype, "readFile").mockImplementation(async () => {
              throw new Error("Unbounded file read")
            })
            try {
              expect(await files.collectOutputs()).toEqual({
                attachments: [],
                problems: ["Output report.txt changed size while reading"],
              })
              expect(readFileSpy).not.toHaveBeenCalled()
            } finally {
              stat.mockRestore()
              readFileSpy.mockRestore()
            }
          })
          return join(files.input, "screen.png")
        }),
      ),
    )
    await expect(readFile(input)).rejects.toBeDefined()
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
