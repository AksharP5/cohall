import onboarding from "../../../docs/onboarding.md" with { type: "text" }
import skill from "../../../skills/cohall/SKILL.md" with { type: "text" }

const guides = {
  onboard: onboarding,
  skill,
  integrations: JSON.stringify(
    {
      cli_skill: "npx -y @akshar5/cohall skill install all",
      // Codex starts MCP servers without the caller's environment unless env_vars names it.
      codex_mcp: [
        "[mcp_servers.cohall]",
        'command = "npx"',
        'args = ["-y", "@akshar5/cohall", "mcp"]',
        'env_vars = ["COHALL_CONFIG", "COHALL_THREAD_ID", "COHALL_TASK_ID", "COHALL_TASK_RUN_ID"]',
        // Codex ends tool calls after 300 seconds by default; Cohall waits up to 900.
        "tool_timeout_sec = 960",
      ].join("\n"),
      claude_mcp:
        "claude mcp add --transport stdio --scope user cohall -- npx -y @akshar5/cohall mcp",
      stdio_config: {
        command: "npx",
        args: ["-y", "@akshar5/cohall", "mcp"],
      },
      opencode_mcp: {
        type: "local",
        command: ["npx", "-y", "@akshar5/cohall", "mcp"],
        enabled: true,
      },
    },
    null,
    2,
  ),
}

export const printGuide = (command: keyof typeof guides): void =>
  console.log(guides[command].trimEnd())
