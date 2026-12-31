import type { BunPlugin } from "bun"
import { Database } from "bun:sqlite"
import { existsSync, readFileSync, renameSync } from "node:fs"
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"

interface PackageMetadata {
  readonly name: string
  readonly version: string
  readonly license?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

const readPackageMetadata = (path: string): PackageMetadata | undefined => {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"))
  if (!isRecord(parsed) || typeof parsed.name !== "string" || typeof parsed.version !== "string") {
    return undefined
  }
  return {
    name: parsed.name,
    version: parsed.version,
    ...(typeof parsed.license === "string" ? { license: parsed.license } : {}),
  }
}

const licenseFilePattern = /^(license|licence|copying)(\..*)?$/i
const noticeFilePattern = /^(license|licence|copying|notice)(\..*)?$/i

const writeThirdPartyLicenses = async (
  inputs: Readonly<Record<string, unknown>>,
  outputPath: string,
): Promise<void> => {
  const packages = new Map<
    string,
    { readonly directory: string; readonly metadata: PackageMetadata }
  >()
  const visited = new Set<string>()
  for (const input of Object.keys(inputs)) {
    if (!input.replaceAll("\\", "/").includes("node_modules/")) continue
    let directory = dirname(resolve(input))
    while (!visited.has(directory)) {
      visited.add(directory)
      const manifest = join(directory, "package.json")
      const metadata = existsSync(manifest) ? readPackageMetadata(manifest) : undefined
      if (metadata !== undefined) {
        packages.set(`${metadata.name}@${metadata.version}`, { directory, metadata })
        break
      }
      const parent = dirname(directory)
      if (parent === directory)
        throw new Error(`Could not locate package.json for bundled dependency input: ${input}`)
      directory = parent
    }
  }
  const sorted = [...packages.values()].sort((left, right) =>
    `${left.metadata.name}@${left.metadata.version}`.localeCompare(
      `${right.metadata.name}@${right.metadata.version}`,
    ),
  )
  const sections: Array<string> = [
    "Third-party license notices for dependencies bundled into @akshar5/cohall.",
  ]
  for (const { directory, metadata } of sorted) {
    const entries = (await readdir(directory, { withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .sort()
    const noticeFiles = entries.filter((entry) => noticeFilePattern.test(entry))
    if (!noticeFiles.some((entry) => licenseFilePattern.test(entry))) {
      throw new Error(
        `Missing license file for bundled dependency ${metadata.name}@${metadata.version} in ${directory}`,
      )
    }
    const header =
      metadata.license === undefined
        ? `=== ${metadata.name}@${metadata.version} ===`
        : `=== ${metadata.name}@${metadata.version} (${metadata.license}) ===`
    const texts = await Promise.all(
      noticeFiles.map(async (file) => (await readFile(join(directory, file), "utf8")).trim()),
    )
    sections.push(`${header}\n\n${texts.join("\n\n---\n\n")}`)
  }
  sections.push((await readFile("scripts/sqlite-notices.txt", "utf8")).trim())
  await writeFile(outputPath, `${sections.join("\n\n")}\n`, "utf8")
}

const metadata = readPackageMetadata(resolve("package.json"))
if (metadata === undefined) {
  throw new Error("package.json must contain string name and version fields")
}

// Bun keeps every export of a namespace that reaches it through the "effect" barrel.
const effectModules: BunPlugin = {
  name: "effect-modules",
  setup(build) {
    build.onLoad(
      { filter: /[\\/](?:apps|packages)[\\/][^\\/]+[\\/]src[\\/].+\.ts$/ },
      async ({ path }) => ({
        loader: "ts",
        contents: (await Bun.file(path).text()).replace(
          /^import \{([^}]+)\} from "effect"$/gm,
          (_statement, names: string) =>
            names
              .split(",")
              .map((name) => name.trim())
              .filter((name) => name !== "")
              .map((name) => `import * as ${name} from "effect/${name}"`)
              .join("; "),
        ),
      }),
    )
  },
}

const buildPackage = async (directory: string) => {
  const result = await Bun.build({
    entrypoints: [resolve("apps/device/src/main.ts")],
    outdir: directory,
    naming: "cohall.js",
    target: "node",
    format: "esm",
    splitting: true,
    minify: false,
    metafile: true,
    define: {
      __COHALL_PACKAGED__: "true",
      __COHALL_VERSION__: JSON.stringify(metadata.version),
      // Reading these globals makes Node load its whole fetch implementation. Only Effect's unused
      // File and FormData schemas read them, and a constant lets the bundler drop both.
      "globalThis.File": "undefined",
      "globalThis.FormData": "undefined",
    },
    loader: { ".md": "text" },
    plugins: [effectModules],
  })

  if (!result.success) {
    for (const log of result.logs) {
      console.error(log)
    }
    throw new Error("Package build failed")
  }
  if (result.metafile === undefined) {
    throw new Error("Bun.build did not emit a metafile for license notice generation")
  }

  // Keep the driver's platform selection and prebuilt addons together. No install scripts or network fetches.
  const sqlite = dirname(
    Bun.resolveSync("better-sqlite3-multiple-ciphers/package.json", resolve("apps/relay")),
  )
  const native = join(directory, "sqlite")
  await mkdir(native)
  await Promise.all(
    ["lib", "prebuilds"].map((folder) =>
      cp(join(sqlite, folder), join(native, folder), { recursive: true }),
    ),
  )
  await writeFile(join(native, "package.json"), '{"type":"commonjs"}\n')
  await writeThirdPartyLicenses(
    {
      ...result.metafile.inputs,
      [join(sqlite, "package.json")]: {},
      [Bun.resolveSync("node-addon-api/package.json", sqlite)]: {},
    },
    resolve(directory, "THIRD_PARTY_LICENSES.txt"),
  )
}

const output = resolve("bin")
const staging = resolve("dist/.cohall-build")
// Windows keeps the native driver open for the life of a running relay.
const removeBuild = async (directory: string) => {
  try {
    await rm(directory, { recursive: true, force: true })
    return true
  } catch (error) {
    if (
      process.platform === "win32" &&
      isRecord(error) &&
      (error.code === "EPERM" || error.code === "EBUSY")
    )
      return false
    throw error
  }
}

await mkdir(staging, { recursive: true })
if (process.platform === "win32") {
  for (const name of await readdir(staging)) {
    if (name.startsWith("retired-")) await removeBuild(join(staging, name))
  }
}
const scratch = await mkdtemp(join(staging, "package-"))
const next = join(scratch, "next")
const previous = join(scratch, "previous")
let installed = false
try {
  await buildPackage(next)
  // Serialize only the swap across builders. SQLite releases the lock on process exit.
  const lock = new Database(join(staging, "package.lock"))
  try {
    lock.exec("PRAGMA busy_timeout = 5000; BEGIN EXCLUSIVE")
    if (existsSync(output)) renameSync(output, previous)
    try {
      renameSync(next, output)
      installed = true
    } catch (error) {
      if (existsSync(previous)) renameSync(previous, output)
      throw error
    }
  } finally {
    lock.close()
  }
} finally {
  if (installed || !existsSync(previous)) {
    if (!(await removeBuild(scratch))) {
      await rename(scratch, join(staging, `retired-${crypto.randomUUID()}`))
    }
  }
}
console.log(resolve(output, "cohall.js"))
