import { execa } from "execa"
import { spawn, type ChildProcess } from "node:child_process"
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { startRelay, stop } from "../apps/relay/src/test-process.ts"
import { tmpdir } from "node:os"
import { delimiter, dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { gunzipSync } from "node:zlib"
import { expect, it, onTestFinished, vi } from "vitest"
import { z } from "zod"
import metadata from "../package.json" with { type: "json" }

const extractTgz = async (archivePath: string, destination: string): Promise<void> => {
  const tar = gunzipSync(await readFile(archivePath))
  const readString = (start: number, length: number): string => {
    const end = tar.indexOf(0, start)
    return tar
      .subarray(start, end === -1 || end > start + length ? start + length : end)
      .toString("utf8")
  }
  for (let offset = 0; offset + 512 <= tar.length;) {
    const name = readString(offset, 100)
    if (name === "") break
    const prefix = readString(offset + 345, 155)
    const size = Number.parseInt(readString(offset + 124, 12).trim() || "0", 8)
    const typeFlag = tar[offset + 156]
    const dataStart = offset + 512
    const dataEnd = dataStart + size
    offset = dataStart + Math.ceil(size / 512) * 512
    if (typeFlag !== 0 && typeFlag !== 0x30) continue
    const relativePath = prefix === "" ? name : `${prefix}/${name}`
    const target = resolve(destination, relativePath)
    if (!target.startsWith(`${destination}/`) && !target.startsWith(`${destination}\\`)) {
      throw new Error(`Refusing to extract path outside destination: ${relativePath}`)
    }
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, tar.subarray(dataStart, dataEnd))
  }
}

it.each([
  ["the installed command", "installed", ["cohall"]],
  ["npx when it runs from npx", "_npx", ["npx", "-y", metadata.name]],
])("sets agents up with %s", async (_, folder, launcher) => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-launcher-"))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  await symlink(resolve("bin"), join(directory, folder), "junction")
  const { stdout } = await execa(process.execPath, [
    join(directory, folder, "cohall.js"),
    "integrations",
  ])
  const configs = z
    .object({
      cli_skill: z.string(),
      claude_mcp: z.string(),
      opencode_mcp_add: z.string(),
      codex_mcp: z.string(),
      stdio_config: z.object({ command: z.string(), args: z.array(z.string()) }),
      opencode_mcp: z.object({ command: z.array(z.string()) }),
    })
    .parse(JSON.parse(stdout))
  const mcp = [...launcher, "mcp"]
  const [command, ...args] = mcp
  expect(configs.stdio_config).toEqual({ command, args })
  expect(configs.opencode_mcp.command).toEqual(mcp)
  expect(configs.opencode_mcp_add).toBe(`opencode mcp add cohall -- ${mcp.join(" ")}`)
  expect(configs.claude_mcp).toContain(` -- ${mcp.join(" ")}`)
  expect(configs.codex_mcp).toContain(`command = "${command}"\nargs = ["${args.join('", "')}"]\n`)
  expect(configs.cli_skill).toBe(`${launcher.join(" ")} skill install all`)
})

it("installs the bundled skill before pairing and replaces only the requested copy", async () => {
  const home = await mkdtemp(join(tmpdir(), "cohall-skill-install-"))
  const directory = join(home, ".agents", "skills", "cohall")
  const path = join(directory, "SKILL.md")
  try {
    await mkdir(directory, { recursive: true })
    await writeFile(path, "older copy")
    const { stdout } = await execa(
      process.execPath,
      ["bin/cohall.js", "skill", "install", "agents", "--replace"],
      {
        env: { HOME: home, USERPROFILE: home, COHALL_CONFIG: join(home, "config.json") },
      },
    )
    expect(JSON.parse(stdout)).toEqual({ installed: [path] })
    expect(await readFile(path, "utf8")).toBe(await readFile("skills/cohall/SKILL.md", "utf8"))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

it("keeps the previous CLI runnable when a rebuild fails", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "cohall-rebuild-"))
  onTestFinished(() => rm(cwd, { recursive: true, force: true }))
  await mkdir(join(cwd, "apps/device/src"), { recursive: true })
  await mkdir(join(cwd, "bin"))
  await writeFile(join(cwd, "package.json"), JSON.stringify(metadata))
  await writeFile(join(cwd, "bin/cohall.js"), 'console.log("previous version")')
  await writeFile(join(cwd, "apps/device/src/main.ts"), "const broken = (")

  const result = await execa("bun", [resolve("scripts/build-package.ts")], { cwd, reject: false })
  expect(result.exitCode).toBe(1)
  expect(result.stderr).toContain("main.ts")
  expect((await execa(process.execPath, ["bin/cohall.js"], { cwd })).stdout).toBe(
    "previous version",
  )
})

// Windows CI uses Bun because a cold npm pack can take over 30 seconds there.
// Local checks and the other runners validate the npm archive before running it.
const useBunPack = process.platform === "win32" && process.env.GITHUB_ACTIONS === "true"
const packOptions = process.platform === "win32" && !useBunPack ? { timeout: 120_000 } : {}

it("runs the packed CLI without installing dependencies", packOptions, async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "cohall-packaged-execa-")))
  const packDirectory = process.env.COHALL_RELEASE_PACK_DIR ?? join(root, "pack")
  const unpacked = join(root, "unpacked")
  const providers = join(root, "providers")
  const workspace = join(root, "workspace")
  const relayData = join(root, "relay-data")
  await Promise.all([
    mkdir(packDirectory),
    mkdir(unpacked),
    mkdir(providers),
    mkdir(workspace),
    mkdir(relayData),
  ])

  const children: Array<ChildProcess> = []

  try {
    if (useBunPack) {
      await execa("bun", [
        "pm",
        "pack",
        "--ignore-scripts",
        "--gzip-level",
        "0",
        "--destination",
        packDirectory,
      ])
    } else {
      await execa("bun", ["scripts/check-package.ts", packDirectory])
    }
    const [archive] = z.tuple([z.string().endsWith(".tgz")]).parse(await readdir(packDirectory))
    await extractTgz(join(packDirectory, archive), unpacked)

    const packageRoot = join(unpacked, "package")
    const entrypoint = join(packageRoot, "bin", "cohall.js")
    const packedManifest: unknown = JSON.parse(
      await readFile(join(packageRoot, "package.json"), "utf8"),
    )
    expect(packedManifest).not.toHaveProperty("dependencies")
    if (process.env.COHALL_RELEASE_PACK_DIR)
      expect(packedManifest).toHaveProperty("gitHead", process.env.RELEASE_SHA)
    const licenseNotice = await readFile(
      join(packageRoot, "bin", "THIRD_PARTY_LICENSES.txt"),
      "utf8",
    )
    expect(licenseNotice).toContain("=== effect@")
    expect(licenseNotice).toContain("=== execa@")

    const hookPath = join(root, "prod-deps-hook.mjs")
    const packageRootUrl = `${pathToFileURL(packageRoot).href}/`
    await writeFile(
      hookPath,
      `import { isBuiltin, registerHooks } from "node:module";
import { isAbsolute } from "node:path";
const packageRootUrl = ${JSON.stringify(packageRootUrl)};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL?.startsWith(packageRootUrl) &&
      !isBuiltin(specifier) &&
      !specifier.startsWith(".") &&
      !isAbsolute(specifier) &&
      !specifier.startsWith("file:")
    ) {
      throw new Error("Packed package imported an unbundled dependency: " + specifier);
    }
    return nextResolve(specifier, context);
  },
});
`,
    )
    const nodeArgs = ["--import", pathToFileURL(hookPath).href, entrypoint]

    const attachment = join(root, "input.txt")
    await writeFile(attachment, "round trip")
    const program = `const { copyFileSync } = require("node:fs")
const { join } = require("node:path")
let input = ""
process.stdin.setEncoding("utf8")
process.stdin.on("data", (chunk) => input += chunk)
process.stdin.on("end", () => {
  const source = input.match(/^Input directory: (.+)$/m)[1]
  const output = input.match(/^Output directory: (.+)$/m)[1]
  copyFileSync(join(source, "input.txt"), join(output, "result.txt"))
  console.log(JSON.stringify({
    type: "item.completed",
    item: { type: "agent_message", text: "packaged:" + input.includes("smoke-check") }
  }))
})
`
    if (process.platform === "win32") {
      await writeFile(join(providers, "provider.cjs"), program)
      await writeFile(
        join(providers, "codex.cmd"),
        `@ECHO off\r\n"${process.execPath}" "%~dp0provider.cjs" %*\r\n`,
      )
    } else {
      await writeFile(join(providers, "codex"), `#!${process.execPath}\n${program}`, {
        mode: 0o755,
      })
    }

    const ownerToken = "packaged-smoke-owner-token".padEnd(64, "0")
    const baseEnv: NodeJS.ProcessEnv = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith("COHALL_")),
    )
    const pathKey = Object.keys(baseEnv).find((key) => key.toLowerCase() === "path") ?? "PATH"

    const { relay, baseUrl: relayUrl } = await startRelay(relayData, ownerToken, {
      args: [...nodeArgs, "relay"],
      env: { ...baseEnv, COHALL_RELAY_KEY_DIR: join(root, "keys") },
    })
    children.push(relay)

    const inviteResponse = await fetch(`${relayUrl}/api/auth/pairings`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${ownerToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ label: "Bundled smoke", roles: ["client", "device"] }),
    })
    const invite = z.object({ token: z.string() }).parse(await inviteResponse.json())
    const pairResponse = await fetch(`${relayUrl}/api/auth/pair`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: invite.token }),
    })
    const paired = z
      .object({
        credentials: z.array(
          z.object({
            token: z.string(),
            session: z.object({
              role: z.enum(["client", "device"]),
              deviceId: z.string().optional(),
            }),
          }),
        ),
      })
      .parse(await pairResponse.json())
    const clientToken = paired.credentials.find((c) => c.session.role === "client")?.token
    const deviceCredential = paired.credentials.find((c) => c.session.role === "device")
    if (clientToken === undefined || deviceCredential?.session.deviceId === undefined) {
      throw new Error("Expected paired client and device credentials")
    }

    const deviceEnv: NodeJS.ProcessEnv = {
      ...baseEnv,
      [pathKey]: `${providers}${delimiter}${baseEnv[pathKey] ?? ""}`,
      COHALL_CONFIG: join(root, "device-config.json"),
      COHALL_RELAY_URL: relayUrl,
      COHALL_DEVICE_TOKEN: deviceCredential.token,
      COHALL_DEVICE_ID: deviceCredential.session.deviceId,
      COHALL_DEVICE_NAME: "bundled-worker",
      COHALL_DEVICE_WORKSPACES_JSON: JSON.stringify([workspace]),
      COHALL_DEVICE_PROVIDERS: "codex",
    }
    children.push(
      spawn(process.execPath, [...nodeArgs, "device"], { env: deviceEnv, stdio: "ignore" }),
    )

    await vi.waitFor(
      async () => {
        const response = await fetch(`${relayUrl}/api/devices`, {
          headers: { authorization: `Bearer ${clientToken}` },
        })
        const devices = z
          .array(z.object({ name: z.string(), status: z.string() }))
          .parse(await response.json())
        expect(devices).toContainEqual({ name: "bundled-worker", status: "online" })
      },
      { timeout: 10_000 },
    )

    const { stdout } = await execa(
      process.execPath,
      [
        ...nodeArgs,
        "delegate",
        "--target",
        "@bundled-worker",
        "--provider",
        "codex",
        "--workspace",
        workspace,
        "--attach",
        attachment,
        "--timeout",
        "15",
        "--prompt",
        "smoke-check",
      ],
      {
        env: {
          ...baseEnv,
          COHALL_CONFIG: join(root, "client-config.json"),
          COHALL_RELAY_URL: relayUrl,
          COHALL_CLIENT_TOKEN: clientToken,
        },
      },
    )
    const task = z
      .object({
        task_id: z.uuid(),
        status: z.string(),
        result: z.string(),
      })
      .parse(JSON.parse(stdout))
    expect(task).toMatchObject({
      status: "completed",
      result: "packaged:true",
    })
    const file = await fetch(`${relayUrl}/api/tasks/${task.task_id}/attachments/result.txt`, {
      headers: { authorization: `Bearer ${clientToken}` },
    })
    expect(file.status).toBe(200)
    expect(await file.text()).toBe("round trip")
  } finally {
    for (const child of children.reverse()) await stop(child)
    await rm(root, { recursive: true, force: true })
  }
})
