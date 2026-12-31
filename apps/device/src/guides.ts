import { allowOptions, noPositionals, parseArguments } from "./arguments.ts"
import { commandOutput } from "./command-output.ts"
import { isPackageRunnerPath } from "./package-runner.ts"
import onboarding from "../../../docs/onboarding.md" with { type: "text" }
import skill from "../../../skills/cohall/SKILL.md" with { type: "text" }

// The installed command starts about four times faster than npx, which can also pick another copy.
const cohall = isPackageRunnerPath(process.argv[1] ?? "")
  ? ["npx", "-y", "@akshar5/cohall"]
  : ["cohall"]
const mcp = [...cohall, "mcp"]
const [command, ...args] = mcp

const guides = {
  onboard: onboarding,
  skill,
  integrations: JSON.stringify(
    {
      cli_skill: `${cohall.join(" ")} skill install all`,
      codex_mcp: [
        "[mcp_servers.cohall]",
        `command = "${command}"`,
        `args = ${JSON.stringify(args).replaceAll(",", ", ")}`,
        'env_vars = ["COHALL_CONFIG", "COHALL_THREAD_ID", "COHALL_TASK_ID", "COHALL_TASK_RUN_ID"]',
        // Allow time for Cohall's default 900-second wait plus transport overhead.
        "tool_timeout_sec = 960",
      ].join("\n"),
      claude_mcp: `claude mcp add --transport stdio --scope user cohall -- ${mcp.join(" ")}`,
      opencode_mcp_add: `opencode mcp add cohall -- ${mcp.join(" ")}`,
      stdio_config: { command, args },
      opencode_mcp: {
        type: "local",
        command: mcp,
        enabled: true,
      },
    },
    null,
    2,
  ),
}

export const runGuide = async (
  command: keyof typeof guides,
  raw: ReadonlyArray<string>,
): Promise<void> => {
  const arguments_ = parseArguments(raw)
  if (command === "skill" && arguments_.positionals.length > 0) {
    allowOptions(arguments_, ["replace"])
    if (arguments_.positionals[0] !== "install" || arguments_.positionals.length > 2) {
      throw new Error("Usage: cohall skill install [agents|claude|opencode|all] [--replace]")
    }
    const { installSkill } = await import("./install-skill.ts")
    const result = await installSkill(
      arguments_.positionals[1] ?? "all",
      arguments_.options.has("replace") ? "replace" : "install",
    )
    return commandOutput.print(JSON.stringify(result, null, 2))
  }
  allowOptions(arguments_, [])
  noPositionals(arguments_, command)
  return commandOutput.print(guides[command].trimEnd())
}
