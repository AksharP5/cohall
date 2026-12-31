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
If you run out of space during installation, free up space and rerun the same
command. Cohall removes the incomplete copy when the write fails.

| Target           | Skill directory                    |
| ---------------- | ---------------------------------- |
| `agents` (Codex) | `~/.agents/skills/cohall`          |
| `claude`         | `~/.claude/skills/cohall`          |
| `opencode`       | `~/.config/opencode/skills/cohall` |

`cohall upgrade` [refreshes copies you haven't edited](upgrade.md). Compare any local
edits with `cohall skill`. To replace a copy yourself, run
`cohall skill install agents --replace` with the target you want. Even with `--replace`, Cohall skips linked files and linked directories.
Merge changes to shared skills at their source.

## MCP

Enable these tools only in a trusted agent host. A client connection uses the
profile's [access to your workers, task history and files](security.md#who-can-read-a-task).
Give an agent its own [restricted client](security.md#choose-access-when-pairing)
if it only needs its own tasks or a few workers.

If your agent can't find `cohall`, use the full path from `command -v cohall`. Without a
global install, use `npx -y @akshar5/cohall mcp`. It starts more slowly.

### Codex

Add this to `~/.codex/config.toml`:

```toml
[mcp_servers.cohall]
command = "cohall"
args = ["mcp"]
env_vars = ["COHALL_CONFIG", "COHALL_THREAD_ID", "COHALL_TASK_ID", "COHALL_TASK_RUN_ID"]
tool_timeout_sec = 960
```

Keep the last two [Codex settings](https://developers.openai.com/codex/mcp/).
`env_vars` passes the configuration path and task IDs so tools can report progress,
ask questions and link follow-ups to the right task. The 960-second timeout leaves
room for Cohall's default 15-minute wait.

### Claude Code

```bash
claude mcp add --transport stdio --scope user cohall -- cohall mcp
claude mcp get cohall
```

If [Claude Code](https://code.claude.com/docs/en/mcp) skips the connection
check in an untrusted folder, verify it in a project you trust.

### OpenCode

Let [OpenCode](https://opencode.ai/docs/mcp-servers/) write the configuration
that matches your version.

```bash
opencode mcp add cohall -- cohall mcp
opencode mcp list
```

If prompted, choose a local server and enter `cohall mcp`.
Look for `cohall` marked `connected`. In `cohall integrations`, use the
`opencode_mcp_add` command, or copy the `opencode_mcp` settings into
`mcp.cohall` if your version uses that layout.

### Other clients

For clients that use `mcpServers`, add this entry.

```json
{
  "mcpServers": {
    "cohall": {
      "command": "cohall",
      "args": ["mcp"]
    }
  }
}
```

`cohall integrations` prints these settings from the version you have installed.

### Tools

With a client credential you get the tools below. A worker-only connection
exposes just `task_progress` and `task_request_input` for its assigned work.

| Tool                                                | Use                                      |
| --------------------------------------------------- | ---------------------------------------- |
| `list_devices`                                      | Find computers and their workspaces      |
| `list_bots`                                         | Find bots and their exact targets        |
| `delegate`                                          | Send work. `wait: false` returns at once |
| `wait_task`, `task_status`, `task_trace`            | Follow a task                            |
| `list_tasks`                                        | Find a lost task ID or unfinished work   |
| `completion_inbox`, `acknowledge_completion`        | Collect finished work                    |
| `task_answer`                                       | Answer a worker's question               |
| `cancel_task`                                       | Stop a task                              |
| `thread_context`                                    | Read a thread's recent messages          |
| `list_task_attachments`, `download_task_attachment` | Get files                                |
| `task_progress`, `task_request_input`               | Used by the worker during a task         |

In `list_bots`, `status` describes the worker. A [bot](usage.md#named-bots)
with `gateway_unavailable: true` may be out of date even on an online worker.
Check the tool's warnings even if the list is empty.

If your client stops waiting after the relay accepts a task, the task keeps running.
Check `completion_inbox` for results and questions. Pass `nextCursor` as `after` to
read the next page. Use an entry's `id` as `task_id` in `task_status` for the full result.

If `delegate` or `wait_task` returns `inbox_warning`, keep the result. The task may still
appear in [your inbox](usage.md#wait-or-come-back-later). After handling it, check
`completion_inbox`. If the entry remains, pass its `id` as `task_id` to
`acknowledge_completion`. This clears the entry and returns it with previews.

### Verify the MCP host

Reconnect the MCP server. Ask a client agent to call `list_devices`. For a
worker-only agent, check that its two tools appear in the host.

Run `cohall doctor`. The `mcp` check starts a separate server and lists its
tools. Without a client credential, Cohall skips that check and reports
`not configured`. The `mcp_host` field still shows recent host connections.

- **`observed`** means at least one recent session connected. Check
  `sessions` for your client, `tools_list` and `tools_call_count`.
- **`not_observed`** means no recent record shows a connection. Check the
  launch command, whether the server is enabled and `COHALL_CONFIG`.
- **`unavailable`** means Cohall couldn't read a valid local record. Check
  the error and folder permissions.

Cohall keeps up to eight recent launches in a private folder next to your config
(`config.json.mcp-hosts` by default). It records the MCP client's name and version,
timestamps and tool counts. Prompts, arguments and results stay out of these records. Cohall
removes records after seven days of inactivity on the next diagnostics update.

MCP tools still work if the folder is unavailable. Use a dedicated folder you own
with no symlink or junction and mode `700` on Linux and macOS. Cohall creates it
automatically if it is missing.

On Windows, another program holding the file open can delay updates.
Close the file and reconnect the server to refresh the record.

Reconnect after an upgrade. If the executable in use changes version, a tool
result can also remind you to restart. A server launched from an `npx` cache
may use a different copy from your global CLI.

## Isolated environments

If your agent runs with its own home directory or a restricted environment, give the MCP
server `COHALL_CONFIG` with the absolute path of the configuration file, or
`COHALL_RELAY_URL` and `COHALL_CLIENT_TOKEN`. Never put an owner or device token in an MCP
configuration.
