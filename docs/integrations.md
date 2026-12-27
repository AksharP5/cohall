# Agent integrations

CLI plus skill is the recommended integration. MCP is available for harnesses
that prefer native tool discovery. Both create the same relay tasks; use one
entry point per task.

When no target is selected, automatic routing prefers online devices and matching
workspace roots and capabilities. Between otherwise equal devices, it picks an
idle one over one already running a task. A thread follow-up prefers the device
that last ran its provider in the thread, so the provider session resumes. If that
device is offline and still the best match, the follow-up queues there. If
automatic routing would switch away from an eligible offline device, the relay
returns 409. Target the original device to queue the follow-up, or target
another device to start fresh. A follow-up without a provider
uses the provider of the thread's latest top-level turn. If an older relay
pruned that turn and only child tasks remain, choose a destination with
`--target` or a coding provider with `--provider`.

For automatic follow-ups, the CLI and MCP request the destination without
downloading the thread's messages or tasks. Older relays may return the full
history window.

`cohall thread <thread-id>` and MCP `thread_context` use
`GET /api/threads/<thread-id>?view=history`. The relay returns up to 20 recent
messages (256 KiB) and 20 recent task summaries (768 KiB), oldest first within
each list. Prompts and results appear in messages. Task summaries omit those
fields and the original handoff context before the relay applies the size limit.
Check `truncated` for omitted history. Omit `view` for the full task records
within the same limits. Older relays return the full records and may fit fewer
tasks in the response.

Workspace matching uses the target device's path rules, including Windows drive
letters and separators. The worker validates workspace access before starting
the task. Pass a single `--workspace` to `send` or `delegate`. During device
setup, repeat `--workspace` to configure up to 64 allowed roots.

The relay accepts up to 100 unfinished tasks per device. Queued, assigned,
running, paused and cancelling tasks all count. A local gateway can advertise
up to 256 bots per device.

CLI prompt and context files are limited to 128 KiB each. Message files allow
512 KiB and at most 131072 characters. Cohall enforces these limits while reading,
including growing files and named pipes.

For queued work, `cohall inbox` or the MCP `completion_inbox` tool lists questions
awaiting answers and results the sending client has not handled. Fetch a full
result with `cohall status <task-id>` or `task_status`, then use
`cohall inbox ack <task-id>` or `acknowledge_completion` to remove it from the inbox. A synchronous `delegate`
and a `wait` or `wait_task` that returns a finished result acknowledge it automatically.

While MCP `delegate` or `wait_task` waits, Cohall sends a progress notification
every 20 seconds when the host requests progress. Hosts that reset their request
timeout on progress, including OpenCode, keep waiting past their 60-second default.
Cancelling an MCP `delegate` or `wait_task` request stops its wait and polling.
Closing the host's MCP input stream also stops active waits and shuts down the
Cohall MCP process.
Accepted work continues. To stop it, use `cancel_task` or a task deadline.
Later completions stay in the inbox.

## Retrying submissions

Generate and save a UUID v4 before submitting work. Pass it as `--request-id`
on `send` or `delegate`, or as `request_id` on the MCP `delegate` tool:

```bash
cohall delegate --target @<device-id> \
  --request-id 11111111-1111-4111-8111-111111111111 \
  --prompt 'Inspect deployment 184.' --no-wait
```

After a lost response, repeat the submission with the same ID, input, and client
credential. The relay returns the original task's current state, including
after a relay restart. Retries create no second task or thread message. Worker
execution remains at least once: a run interrupted by a disconnect can restart.
If the worker is still running that turn, it confirms the active run after
reconnecting so progress and clarification continue without starting it again.
The task keeps its original start time and its trace records the new acknowledgment.
If the relay saves a result but cannot send the acknowledgment, it closes that
connection. A worker that still holds the reply sends it again on reconnect.
The relay acknowledges the saved result and resumes the queue.
Separate commands without an ID each create a new task.

Use a device UUID or `@device-uuid/bot-id` from `cohall bots` for retries. These
targets bypass live name discovery, including submissions without a request ID.
With a request ID, the original task can still be recovered after its target is
forgotten or stops advertising the provider. Unknown device UUIDs return the
relay's target error. After a device UUID, Cohall treats the part after the
slash as an exact bot ID. A missing ID fails even if another bot has that name.
To use a display name, pass the device name too, for example `@cloud/Research`.
Names require discovery on each call. Both names can contain slashes. For
example, `@Mac/Studio/UI/UX` can address `UI/UX` on `Mac/Studio`. If a bot
called `Studio/UI/UX` also runs on `Mac`, Cohall asks you to use a target
from `cohall bots` before sending the task.

With a request ID, a thread follow-up must select a target or provider explicitly.
Select the bot explicitly for a bot follow-up.

Sending already waits out a relay or network outage of about 15 seconds. It repeats the
submission with one ID, so a lost response does not create a second task. Use your own
ID to retry across longer outages or separate commands.

Reading, answering, or cancelling a task waits out the same outage, as do its inbox,
thread, and trace. So do a worker's progress notes and questions, which also wait for
the worker to reconnect. Repeating an answer returns the resumed task. A different
answer to the same question returns HTTP 409.

IDs belong to the original requester credential. Another pairing or the relay
owner has a separate ID namespace. Keep all task input unchanged, including
context, thread and parent IDs, workspace, target, provider, deadline, and attachment
names and bytes. Reusing an ID with changed input returns HTTP 409. An empty attachment
list can be omitted. A retry can spell out Codex when the original request used
Codex. A follow-up that inherited another provider keeps that provider.

Used IDs and input hashes remain in the relay database and its backups after
terminal task history is pruned. They have no expiry. The retained record has no
prompt, context, or attachment content. If the original task was pruned, retrying
returns HTTP 410 and the ID stays consumed. Check whether that work completed
before deciding to submit new work with a new ID. Upgrade older relays before
using request IDs; clients reject unsupported relays before submission.

## Clarification and resume

A worker missing essential information can ask the sender, then end its current
turn immediately:

```bash
cohall request-input --question 'Which branch should I use?'
```

The task and current turn IDs are inherited during delegated coding work.
Outside that environment, supply `<task-id>` explicitly. `--run-id <run-id>`
selects a specific worker turn. Otherwise Cohall uses a client or owner
credential to call `GET /api/tasks/<task-id>?view=turn`. The relay returns
the task ID and, when available, the current run ID. Older relays may return
the full task instead. A device-only worker credential can request
input whenever the turn ID is inherited or supplied.
MCP provides `task_request_input` with `question`, optional `task_id`, and optional
`run_id`. Grok Bots use the callback command supplied in their handoff with
`--question` and its `--run-id`.

After the worker ends its turn, the task becomes `needs_input` and frees its
worker slot. `delegate`, `send`, and `wait` return at this state as well as at a
terminal result. Read `input_request.id` and `input_request.question` in their
JSON or `status`; inbox entries use `inputRequest` instead. Questions cannot be
acknowledged as completions.

A disconnected coding worker may still be running. The relay queues the original
turn for replay and waits for the worker to confirm that it ended. Answer the
question once the task reaches `needs_input`.

The original requester credential or relay owner answers the current question.
On a relay host without a client pairing, client commands can use the owner credential.
The local owner-token file is used only with a loopback relay URL. Set
`COHALL_TOKEN` explicitly for owner access through another address.

```bash
cohall answer <task-id> --request-id <question-id> --message 'Use main.'
cohall wait <task-id> --timeout 1800
```

Answers also support `--message-file <path>` or `--message -` for stdin. MCP
provides `task_answer` with `task_id`, `request_id`, and `answer`, followed by
`wait_task`. A stale question ID or duplicate answer is rejected. Use known
facts from the conversation; ask the user when the answer is missing.

The same task and thread resume on their original target, using the saved
provider session when available. Answered questions are included in the resumed
prompt, including after a restart. An offline target waits in the queue. Each
task permits ten questions; each question and answer must be nonblank and at most
4096 UTF-8 bytes. Cancel a paused task with `cohall cancel <task-id>`.
Undispatched turns cancel immediately, including when a clarification answer is
still queued. Tasks that may have reached a worker stay `cancelling` until
it confirms that it stopped, including tasks requeued after a disconnect and paused
tasks. An offline worker acknowledges the cancellation after reconnecting.
The relay saves a parent's cancellation and the stops for its active descendants
in one transaction before notifying workers. If storage fails during that
transaction, retry the parent cancellation after storage recovers. A bot on an
older worker without cancellation support may still finish its current request.

For coding tasks, the worker waits for provider cleanup, including an OpenCode
session lookup. A detached helper whose launcher has already exited can outlive
cancellation. The worker waits up to five seconds for inherited output pipes to
close. Check external side effects before retrying consequential work.

The assigned task, including its prompt, context, and clarification history,
must fit the 1 MiB transfer limit. Oversized assignments fail with an explicit
error; retry with a shorter prompt or context.

Each task supports up to ten clarification questions. If a Bot ends its turn
with another question after that limit, the task fails with a visible error
and releases the Bot for subsequent work.

Upgrade the relay, requester, and worker before using clarification. Resumed
tasks and Bot turns using a run ID remain queued while the worker lacks
clarification support. Inbox checks
and waits poll the relay; Cohall does not wake a requester to deliver a question.

## Task deadlines

`--timeout` and MCP `timeout_seconds` limit how long the requester waits.
The limit covers task-status lookup and polling, including slow responses.
After the first status, polling continues through relay restarts and gateway errors.
Timing out stops the wait; accepted work continues and later completions stay in the inbox.
To stop work at a fixed time, give `delegate` a future UTC timestamp:

```bash
cohall delegate --target @linux --no-wait \
  --deadline 2030-01-01T18:00:00Z \
  --prompt 'Run the test suite and report failures.'
```

MCP `delegate` accepts `deadline` in the same format. HTTP `POST /api/tasks`
accepts `expiresAt`. Task results return `expires_at`; relay task records and
traces use `expiresAt`. Omit the field for work without a deadline.

The deadline covers queueing, execution, and time awaiting clarification.
Tasks delegated from it inherit the deadline unless they set an earlier
one. Restarting or resuming a task keeps its original deadline. An expired task
fails with `Task deadline exceeded`. Turns that have not been dispatched or
are paused for clarification fail on the relay. Turns that may still be running
stay `cancelling` until the worker confirms termination.
An offline worker acknowledges after reconnecting; its local timer stops active
work even while disconnected. A manual cancellation requested before the
deadline still finishes as `cancelled`.

Upgrade the requester, relay, and target worker before using deadlines. Cohall
rejects older relays and targets that do not advertise deadline support. Saved
deadline tasks stay queued if their worker is downgraded, and still expire.

At the deadline of a bot request, the worker stops waiting for the reply, so the
bot's next request can start. The bot may keep working, and a late reply is refused.
The bot's worker must advertise `bot-cancellation`.

## Worker progress

Workers can report a brief milestone with `cohall progress --message "Running
tests"` or MCP `task_progress`. Both inherit the task ID during delegated work;
otherwise supply the task ID explicitly. Notes must be nonblank and at most
1024 UTF-8 bytes. Only the task's target device or relay owner may update a
running task. With only a worker credential, MCP offers `task_progress` and
`task_request_input`. Other tools require a client or owner credential.
Use milestones, never logs or secrets.

`cohall status <task-id>`, `cohall trace <task-id> --follow`, and MCP `task_status`
and `task_trace` include the latest note and timestamp. Notes replace one another
and clear when work is requeued, pauses for input, or finishes.
Reporting progress requires an updated relay; it does not change task status
or acknowledge a completion.

The CLI and MCP use `GET /api/tasks/<task-id>?view=status` for status checks
and waits. This returns task and target IDs, provider, status, deadline, progress,
result or error, and the current question in `clarifications` when input is
needed. Add `&wait=20` to hold the request for up to 20 seconds (allowed range
1 to 25). The relay responds early when the task finishes or pauses for input.
For live progress notes, use `cohall trace <task-id> --follow`.

The CLI and MCP also request `?view=status` when posting to `/api/tasks`,
`/api/tasks/<task-id>/answer` and `/api/tasks/<task-id>/cancel`. This keeps the
original prompt, context and past answers out of replies, including retries.
Workers still receive the full assignment. Omit `view` for the full task.
Older relays ignore `view` and return the full task.

For `trace --follow`, start with `GET /api/tasks/<task-id>/trace?wait=20`.
Pass the returned revision in `&after=<revision>&view=changes` on later requests.
An idle timeout returns JSON `null`. Keep the same revision and wait again.
A change returns the full trace. Older relays can return a full trace on every
request, including when nothing changed.

## CLI plus skill

```bash
npx -y @akshar5/cohall skill install all
npx -y @akshar5/cohall doctor
```

This installs the embedded skill into:

- `~/.agents/skills/cohall` for Codex-compatible skill loaders;
- `~/.claude/skills/cohall` for Claude Code;
- `~/.config/opencode/skills/cohall` for OpenCode.

With a client credential, `doctor` starts Cohall's MCP server and verifies that
it lists tools. The report labels `mcp` as a **server self-test**. This probe
never counts as an agent host connection and does not call a tool.

### Verify the MCP host

After adding Cohall to your harness, restart or reconnect its MCP server and
ask the agent to call `list_devices`. Then run `cohall doctor` with the same
configuration used by that MCP server and inspect `mcp_host`:

- `not_observed`: no retained host initialization was seen. If you expected
  MCP, check the host's command, arguments, enabled state, and `COHALL_CONFIG`,
  then restart its Cohall connection. CLI and skill users do not need MCP.
- `observed`: at least one recorded host completed initialization. Inspect
  the latest session's stages rather than treating this as current connection
  status. A launch without initialization points to a startup or handshake
  problem; initialization without `tools_list` points to tool discovery.
- `unavailable`: local diagnostic storage could not be read. Follow the report's
  access or reset guidance before retrying.

Each session records launch time and server version, initialization time and
the client-reported name/version, the last successfully sent tool list and its
count, received tool-call count/time, and close time when observed. A received
tool call can fail or be cancelled; its count does not establish successful
execution. Historical records cannot prove that a host is connected now.

Evidence is stored locally in `<config_path>.mcp-hosts`, isolated for each
configuration, with at most eight recent records retained for seven days.
If a reader briefly blocks a file replacement, Cohall retries up to five times
at varying intervals, waiting a total of up to 250 ms. Persistent storage failures
produce one warning on stderr and stop recording for that launch. MCP tools
continue working.
Records contain no tool names, arguments, results, relay URLs, tokens, or
conversation content. Older Cohall servers create no records. Reconnect an
updated server to start recording.

A running MCP server checks its launched executable at most once per minute
when returning tool results. If that file changes to a different Cohall version,
the next checked result includes a notice to restart the Cohall MCP connection
in your agent host. Each detected version produces one notice; the tool's
normal result is preserved. The server does not restart an active session.
Version probes time out after two seconds and failed probes retry on a later
tool call. This detects changes to the launched file, including a replaced
symlink target. It does not check the npm registry or other installations. An
`npx` session using an unchanged cache path must be restarted to load a newer
package.

`doctor` also checks the client credential with an authenticated relay request.
The `client_authentication` result separates rejected credentials and relay
request failures from an offline device. `client_credential` reports only
whether a credential is configured. The authentication check is skipped when
the relay is unreachable or no client credential is configured.

`doctor` warns when a configured Grok Bot gateway is unavailable in automatic
provider mode or when `grok-bot` is explicitly selected. An explicit provider
list that excludes `grok-bot` skips this warning.

A worker that cannot read its gateway reports that to the relay. Other devices
then see `"botsUnavailable": true` on that computer in `cohall devices`, and a
`Grok Bot gateway unavailable on <device>` line on stderr from `cohall bots`
and in `list_bots`. The relay keeps the last bots it saw there, so
`cohall send @BotName` still works and the message waits for a gateway that is
restarting. If it stays unavailable, fix it
on the Bot computer with `doctor` there. The relay and that worker must both run
a version that reports it.

Any other harness with shell access can invoke the CLI directly. No Cohall UI
extension is required.

Use `cohall bots` to discover named bots that can receive work and `cohall send @BotName` to
message one. MCP exposes the same discovery through `list_bots`; `delegate`
infers `grok-bot` from a Bot target. See [named bots](../README.md#message-named-bots)
for messaging details. Bots on current [Grok Bot computers](grok-bot.md) can only send.

Device discovery uses `GET /api/devices/page`, returning `devices` and an
optional `nextCursor`. Pass that cursor as `after` on the next request; an absent
cursor ends the list. Keep the same `view` on each request. Pages follow device
UUID order and contain at most 3 MiB of JSON. Clients sort the final list by name.

| View             | Fields                                                            | Devices per page |
| ---------------- | ----------------------------------------------------------------- | ---------------- |
| Default          | Complete device records, including workspaces and queue counts    | Up to 16         |
| `?view=versions` | Device ID, name, status and version                               | Up to 256        |
| `?view=health`   | Device records except bots, capabilities and connectedAt          | Up to 256        |
| `?view=targets`  | Host identity and status, gateway availability, bot IDs and names | Up to 256        |
| `?view=bots`     | Target fields plus bot descriptions                               | Up to 16         |

When resolving a name, the CLI and MCP send the target without its leading `@`
in the percent-encoded `Cohall-Target` header on each targets page. The relay
keeps all hosts, gateway warnings and possible bot matches. The client still
checks for ambiguous names. Older relays ignore the header and return all bots.
Use the full `@<device-uuid>/<bot-id>` from `cohall bots` to skip discovery entirely.

`cohall doctor --all` uses the health view. It still reports unavailable bot
gateways and queued work. Older relays can ignore `view` and return full records.
If a relay rejects the health view, the CLI requests the default pages.

`GET /api/devices` still returns the full array for older clients.
Updated clients fall back to that array on older relays, retaining its 2 MiB
response limit. Upgrade both the relay and client for large device or Bot
inventories.

When delegating from a conversation, the sending agent must distill why the user
is asking, relevant facts and prior findings, constraints, and the intended
decision into Cohall's `context` field. Cohall cannot read the harness transcript
itself. Send a focused brief rather than the raw chat; omit context only for a
self-contained task.

## Codex MCP

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.cohall]
command = "npx"
args = ["-y", "@akshar5/cohall", "mcp"]
env_vars = ["COHALL_CONFIG", "COHALL_THREAD_ID", "COHALL_TASK_ID", "COHALL_TASK_RUN_ID"]
tool_timeout_sec = 960
```

Codex starts MCP servers with only a few basic environment variables.
`env_vars` passes the Cohall configuration path and, during delegated work, the
task, turn, and thread IDs that `task_request_input`, `task_progress`, and
`delegate` inherit. Without it, those tools in a delegated Codex task ask for a
task ID, and a nested `delegate` is not linked to its parent, so work sent back
to the same device waits behind the parent until the wait times out.
Codex also ends an MCP tool call after 300 seconds by default, while `delegate`
and `wait_task` wait up to 900 seconds. `tool_timeout_sec` lets those waits
finish; raise it above any larger `timeout_seconds` you pass.
`codex mcp add cohall -- npx -y @akshar5/cohall mcp` creates the entry without
`env_vars` or `tool_timeout_sec`; add those lines afterward.

When a host ends a `delegate` call early, the agent receives no task ID, but
the task keeps running and its result later appears in `completion_inbox`.
Pass a `request_id` so a retry returns the original task instead of starting
the work again.

## Claude Code MCP

```bash
claude mcp add --transport stdio --scope user cohall -- \
  npx -y @akshar5/cohall mcp
```

Equivalent project `.mcp.json`:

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

## OpenCode MCP

Add to `opencode.json`:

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

## Isolated environments

For a hosted Muse sandbox, see [Muse setup](muse.md) for client-only pairing, proxy
access, collecting delegated results, and sending work to Muse.

The MCP subprocess reads the current user's Cohall configuration. If a harness
uses an isolated environment, pass `COHALL_CONFIG` with an absolute path to that
configuration file. Alternatively pass `COHALL_RELAY_URL` and
`COHALL_CLIENT_TOKEN` directly.

Never place an owner or device token in an MCP configuration. Task tracing through
`cohall trace <task-id>` or `task_trace` omits prompts, final results, credentials,
and provider session IDs. It includes worker progress and clarification text;
inspect those fields before sharing a trace.
