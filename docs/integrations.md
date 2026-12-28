# Agent integrations

Your agent can reach Cohall in two ways:

- **The skill** teaches it to run the `cohall` command. `cohall init` installs it, and it
  is all most people need.
- **The MCP server** gives it native tools. Use it if your agent cannot run commands, or
  if you prefer tools.

[Pair the machine](install.md#pair-a-machine) before sending work. Both options use
its saved configuration.

## Skill

Run `cohall skill` to read the bundled instructions. You can read and install
them offline, even before pairing.

```bash
cohall skill install all
```

Like `cohall init`, this installs missing copies of `SKILL.md` and lists conflicts
under `skipped_skills`. Use a target in place of `all` to install just one.

| Target           | Skill directory                    |
| ---------------- | ---------------------------------- |
| `agents` (Codex) | `~/.agents/skills/cohall`          |
| `claude`         | `~/.claude/skills/cohall`          |
| `opencode`       | `~/.config/opencode/skills/cohall` |

After upgrading, compare any local edits with `cohall skill`. To replace a
standard copy, run `cohall skill install agents --replace` with the target you
want. Even with `--replace`, Cohall skips linked files and linked directories.
Merge changes to shared skills at their source.

## MCP

Enable these tools only in a trusted agent host. They use the paired client's
[access to your workers, task history and files](security.md#who-can-read-a-task).
Give an agent its own [restricted client](security.md#choose-access-when-pairing)
if it only needs its own tasks or a few workers.

### Codex

Add this to `~/.codex/config.toml`:

```toml
[mcp_servers.cohall]
command = "npx"
args = ["-y", "@akshar5/cohall", "mcp"]
env_vars = ["COHALL_CONFIG", "COHALL_THREAD_ID", "COHALL_TASK_ID", "COHALL_TASK_RUN_ID"]
tool_timeout_sec = 960
```

`codex mcp add` leaves out the last two lines, and you want both. Codex gives MCP servers
few environment variables, so without `env_vars` a delegated Codex task cannot report
progress, ask questions, or link the work it delegates. Codex also ends tool calls after
300 seconds by default, while Cohall waits up to 900.

### Claude Code

```bash
claude mcp add --transport stdio --scope user cohall -- npx -y @akshar5/cohall mcp
```

### OpenCode

Add this to `opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "cohall": {
      "type": "local",
      "command": ["npx", "-y", "@akshar5/cohall", "mcp"],
      "enabled": true
    }
  }
}
```

### Other clients

Most accept this format:

```json
{
  "mcpServers": {
    "cohall": {
      "command": "npx",
      "args": ["-y", "@akshar5/cohall", "mcp"]
    }
  }
}
```

`cohall integrations` prints these settings from the version you have installed.

### Tools

| Tool                                                | Use                                      |
| --------------------------------------------------- | ---------------------------------------- |
| `list_devices`                                      | Find computers and their workspaces      |
| `list_bots`                                         | Find bots and their exact targets        |
| `delegate`                                          | Send work. `wait: false` returns at once |
| `wait_task`, `task_status`, `task_trace`            | Follow a task                            |
| `completion_inbox`, `acknowledge_completion`        | Collect finished work                    |
| `task_answer`                                       | Answer a worker's question               |
| `cancel_task`                                       | Stop a task                              |
| `thread_context`                                    | Read a thread's recent messages          |
| `list_task_attachments`, `download_task_attachment` | Get files                                |
| `task_progress`, `task_request_input`               | Used by the worker during a task         |

If your client stops waiting after the relay accepts a task, the task keeps running. Check
`completion_inbox` for its result. Pass `nextCursor` as `after` to read the next page.

If `delegate` or `wait_task` returns `inbox_warning`, keep the result. The task may still
appear in [your inbox](usage.md#wait-or-come-back-later). After handling it, check
`completion_inbox`. If it's still there, call `acknowledge_completion` with its `task_id`.

### Verify the MCP host

Reconnect the MCP server, ask your agent to call `list_devices`, then run
`cohall doctor`. The `mcp` check starts a separate server and lists its tools.
Without a client credential, Cohall skips that check and reports `not configured`.
The `mcp_host` field still shows recent connections from real agents.

- `observed`: an agent connected in the last seven days. The latest session shows whether
  it listed and called tools.
- `not_observed`: none did. Check the command, whether the server is enabled, and
  `COHALL_CONFIG`.
- `unavailable`: Cohall could not read its local record. The report says how to fix it.

Cohall keeps up to eight recent launches in a private folder next to your config
(`config.json.mcp-hosts` by default). It records the MCP client's name and version,
timestamps and tool counts. Prompts, arguments and results stay out of these records. Cohall
removes records after seven days of inactivity on the next diagnostics update.

MCP tools still work if the folder is unavailable. Use a dedicated folder you own
with no symlink or junction and mode `700` on Linux and macOS. Cohall creates it
automatically if it is missing.

Cohall groups the first 50 ms of startup activity into one update. If another
program holds the file open on Windows, Cohall retries for a few seconds while
tools keep working. If the record is still stale, close the file and call
`list_devices` to refresh it.

After an upgrade, tool results tell you when the MCP server needs a restart.

## Isolated environments

If your agent runs with its own home directory or a restricted environment, give the MCP
server `COHALL_CONFIG` with the absolute path of the configuration file, or
`COHALL_RELAY_URL` and `COHALL_CLIENT_TOKEN`. Never put an owner or device token in an MCP
configuration.
