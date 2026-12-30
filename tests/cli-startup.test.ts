import { execFile } from "node:child_process"
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { expect, it } from "vitest"
import metadata from "../package.json" with { type: "json" }

const execute = promisify(execFile)

it("keeps the MCP SDK out of config and doctor without a client credential", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-cli-dependencies-"))
  try {
    const hooks = join(directory, "hooks.mjs")
    await writeFile(
      hooks,
      `import { registerHooks } from "node:module";
registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (String(loaded.source).includes("node_modules/@modelcontextprotocol/sdk/")) {
      console.error("Unexpected MCP SDK load");
    }
    return loaded;
  }
});
process.on("exit", () => {
  if (process.argv[2] === "config" && process.moduleLoadList.some((name) => name.includes("undici/undici"))) {
    console.error("Loaded fetch for a configuration read");
  }
});`,
    )
    const configPath = join(directory, "absent.json")
    const args = ["--import", hooks, fileURLToPath(new URL("../bin/cohall.js", import.meta.url))]
    const env = {
      PATH: process.env.PATH,
      COHALL_CONFIG: configPath,
      COHALL_DATA_DIR: join(directory, "data"),
      COHALL_RELAY_URL: "http://127.0.0.1:1",
    }
    const result = await execute(process.execPath, [...args, "config"], { env })
    expect(JSON.parse(result.stdout)).toEqual({ config_path: configPath, configured: false })
    expect(result.stderr).toBe("")
    const doctor = await execute(process.execPath, [...args, "doctor"], { env })
    expect(JSON.parse(doctor.stdout)).toMatchObject({
      mcp: { status: "not configured" },
      mcp_host: { status: "not_observed" },
    })
    expect(doctor.stderr).toBe("")
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it.each([
  ["delegate", "help"],
  ["send", "help"],
  ["send", "--prompt", "--help"],
])("accepts a literal help prompt in %s %s", async (...args) => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-cli-prompt-"))
  try {
    const entrypoint = fileURLToPath(new URL("../bin/cohall.js", import.meta.url))
    await expect(
      execute(process.execPath, [entrypoint, ...args], {
        env: {
          PATH: process.env.PATH ?? "",
          COHALL_CONFIG: join(directory, "absent.json"),
          COHALL_DATA_DIR: join(directory, "empty-data"),
        },
      }),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining("No client credential"),
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it("names an outdated Node.js when a command fails", async () => {
  const entrypoint = fileURLToPath(new URL("../bin/cohall.js", import.meta.url))
  const old =
    "data:text/javascript,Object.defineProperty(process.versions,'node',{value:'20.19.0'})"
  await expect(
    execute(process.execPath, ["--import", old, entrypoint, "relay", "unknown"]),
  ).rejects.toMatchObject({
    stderr: expect.stringContaining("Cohall needs Node.js 24 or newer. This is 20.19.0."),
  })
})

it("prints version, help, guides and local relay status without the client runtime", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-startup-"))
  const packaged = fileURLToPath(new URL("../bin/", import.meta.url))
  try {
    await writeFile(join(directory, "package.json"), '{"type":"module"}')
    await Promise.all(
      (await readdir(packaged))
        .filter((name) => name.endsWith(".js"))
        .map(async (name) => {
          const path = join(packaged, name)
          if ((await readFile(path, "utf8")).includes("node_modules/effect/")) return
          await copyFile(path, join(directory, name))
        }),
    )
    const entrypoint = join(directory, "cohall.js")
    const data = join(directory, "empty")
    const status = await execute(process.execPath, [entrypoint, "relay", "status"], {
      env: { PATH: process.env.PATH, COHALL_DATA_DIR: data },
    })
    expect(JSON.parse(status.stdout)).toMatchObject({
      data_directory: data,
      storage: "not initialized",
    })
    await expect(
      execute(process.execPath, [entrypoint, "relay", "status", "--plaintext"]),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining("--plaintext is not valid"),
    })
    for (const [command, source] of [
      ["onboard", "../docs/onboarding.md"],
      ["skill", "../skills/cohall/SKILL.md"],
    ] as const) {
      const result = await execute(process.execPath, [entrypoint, command])
      const guide = await readFile(new URL(source, import.meta.url), "utf8")
      expect(result.stdout).toBe(`${guide.trimEnd()}\n`)
    }
    const integrations = await execute(process.execPath, [entrypoint, "integrations"])
    expect(JSON.parse(integrations.stdout)).toHaveProperty("codex_mcp")
    for (const command of ["--version", "version"]) {
      const result = await execute(process.execPath, [entrypoint, command])
      expect(result.stdout).toBe(`${metadata.version}\n`)
    }
    const help = await execute(process.execPath, [entrypoint, "--help"])
    expect(help.stdout).toContain("Usage:")
    expect(help.stdout).toContain("cohall delegate")
    expect(help.stdout).toContain("[--client-only | --service]")
    expect(help.stdout).toContain("(--workspace <path> | --client-only)")
    const forms = [
      ["init", ["--name", "--client-only", "--token-file", "--workspace", "--service"]],
      ["join", ["--name", "--client-only", "--token-file", "--workspace"]],
      ["delegate", ["--prompt", "--prompt-file", "--context", "--context-file"]],
      ["answer", ["--message", "--message-file"]],
      ["reply", ["--message", "--message-file"]],
    ] as const
    const usages = help.stdout.split(/\n  cohall /)
    for (const [command, options] of forms) {
      const usage = usages.find((line) => line.startsWith(command + " "))
      const shown = usage?.match(/--[a-z-]+/g) ?? []
      for (const option of options) expect(shown, command).toContain(option)
    }
    for (const args of [[], ["help"], ["-h"], ["help", "--help"]]) {
      const result = await execute(process.execPath, [entrypoint, ...args])
      expect(result.stdout).toBe(help.stdout)
    }
    const send = await execute(process.execPath, [entrypoint, "send", "--help"])
    expect(send.stdout).toContain("cohall send")
    expect(send.stdout).toContain("--prompt-file")
    expect(send.stdout).not.toContain("cohall relay")
    const topic = await execute(process.execPath, [entrypoint, "help", "send"])
    expect(topic.stdout).toBe(send.stdout)
    const mcp = await execute(process.execPath, [entrypoint, "mcp", "help"])
    expect(mcp.stdout).toContain("cohall mcp")
    const backup = await execute(process.execPath, [entrypoint, "relay", "backup", "-h"])
    expect(backup.stdout).toContain("cohall relay backup <directory> [--plaintext]")
    expect(backup.stdout).not.toContain("cohall relay restore")
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
