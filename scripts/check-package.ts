import assert from "node:assert/strict"
import { execa } from "execa"
import GithubSlugger from "github-slugger"
import { z } from "zod"
import metadata from "../package.json" with { type: "json" }

// Validate the archive that the smoke test runs. Standalone checks need only the file list.
const destination = process.argv[2]
const { stdout } = await execa("npm", [
  "pack",
  "--ignore-scripts",
  "--json",
  ...(destination === undefined ? ["--dry-run"] : ["--pack-destination", destination]),
])
const manifest = z.object({
  name: z.string(),
  filename: z.string(),
  files: z.array(z.object({ path: z.string() })),
})
// npm 12 keys results by package name. Earlier versions return an array.
const output: unknown = JSON.parse(stdout)
const packed = manifest.parse(
  Array.isArray(output)
    ? output[0]
    : z.record(z.string(), z.unknown()).parse(output)[metadata.name],
)
assert.equal(packed.name, metadata.name)
const files = new Set(packed.files.map((file) => file.path))
assert(
  files.has("bin/THIRD_PARTY_LICENSES.txt"),
  "The npm package is missing bin/THIRD_PARTY_LICENSES.txt for bundled dependencies",
)
const thirdPartyLicenses = await Bun.file("bin/THIRD_PARTY_LICENSES.txt").text()
for (const bundled of [
  "@modelcontextprotocol/sdk",
  "better-sqlite3-multiple-ciphers",
  "node-addon-api",
  "effect",
  "execa",
  "human-signals",
  "ws",
  "zod",
]) {
  assert(
    thirdPartyLicenses.includes(`=== ${bundled}@`),
    `bin/THIRD_PARTY_LICENSES.txt is missing the license notice for bundled dependency ${bundled}`,
  )
}
for (const platform of ["linux", "linuxmusl", "darwin", "win32"]) {
  for (const arch of ["x64", "arm64"]) {
    const path = `bin/sqlite/prebuilds/${platform}-${arch}.node`
    assert(files.has(path), `Missing packaged SQLite driver: ${path}`)
  }
}
const root = new URL(`${metadata.homepage.split("#")[0]}/blob/main/`)
const guides = [...files].filter((file) => file.endsWith(".md") && file !== "CHANGELOG.md")
const embedded = new Set(["docs/onboarding.md", "skills/cohall/SKILL.md"])
const headings = new Map<string, Set<string>>()
const links: Array<{ from: string; href: string }> = []
for (const from of new Set([...guides, ...embedded])) {
  const slugger = new GithubSlugger()
  const ids = new Set<string>()
  Bun.markdown.render(await Bun.file(from).text(), {
    heading(text) {
      ids.add(slugger.slug(text))
      return text
    },
    link(label, { href }) {
      links.push({ from, href })
      return label
    },
    image(alt, { src }) {
      links.push({ from, href: src })
      return alt
    },
  })
  headings.set(from, ids)
}
for (const { from, href } of links) {
  const reason = `${from} links to ${href}`
  const absolute = URL.canParse(href)
  if (embedded.has(from))
    assert(absolute || href.startsWith("#"), `${reason}. Use a full URL outside the checkout.`)
  const target = new URL(href, new URL(from, root))
  const inRepo = target.href.startsWith(root.href)
  if (!inRepo && (absolute || href.startsWith("//"))) continue
  const path = decodeURIComponent(target.pathname.slice(root.pathname.length))
  assert(
    inRepo && (path === from || files.has(path)),
    `${reason}, which is missing from the npm package`,
  )
  if (target.hash)
    assert(
      headings.get(path)?.has(decodeURIComponent(target.hash.slice(1))),
      `${reason}, which has no matching heading`,
    )
}
console.log(`${packed.filename} (${files.size} files)`)

// These upgrades fixed formerly shipped dependency versions in #13 and #77.
const minimumVersions = new Map([
  ["fast-uri", "3.1.6"],
  ["hono", "4.13.9"],
  ["qs", "6.16.0"],
])
const lock = z
  .object({
    packages: z.record(z.string(), z.tuple([z.string()]).rest(z.unknown())),
  })
  .parse(Bun.JSONC.parse(await Bun.file("bun.lock").text()))
for (const [specifier] of Object.values(lock.packages)) {
  const at = specifier.lastIndexOf("@")
  const minimum = minimumVersions.get(specifier.slice(0, at))
  if (minimum !== undefined) {
    assert(
      Bun.semver.satisfies(specifier.slice(at + 1), `>=${minimum}`),
      `${specifier} predates the ${minimum} fix`,
    )
  }
}
