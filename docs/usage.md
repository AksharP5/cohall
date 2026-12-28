# Using Cohall

Most commands print JSON. In scripts, check for `"status": "completed"` before
using `result`. The CLI can exit successfully after reporting a failed task.

## Send work

`cohall send @macbook` is short for `cohall delegate --target @macbook`. Both take
the same options.

```bash
cohall devices
cohall send @macbook \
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
  Xcode or a browser help choose among them. To require a particular computer,
  name it. Ties go to the shortest coding queue. Each worker can have 100
  unfinished tasks, including bot requests and tasks waiting for an answer.
  If no connected match has room, Cohall queues the task on a matching offline
  worker with room. If every matching queue is full, the relay rejects the task.
- New coding tasks use `codex`. Follow-ups use the thread's last provider. If that
  provider is missing, Cohall lists the available choices. Pass `--provider claude-code`
  or `--provider opencode` to switch.
- `--workspace` takes an absolute path on the worker. Automatic routing requires
  a root listed in `cohall devices` or a path inside it. If none matches, Cohall
  creates no task. For a symlink outside the advertised roots, name the worker
  with `--target`. The worker always checks the resolved path. Your shell expands
  `$HOME` on the sender. Omit `--workspace` to use the worker's first folder.
- `--context` carries what the other agent needs to know. Cohall doesn't send your
  chat transcript. The relay [stores the context](security.md#what-stays-on-disk)
  even though `cohall thread` omits that field.

For long text, use `--prompt-file` and `--context-file`, or `-` to read one of them from
stdin. Save text as UTF-8. Cohall rejects invalid text before sending the task.
Use [attachments](#send-and-receive-files) for binary data.

## Wait, or come back later

`send` and `delegate` wait up to 15 minutes. Change that with `--timeout <seconds>`, up to 24
hours. When the wait ends, the task keeps running.

To send work and move on:

```bash
cohall delegate --target @server --no-wait --prompt 'Run the full test suite.'
cohall inbox
cohall status <task-id>
```

The inbox shows up to 20 finished tasks and open questions, oldest first.
If `hasMore` is true, run `cohall inbox --after <nextCursor>` with the value
from that page. Reading another page leaves earlier entries untouched.
On older relays without `nextCursor`, handle earlier entries and check again.

- `status` shows the full result. Run `cohall inbox ack <task-id>` after handling
  a finished task. This clears the entry and leaves the task and files on the relay.
- `cohall wait <task-id>` resumes waiting. The CLI and MCP wait up to two seconds
  to clear a finished result from your inbox. If you get `inbox_warning`, keep
  the result and check `cohall inbox`. If the entry remains, acknowledge it
  with `cohall inbox ack <task-id>`.
- For `needs_input`, [answer the question](#answer-a-question) or cancel the task.

If the target is offline, the task waits on the relay until it reconnects.

## Follow up

Every result includes a `thread_id`. Pass it back to continue the same provider session
on the same computer:

```bash
cohall delegate --thread <thread-id> --prompt 'Now fix it and run the tests.'
```

For coding tasks, Cohall first tries the computer that last ran that provider in the
thread. It keeps the follow-up there even if another computer is idle or the prompt
mentions tools like Xcode or Chrome. The worker still needs to match the workspace,
provider, file and deadline requirements. When you switch to a provider the
thread hasn't used, Cohall chooses a worker as it would for a new task.

If the previous worker is offline, the follow-up queues there unless a connected
match has room. In that case, choose with `--target`. Name the original computer
to wait for it to reconnect.
Switching computers or providers can start a new session. Use
`cohall thread <thread-id>` to read up to 20 recent messages and 20 task records.
The newest message appears in full even when it exceeds the usual 256 KiB
message budget. If `truncated` is true, Cohall left out older messages or tasks.
Use `cohall status <task-id>` for a specific result.

OpenCode resumes a session only in the workspace where it started. When a session is
gone, the task starts a new one and says so in its result.

## Answer a question

A worker that is missing something essential can stop and ask. The task becomes
`needs_input`, and the question appears in the command's output and in your inbox:

```bash
cohall answer <task-id> --request-id <question-id> --message 'Use main.'
cohall wait <task-id>
```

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
cohall delegate --target @macbook --attach ./screenshot.png \
  --prompt 'Inspect the screenshot and return a short report file.'
cohall attachments <task-id>
cohall download <task-id> report.txt --direction output --output ./report.txt
```

The worker can return up to two files. Claude Code needs permission to write them.
If a task finishes without the expected file, check `result` for `Output files omitted`.
The worker may shorten a long answer to fit the reason within 128 KiB. Named bots
do not take files.

Choose a new download path. Without `--direction`, a file returned by the worker
takes precedence over an input with the same name. Use `--direction input` to
download the original.

## Stop work

```bash
cohall cancel <task-id>
```

A task that may be running shows `cancelling` until its worker confirms that it stopped.
An offline worker confirms when it reconnects. Cancelling a task also cancels the work it
delegated.

To stop work at a fixed time, set a deadline when you send it:

```bash
cohall delegate --target @server --deadline 2030-01-01T18:00:00Z --prompt '...'
```

The deadline includes time spent queued or waiting for an answer. Work past it fails with
`Task deadline exceeded`.

## Retry safely

Cohall already retries through relay and network outages of about 15 seconds without
creating a second task. For scripts that must survive longer outages, choose the ID
yourself:

```bash
cohall delegate --target @<device-id> \
  --request-id 11111111-1111-4111-8111-111111111111 \
  --prompt 'Inspect deployment 184.' --no-wait
```

Use a new UUID v4 for each piece of work. Repeating the command with the same client
credential returns the original task. Changing the input under a used ID fails.
If the relay has pruned the task, the retry fails too. Check whether the work
finished before you send it under a new ID.

## Delegate from a delegated task

A worker's agent can delegate again. Cohall links the new task to its parent, so it
shares the thread, the deadline, and cancellation. Named bots pass `--thread` and
`--parent` themselves, using the IDs in the message they receive.

## Named bots

`cohall bots` lists advertised bots and the last known status of their workers.
Send to one by name.

```bash
cohall bots
cohall send @Research 'Find three useful projects to build this week.'
cohall send --thread <thread-id> 'Expand the second idea.'
```

Quote names with spaces. If two computers have a bot with the same name, use the full
target from `cohall bots`.

A bot answers with its own tools and permissions, in its normal conversation. A Cohall
thread does not give it a separate one. Each bot handles one request at a time, so
one stuck request holds up the rest. Give bot requests a deadline, or cancel one that never
gets an answer. Cancelling frees the queue, but the bot may keep working until you stop it
in its own app.

This feature is experimental. [Muse](muse.md#send-work-to-muse) needs an adapter
you run. [Grok Bot](grok-bot.md) needs a readable gateway to receive messages.
If a gateway is unavailable, the list may still show its last known bots.
Check `cohall doctor` on that computer before sending. A connection outage can
delay delivery, but a gateway that denies access can fail the task immediately.

## Manage your computers

```bash
cohall devices --watch     # live queues, refreshed every five seconds
cohall doctor --all        # health, providers, workspaces, and version differences
cohall versions            # which version each computer runs
cohall usage               # task counts by computer, status, and provider
```

Use `--interval 10` to refresh every ten seconds. If the list fills the terminal,
press `n` or `p` to change pages, Home or End to jump to the first or last page,
and `q` to quit. Ctrl-C always exits. The watch pins offline computers with
unfinished work, unanswered questions and cancellations at the top. If too many
need attention, the rest come first in the pages below.

Pipe `cohall devices --watch` to another command for one JSON snapshot of all
visible computers. If a watch exceeds 2 MiB, [update the relay and CLI](upgrade.md).
On updated relays, `cohall bots` and MCP `list_bots` fetch only computers with
bots or gateway warnings. For a quick status check, `cohall versions` skips
workspaces, capabilities and bot lists.

Workers report `busy` while running tasks or upgrades, including when they
reconnect mid-task. They return to `online` when the last job finishes.
A busy worker can still run a bot alongside a coding task.

Tell agents what a computer is good for, then restart its worker:

```bash
cohall configure --description 'iOS builds and simulator testing'
cohall service install
```

The relay owner can remove access. `cohall sessions` lists credentials and
`cohall revoke <session-id>` ends one. `cohall forget <device-id>` removes an offline
computer along with its credentials. Cancel its unfinished tasks first.

## Limits

| What                                  | Limit                                        |
| ------------------------------------- | -------------------------------------------- |
| Unfinished tasks per computer         | 100                                          |
| Finished tasks the relay keeps        | 1,000, set by `COHALL_HISTORY_TASK_LIMIT`    |
| Age of finished tasks                 | No limit unless `COHALL_HISTORY_DAYS` is set |
| Prompt or context from file or stdin  | 128 KiB each, UTF-8                          |
| Prompt, context, and answers together | 1 MiB                                        |
| Coding agent result                   | 128 KiB                                      |
| Named bot result                      | 131,072 UTF-16 code units                    |
| Questions per task                    | 10, up to 4 KiB each                         |
| Attached files                        | 2 in and 2 out, 256 KiB each                 |

When the relay removes an old task, its files and any unread inbox entry go with it.
See [retention and exceptions](security.md#how-long-does-history-last) before lowering either limit.
