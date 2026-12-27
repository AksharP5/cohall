# Security and privacy

Use one relay for computers and people you trust with each other's work. Use separate
relays for projects that must stay private from each other.

## Who can read a task?

- **The relay** reads tasks and stores them in SQLite. Use HTTPS or an encrypted private
  network such as Tailscale. This protects the connection. Cohall has no end-to-end
  encryption.
- **Full clients** can send work to any worker, read tasks and files by ID, and
  cancel tasks. This is the default, including for existing clients. Restrict
  access when [pairing a client](#choose-access-when-pairing). Each client has
  its own inbox. Only the requester or relay owner can answer a worker's question.
- **The target worker** passes the task to its local provider. Providers and named bots
  can keep their own history. A workspace limits where a command starts. The provider's
  sandbox and OS account determine which files it can access.

Keep secrets on the machine that needs them. Ask the worker to use its existing login.
Check attachments, questions, progress notes and error output for secrets before sharing.

## Choose access when pairing

Run `cohall pair` on the relay host. With no flags it issues a full client and
a worker credential. Choose the smallest set of permissions the machine needs.

| Pairing flag          | What it allows                                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `--worker-only`       | Receive assignments, read their files and report progress, questions and results. No client access.              |
| `--client-only`       | Submit work without running a worker. Full access unless restricted.                                             |
| `--restricted`        | Submit to any worker. Read and manage only tasks submitted with this client credential.                          |
| `--allow-device <id>` | Restrict the client to its own tasks and to the listed workers. Repeat for each device ID from `cohall devices`. |

For example, `cohall pair --client-only --allow-device <id> --label CI` lets a
CI job use one machine. The relay filters device lists and automatic routing.
Clients can still see the listed workers' capabilities, workspace names and queue
counts.

**Workers can use their own access.** A restricted client can ask a worker
with full credentials to read other tasks or delegate elsewhere. For stronger
isolation, allow only `--worker-only` machines. Run them under separate OS
accounts without access to the relay files, other clients' credentials or
their provider sessions.

Use `cohall sessions` to check access. To reduce access, **revoke the old client
session** with `cohall revoke <session-id>` and pair again. A new credential has a
new inbox and can't read the old client's history if restricted. A client-only
join keeps the existing worker, but its restricted client can't delegate on
behalf of incoming tasks. If a worker needs to delegate, pair both roles together
with `cohall pair --restricted`. Replacing a worker changes its device ID, so
replace any pairings that name the old ID. Upgrade the relay before issuing
restricted credentials.

## What stays on disk?

The relay saves queued work for sleeping computers and results for clients that
reconnect later. Offline delivery would work with encrypted data, but Cohall
currently writes plaintext to `cohall.db`.

Besides prompts and results, the database holds context, questions, replies, errors,
session IDs and attachments. Thread messages can repeat prompts and results. A thread
title can contain the start of its first prompt. `cohall inbox ack` only clears the
inbox entry.

### How long does history last?

By default the relay keeps 1,000 finished tasks across all clients with no time
limit. Set these variables on the relay and restart it to change retention.

- `COHALL_HISTORY_DAYS=7` expires tasks seven days after they finish. Use `1`
  for 24 hours or `30` for 30 days. Leave it unset to disable expiry.
- `COHALL_HISTORY_TASK_LIMIT=100` keeps fewer tasks. Use `unlimited` to remove
  the count limit. With both limits off, history can grow until the disk fills.

The first limit reached applies. **Startup can remove unread results and files**,
including after a restore. The relay checks for expired tasks every minute and
works through large backlogs in batches. It keeps unfinished tasks and their
ancestors. Age expiry also waits for a parent to finish before removing a child's
answer. The count limit can keep extra tasks for thread routing. After a turn
expires, you may need to name the target again.

Pruning removes task messages and replaces titles derived from the prompts it
removes. A title left behind by an older relay can stay until the thread is empty.
Used request IDs stay in place to prevent duplicate work. Pruning doesn't erase
backups, provider history or all traces on disk.

## What does encryption protect?

### What you can do today

- **Lost or stolen disk.** Keep the [data directory](install.md#environment-variables),
  including SQLite's journal files, on an encrypted volume. Once the volume is
  unlocked, processes with file access can read the data. Use a separate relay
  account when other users or agents share the host.
- **Copied backup.** [Encrypt the whole backup](#encrypt-a-backup) before moving it.
  A file copied off an unlocked volume loses that protection. Keep the passphrase
  separate from the archive.

If the relay or a full client must never see the content, keep the work
local or use a separate relay you trust.

### What would require changes to Cohall

- **Database encryption** would protect a copy of `cohall.db` and its journal data
  if the [key stayed separate](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html#separation-of-keys-and-data).
  The relay would need the key at startup and could still read history. You'd
  need the key to restore the database and separate protection for the owner token.
- **End-to-end encryption** would let the relay queue work without reading it. Only
  authorized devices would hold the keys. The relay could still see routing details
  such as the target and timing. To read old tasks on a replacement device,
  you'd need a trusted device or a recovery key.

## Encrypt a backup

`cohall relay backup` includes the owner token even if you supplied it through
`COHALL_TOKEN`. Encrypt the whole directory. In a private directory on encrypted
storage, run `cohall relay backup ./cohall-relay-backup` as the relay user. For the
[packaged service](services.md#move-a-relay), use the backup command in step 2
and work in `/root` as root. The following example uses Bash, tar and
[GnuPG](https://www.gnupg.org/documentation/manuals/gnupg/Operational-GPG-Commands.html).

```bash
(
  set -o pipefail
  tar -cf - cohall-relay-backup | gpg --symmetric --no-symkey-cache --output snapshot.tar.gpg
)
```

Enter a unique passphrase at the prompt and save it separately. Copy only
`snapshot.tar.gpg` after the command succeeds. The original `cohall-relay-backup`
is still readable.

To recover a trusted backup, put `snapshot.tar.gpg` in an empty private directory
on encrypted storage. From that directory, run the following commands.

```bash
(
  umask 077
  gpg --no-symkey-cache --output snapshot.tar --decrypt snapshot.tar.gpg &&
    tar -xf snapshot.tar
)
```

`snapshot.tar` and the extracted files contain plaintext. For a move, continue at
step 4 of [Move a relay](services.md#move-a-relay). To test the backup instead, run
`COHALL_DATA_DIR="$PWD/restored" cohall relay restore ./cohall-relay-backup`.
Leave the test copy stopped. Starting it can replay work or restore revoked credentials.

## Lost a device?

On the relay host, run `cohall sessions` and `cohall revoke <session-id>` for each
affected client and worker credential. A client-only pairing has no worker to forget.
If the owner token was exposed, replace it on the relay and restart it. Review sessions
as well. Changing the owner token leaves paired credentials valid.

Report security issues [privately on GitHub](https://github.com/AksharP5/cohall/security/advisories/new).
