# Using Cohall

Most commands print JSON. In scripts, check for `"status": "completed"` before
using `result`. The CLI can exit successfully after reporting a failed task.

Run `cohall --help` for the full list. For one command, try `cohall help send`
or put `--help` after the command, as in `cohall relay backup --help`.
The bare word `help` can be an argument. For example, `cohall send help` sends
it as a prompt, and `cohall relay backup help` uses it as a directory name.

## Send work

`cohall send "@macbook"` is short for `cohall delegate --target macbook`. Both
take the same options, and `cohall delegate "@macbook"` also works. If your prompt
itself starts with `@`, pass it with `--prompt`. In PowerShell, quote targets that
start with `@`. Otherwise the shell can drop the name and let Cohall choose
another worker.

Without the `@`, the name would be part of the prompt. If the first word of an
unquoted prompt is the name of a device or bot, Cohall stops before sending it.

```bash
cohall devices
cohall send "@macbook" \
  --workspace /Users/sam/dev/project \
  --prompt 'Find out why deployment 184 failed.' \
  --context 'It failed after local checks passed. I need the root cause and the evidence.'
```

- `--target` accepts a device name, hostname or ID. Names and hostnames ignore case.
  If more than one device or bot matches, use the ID from `cohall devices` or the
  full target from `cohall bots`. A device ID skips the name lookup.
- Without a target, Cohall chooses among workers that support the request.
  For new coding tasks, Cohall first considers
  connected workers with room, including the sender's own computer. Mentions of
  Xcode or a browser in the prompt or context favor workers that advertise
  those tools. To break ties, Cohall prefers idle workers, then computers
  other than the sender, then the shortest coding queue. To require a
  particular computer, name it.
  Each worker can have 100 unfinished tasks, including bot requests and
  tasks waiting for an answer.
  If no connected match has room, Cohall queues the task on a matching offline
  worker with room. For a tie between offline workers, it prefers the one it
  heard from most recently. If every matching queue is full, the relay rejects the task.
- Treat tool listings as hints. Workers look for the `xcodebuild` and `docker`
  commands. They assume a browser on macOS and look for Chrome or Chromium
  commands elsewhere. Cohall doesn't check browser sign-in, the active Xcode
  installation or access to a Docker daemon. If access matters, ask the worker
  to verify it before starting the task.
- New coding tasks use `codex`. Coding follow-ups reuse the provider of the
  latest top-level coding task in that thread. Pass `--provider claude-code`
  or `--provider opencode` to switch.
- `--workspace` takes an absolute path on the worker. Automatic routing requires
  a root listed in `cohall devices` or a path inside it. If none matches, Cohall
  creates no task. For a symlink outside the advertised roots, name the worker
  with `--target`. The worker always checks the resolved path. Your shell expands
  `$HOME` on the sender. Omit `--workspace` to use the worker's first folder.
- `--context` carries what the other agent needs to know. Cohall doesn't send your
  chat transcript. The relay [stores the context](security.md#what-stays-on-disk)
  even though `cohall thread` omits that field.

For long text, use `--prompt-file task.txt` or `--context-file notes.txt`. To read
from stdin, use a single `-` for either the prompt or the context.

```bash
cohall send "@macbook" - < task.txt
git diff --stat | cohall delegate 'Summarize these changes.' --context-file -
```

`--prompt -`, `--prompt-file -`, `--context -` and `--context-file -` all read stdin.
Use `--prompt-file ./-` for a file named `-`. To send a literal dash, run
`cohall send "@macbook" "--" -`. Keep the quotes around `"--"` in PowerShell.
Text must be UTF-8. Windows PowerShell 5.1 can change non-ASCII characters in
a pipe. Use `--prompt-file task.txt` to read the UTF-8 file directly.
Use [attachments](#send-and-receive-files) for binary data.

Two Windows shells change prompts before Cohall sees them:

- Windows PowerShell 5.1 removes double quotes inside an argument, so `{"a": 1}` arrives
  as `{a: 1}`. Put such prompts in a UTF-8 file and use `--prompt-file`.
- Git Bash turns an argument that starts with `/` into a Windows path, such as
  `/home/sam/project` or `/review`. Put `MSYS_NO_PATHCONV=1` before the command. Write
  local file paths as `C:/Users/sam/task.txt` in that command.

## Wait, or come back later

In a terminal, `send` and `delegate` show a `cohall wait <task-id>` command
when the relay accepts the task and the CLI starts waiting. Press Ctrl-C to
stop waiting, then run that command to get the result without sending the
task again. If you redirect stdout or stderr, the hint appears on stderr only when
something stops the wait early, such as an agent's shell reaching its time limit.
If the relay accepts the task but a later status check fails, the error includes
the task ID. Use `cohall wait <task-id>` or MCP `wait_task` to check the original
task before sending the work again.

The default wait for `send`, `delegate` and `wait` is 15 minutes. Use
`--timeout <seconds>` to wait from 5 seconds to 24 hours. Like Ctrl-C, a timeout
ends only the wait. Set a [deadline](#stop-work) to limit the task itself.

To send work and move on:

```bash
cohall delegate --target "@server" --no-wait --prompt 'Run the full test suite.'
cohall inbox
cohall status <task-id>
```

If the relay accepts the task but the CLI cannot write its ID, use the
recovery command on stderr. Sending the same work again can run it twice.

Lost the task ID, or want to see what is still running?

```bash
cohall tasks            # sent from this client, newest first
cohall tasks --active   # only unfinished work
```

Each page has up to 20 tasks with the worker's name and the start of the prompt.
If `hasMore` is true, add `--after <nextCursor>`. The list covers this client's
own tasks, like the inbox. If the relay is older, the command asks you to upgrade it.

The inbox shows up to 20 finished tasks and open questions, newest first.
Each entry previews up to 160 characters of the prompt and 512 of the result
or error.

If `hasMore` is true, run `cohall inbox --after <nextCursor>` with the value
from that page. Reading another page leaves earlier entries untouched.
Relays on 0.18.0 or older list the oldest first, so new results can be on a later
page. If one leaves out `nextCursor`, handle those entries and check again.

- `status` shows the full result without changing the inbox. After handling
  a finished task, run `cohall inbox ack <task-id>`. This prints the entry
  with its previews and clears it from your inbox. The relay keeps the task
  and files.
- To clear a backlog, run `cohall inbox ack --all`. This clears every finished
  entry, including ones you haven't read. Agents on the same computer usually
  share one inbox, so check for their results first. Open questions stay.
  An older relay asks you to upgrade it.
- `send`, `delegate` and `wait` write the full result to stdout before clearing
  your inbox entry. If the write fails, check `cohall inbox` and retry with
  `cohall wait <task-id>`. Keep stdout and stderr separate when saving JSON.
  If clearing it fails, the CLI writes a JSON warning with `task_id` and
  `inbox_warning` to stderr. MCP includes `inbox_warning` in the result.
  Keep the result and run `cohall inbox ack <task-id>` if the entry remains.
  Both clients allow up to two seconds for the update and skip it when the
  relay confirms the entry was already cleared or belongs to another client.
- For `needs_input`, [answer the question](#answer-a-question) or cancel the task.

If the target is offline, the task waits on the relay until it reconnects.

If a task fails with `Codex did not confirm completion`, the worker received
no answer or the turn ended early. Check the target workspace before retrying.
Codex may already have changed files.

If OpenCode hits the model's output limit, Cohall marks the task failed.
Follow up in the same thread to ask for a shorter answer or the next part.

If OpenCode's account reaches its usage limit, Cohall also marks the task
failed. OpenCode would otherwise wait for the limit to reset, which can take
days, and hold the worker's coding slot.

For a long provider error, `cohall status` keeps the beginning and end and
marks where it omitted text. For command-line stderr, it keeps the end.

## Follow up

Pass the `thread_id` from a result to continue the conversation.

```bash
cohall delegate --thread <thread-id> --prompt 'Now fix it and run the tests.'
```

If the latest top-level task went to a [named bot](#named-bots), this command
returns to that bot. Pass `--provider codex` to switch back to a coding agent.

If the relay returns a different thread, Cohall rejects the reply and leaves
the inbox alone. If the error says the relay may have accepted the follow-up,
check `cohall tasks` before sending it again.

For a coding follow-up, Cohall prefers the last computer selected for that
provider in the thread. It must still match the workspace, provider, files
and deadline. If the worker no longer matches or the provider is new to this
thread, Cohall uses the usual routing rules.

- If that worker is offline and a connected match has room, Cohall returns
  an error asking you to choose. Copy the `--target` option and device ID
  from the error to queue on the original computer, or name another one to
  start a separate session.
- Otherwise, Cohall sends the follow-up to the original worker. If its queue
  is full, the request fails even if another worker is idle.

An explicit `--target` always takes precedence.

Switching computers or providers can start a new session. Use
`cohall thread <thread-id>` to read up to 20 recent messages and 20 task records.
The newest message appears in full even when it exceeds the usual 256 KiB
message budget. If `truncated` is true, Cohall left out older messages or tasks.
Use `cohall status <task-id>` for a specific result.

By default, thread titles use up to 72 Unicode code points from the start
of the prompt. A restricted client sees a title from its own first retained prompt.

OpenCode resumes only sessions it can find in the original workspace.
If Cohall detects a missing provider session, it starts a new one and
includes a notice in the result. If the provider gives Cohall a new session ID
before the turn fails, the error includes the notice and the next follow-up
uses the new session. For Codex, this automatic retry only applies when the
missing-session error arrives before Codex writes anything to stdout.

## Answer a question

A worker that needs a decision can stop and ask. The task becomes
`needs_input`. Use `input_request.id` from `cohall status <task-id>` or
`inputRequest.id` from `cohall inbox` as the question ID.

```bash
cohall answer <task-id> --request-id <question-id> --message 'Use main.'
cohall wait <task-id>
```

For `answer` and `reply`, use `--message -` or `--message-file -` to read stdin.

The same task then continues where it stopped. Only the client that sent the task, or the
relay owner, can answer. If the reply gets lost, repeat the same command. It returns the
current task, including any new question, without changing the saved answer.

A worker asks with `cohall request-input --question '...'` and then ends its turn. It can
report a milestone with `cohall progress --message 'Running tests'`, which shows up in
`status` and `trace`. Cohall fills in the task and turn IDs for both. Once the task
resumes, the relay rejects late progress notes tagged with the previous turn.
Update both the relay and worker for this check. Older workers leave out the turn ID.

## Send and receive files

Attach up to two regular files, each between 1 byte and 256 KiB. Use the file
itself if you have a symbolic link.

```bash
cohall delegate --target "@macbook" --attach ./screenshot.png \
  --prompt 'Inspect the screenshot and return a short report file.'
cohall attachments <task-id>
cohall download <task-id> report.txt --direction output --output ./report.txt
```

The worker can return up to two files. If a task finishes without the expected file,
check `result` for `Output files omitted` and the reason. If the answer and two files
exceed 1 MiB together, the worker sends the first file that fits with the answer
and notice. It also keeps a valid file if the other is invalid. With more than
two files, none arrive. The worker may shorten a long answer to fit the reason
within 128 KiB. Named bots do not take files.

Choose a new download path. Without `--direction`, a file returned by the worker
takes precedence over an input with the same name. Use `--direction input` to
download the original.

## Stop work

```bash
cohall cancel <task-id>
```

A task that may be running shows `cancelling` until its worker confirms the
cancellation. An offline worker confirms when it reconnects. Cohall also
requests cancellation of unfinished child tasks, including their descendants.
Once cancellation starts, you can't add work under that task, even through a
child that already finished. To continue the conversation, use `--thread`
without `--parent` from a shell outside the delegated task.

For a [named bot](#named-bots), you may still need to stop the bot in its own
app. Older workers without `bot-cancellation` can't cancel a request the bot
may already have received. Such a request can outlive its parent.

To give the task a time limit, set a UTC deadline when you send it.

```bash
cohall delegate --target "@server" --deadline 2030-01-01T18:00:00Z --prompt '...'
```

The deadline includes time spent queued or waiting for an answer. Work past it fails with
`Task deadline exceeded`.

## Retry safely

Cohall retries submissions, device and bot lists, and file downloads during brief
outages (about 15 seconds). If the relay saves your task or answer but can't assign
it yet, it returns the task ID and retries assignment automatically. Use `cohall wait <task-id>` to follow it.

If the relay may have accepted a task but you got no task ID, check `cohall tasks`
or the MCP `list_tasks` tool before sending it again.

To recover a lost response, generate a UUID v4 once per task. Set `device_id` to the full
ID from `cohall devices`.

```bash
request_id=$(node -p 'crypto.randomUUID()')
cohall delegate --target "@$device_id" \
  --request-id "$request_id" \
  --prompt 'Inspect deployment 184.' --no-wait
```

Retry only the `cohall delegate` command with the same ID, input and client
credential to recover the original task. If you omit `--no-wait`, the retry
also collects the result. Like `cohall wait`, it skips the inbox update when
the relay confirms you already cleared the entry.

If a script must survive a restart, save the ID before submitting. Changing
the input under a used ID fails. For a thread follow-up with a request ID,
name the target or provider.
For a named bot, use the full target from `cohall bots`.
If the relay has pruned the task, the retry fails too. Check whether the work
finished before you send it under a new ID.

## Delegate from a delegated task

A worker with client access can delegate again. In a coding task, the CLI
inherits the thread and parent IDs. A named bot passes `--thread` and
`--parent` itself, using the IDs in the message it receives. A child cannot
extend the parent's deadline. [Cancelling the parent](#stop-work) also
requests cancellation of its children.

Codex, Claude Code and OpenCode share one coding slot per worker. If Codex
on `@laptop` needs a second opinion from Claude Code, omit the target so
Cohall can choose another worker.

```bash
cohall send --provider claude-code 'Will cp $src $dst handle paths with spaces?'
```

Each named bot has its own slot. Cohall skips slots used by queued, assigned,
running or cancelling tasks in the parent chain. If you explicitly target one
of those slots, Cohall rejects the request. A task waiting for an answer
(`needs_input`) frees its slot.

## Named bots

Run `cohall bots` to see bot names and targets. The `status` field describes
the worker. When a worker loses its gateway, the relay can still list the last
known bots. Cohall marks those entries with `"gateway_unavailable": true`.
Check stderr for warnings even if the list is empty.

```bash
cohall bots
cohall send "@Research" 'Find three useful projects to build this week.'
cohall send --thread <thread-id> 'Expand the second idea.'
```

Quote names with spaces. If two computers have a bot with the same name, use the full
target from `cohall bots`. If you submit a bot ID through the API and more than
one visible computer advertises it, include `targetDeviceId`. A deadline cannot
choose between those computers.

A bot answers with its own tools and permissions, in its normal conversation. A Cohall
thread does not give it a separate one. Each bot handles one request at a time, so
one stuck request holds up the rest. Give bot requests a deadline, or cancel one that never
gets an answer. Cancelling frees the queue, but the bot may keep working until you stop it
in its own app.

This feature is experimental. [Muse](muse.md#send-work-to-muse) needs an adapter
you run. [Grok Bot](grok-bot.md) needs a readable gateway to receive messages.
If you see a gateway warning, run `cohall doctor` on that computer before sending.
A connection outage can delay delivery. If the gateway denies access, the task
can fail immediately.

## Manage your computers

```bash
cohall devices --watch     # live queues, refreshed every five seconds
cohall doctor --all        # health, providers, workspaces, and version differences
cohall versions            # which version each computer runs
cohall usage               # task counts by computer, status, and provider
```

Use `--interval 10` to refresh every ten seconds (range 1 to 300). When the list
fills an interactive terminal, use `n` or `p`, the left and right arrows, or
Page Down and Page Up. Home and End jump to the first and last page. Press
`q` to exit a paged watch. Ctrl-C exits even on a single page. In a Linux
or macOS shell with job control, Ctrl-Z suspends the watch. Run `fg` to resume.

Changing pages uses the latest snapshot without contacting the relay. The
watch pins offline computers with unfinished work, unanswered questions and
cancellations at the top. If too many need attention, the rest come first
in the pages below. Next come workers with queued tasks, then workers with
active tasks. Among idle workers, version mismatches come first.

Below ten rows, the watch drops the title and legend to make room for
workers. In narrow terminals, `Q`, `Act`, `In` and `Cxl` show how
many tasks are queued, active, waiting for input or cancelling. Widen the
terminal to see the oldest queued task's wait time and each worker's version.

Pipe `cohall devices --watch` to another command for one JSON snapshot of
every computer you can access, across all pages. This includes each worker's
latest `lastSeenAt`.

In a terminal, each refresh checks your access. The relay can confirm the
whole list is unchanged when only heartbeat or session timestamps change.
The terminal keeps the same pages and updates the clock and queue ages.
A worker status or queue change shows up on the next refresh. With an older
relay or CLI, a list that needs multiple responses is downloaded again
on every refresh.

If an older installation rejects a snapshot over 2 MiB,
[update the relay and CLI](upgrade.md).

`cohall usage` counts retained tasks, including work on forgotten computers.
Restricted clients see only their own tasks. The CLI combines large reports
from several pages. Update both the relay and CLI if a report exceeds 2 MiB.

`cohall doctor --all` checks only computers your client can see. Its `warnings`
list counts the computers affected by each problem. One computer can have
several problems. See `devices[].warnings` for details.

If no devices are visible, check that a worker has
[joined the relay](install.md#pair-a-machine) and connected at least once.
Then check the client's [pairing permissions](security.md#choose-access-when-pairing).
Workers stay on the list when they go offline.

With an updated client and relay, `cohall devices`, `cohall doctor --all` and
MCP `list_devices` fetch up to 4,096 computers per request. Large workspaces or
bot lists can fill a page sooner.

On updated relays, `cohall bots` and MCP `list_bots` fetch only computers with
bots or gateway warnings. For a quick status check, `cohall versions` skips
workspaces, capabilities and bot lists. With an updated CLI and relay, it
fetches up to 2,048 workers per request.

Workers report `busy` while running tasks or upgrades, including when they
reconnect mid-task. They return to `online` when the last job finishes.
A busy worker can still run a bot alongside a coding task.

Tell agents what a computer is good for, then restart its worker:

```bash
cohall configure --description 'iOS builds and simulator testing'
cohall service install
```

The relay owner can list up to 1,000 credentials with `cohall sessions`.
Active credentials come first, newest first within each group. The `lastSeenAt`
field shows when the relay last [renewed the credential](install.md#when-credentials-expire).
For the worker's current status and most recent contact, use `cohall devices`.

`cohall revoke <session-id>` ends one session. `cohall forget <device-id>`
removes an offline computer along with its credentials. If tasks block removal,
the error gives the total and lists the IDs to cancel with `cohall cancel <task-id>`.
Retry `forget` for the next group if the list was too long to fit.

When either command revokes a client credential, the relay ends its pending
task waits and trace requests immediately. Tasks on other workers keep running.

## Limits

When the client accepts gzip, the relay can compress task traces and MCP thread
previews from 4 KiB. Device pages, session lists, usage reports, upgrade history,
task and inbox responses and full thread history use a 64 KiB threshold.
Size limits apply to the uncompressed JSON.

| What                                      | Limit                                                 |
| ----------------------------------------- | ----------------------------------------------------- |
| Unfinished tasks per computer             | 100                                                   |
| Finished tasks the relay keeps            | 1,000, set by `COHALL_HISTORY_TASK_LIMIT`             |
| Age of finished tasks                     | No limit unless `COHALL_HISTORY_DAYS` is set          |
| Prompt or context from file or stdin      | 128 KiB each, UTF-8                                   |
| Prompt or context via MCP or CLI argument | 131,072 UTF-16 code units each                        |
| Task sent to the worker                   | 1 MiB including JSON, questions, answers and metadata |
| Result sent to the relay                  | 1 MiB including JSON, base64 files and metadata       |
| Claude Code JSON output                   | 32 MiB including tool records                         |
| Coding agent result                       | 128 KiB                                               |
| Named bot result                          | 131,072 UTF-16 code units                             |
| Questions per task                        | 10, up to 4 KiB per question or answer                |
| Progress note                             | 1 KiB                                                 |
| Attached files                            | 2 in and 2 out, 256 KiB each                          |

The 1 MiB transfer limit includes JSON escaping. Input files travel separately.
For long prompts, prefer a file or stdin. Your OS may limit command arguments
further.

When the relay removes an old task, its files and any unread inbox entry go with it.
See [retention and exceptions](security.md#how-long-does-history-last) before lowering either limit.
