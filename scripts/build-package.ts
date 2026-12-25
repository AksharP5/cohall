import type { BunPlugin } from "bun"
import { existsSync } from "node:fs"
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"

interface PackageMetadata {
  readonly name: string
  readonly version: string
  readonly license?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

const readPackageMetadata = async (path: string): Promise<PackageMetadata | undefined> => {
  const parsed: unknown = JSON.parse(await readFile(path, "utf8"))
  if (!isRecord(parsed) || typeof parsed.name !== "string" || typeof parsed.version !== "string") {
    return undefined
  }
  return {
    name: parsed.name,
    version: parsed.version,
    ...(typeof parsed.license === "string" ? { license: parsed.license } : {}),
  }
}

const findPackageDirectory = async (
  filePath: string,
): Promise<{ readonly directory: string; readonly metadata: PackageMetadata } | undefined> => {
  let current = dirname(resolve(filePath))
  while (true) {
    const manifest = join(current, "package.json")
    if (existsSync(manifest)) {
      const metadata = await readPackageMetadata(manifest)
      if (metadata !== undefined) return { directory: current, metadata }
    }
    const parent = dirname(current)
    if (parent === current) return undefined
    current = parent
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
  for (const input of Object.keys(inputs)) {
    if (!input.replaceAll("\\", "/").includes("node_modules/")) continue
    const found = await findPackageDirectory(input)
    if (found === undefined) {
      throw new Error(`Could not locate package.json for bundled dependency input: ${input}`)
    }
    packages.set(`${found.metadata.name}@${found.metadata.version}`, found)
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
  await writeFile(outputPath, `${sections.join("\n\n")}\n`, "utf8")
}

const metadata = await readPackageMetadata(resolve("package.json"))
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

const directory = resolve("bin")
await rm(directory, { recursive: true, force: true })
await mkdir(directory, { recursive: true })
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
  process.exit(1)
}
if (result.metafile === undefined) {
  throw new Error("Bun.build did not emit a metafile for license notice generation")
}

await writeThirdPartyLicenses(
  result.metafile.inputs,
  resolve(directory, "THIRD_PARTY_LICENSES.txt"),
)
console.log(resolve(directory, "cohall.js"))
