import { execa } from "execa"
import { expect, it } from "vitest"
import { z } from "zod"
import metadata from "../package.json" with { type: "json" }

it("prints the published npm package in each supported agent's launcher", async () => {
  const { stdout } = await execa(process.execPath, ["bin/cohall.js", "integrations"])
  const configs = z
    .object({
      cli_skill: z.string(),
      claude_mcp: z.string(),
      codex_mcp: z.string(),
      stdio_config: z.object({ command: z.string(), args: z.array(z.string()) }),
      opencode_mcp: z.object({ command: z.array(z.string()) }),
    })
    .parse(JSON.parse(stdout))
  const mcp = ["npx", "-y", metadata.name, "mcp"]
  expect([configs.stdio_config.command, ...configs.stdio_config.args]).toEqual(mcp)
  expect(configs.opencode_mcp.command).toEqual(mcp)
  expect(configs.claude_mcp).toContain(mcp.join(" "))
  expect(configs.codex_mcp).toContain(`args = ["-y", "${metadata.name}", "mcp"]`)
  expect(configs.cli_skill.split(" ")).toEqual([
    "npx",
    "-y",
    metadata.name,
    "skill",
    "install",
    "all",
  ])
})
