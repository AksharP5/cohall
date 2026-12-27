# Security and privacy

Use one relay for computers and people you trust with each other's work. Use separate
relays for projects that must stay private from each other.

## Who can read a task?

- **The relay** reads tasks and stores them in SQLite. Use HTTPS or an encrypted private
  network such as Tailscale. This protects the connection. Cohall has no end-to-end
  encryption.
- **Any paired client** can send work, read a task or thread by ID, download its files
  and cancel tasks. This includes a `--client-only` pairing. Each client has its own
  inbox. Only the requester or relay owner can answer a worker's question.
- **The target worker** passes the task to its local provider. Providers and named bots
  can keep their own history. A workspace limits where a command starts. The provider's
  sandbox and OS account determine which files it can access.

Keep secrets on the machine that needs them. Ask the worker to use its existing login.
Check attachments, questions, progress notes and error output for secrets before sharing.

## What stays on disk?

The relay saves queued work so it can reach a sleeping computer and keeps results for
clients that reconnect later. `cohall.db` holds prompts, context, replies, questions,
errors, thread messages, session IDs and attachments without encryption. A thread title
can contain the start of its first prompt. `cohall inbox ack` only clears the inbox entry.

The relay keeps 1,000 finished tasks across all clients by default. History has no
time limit. Unfinished tasks are separate. The relay can keep extra finished tasks
to preserve parent relationships and thread routing. To keep less, set
`COHALL_HISTORY_TASK_LIMIT=100` in the relay's environment. **Restarting with a lower
limit can immediately remove history**, including unread results and files. Pruning
doesn't erase old backups or guarantee that deleted bytes are gone from disk.

Keep the [data directory](install.md#environment-variables), including SQLite's journal
files, on encrypted storage. Run the relay under a separate account when other users
or agents share the host. Disk encryption protects a locked disk. A running relay and
processes with access to its files can still read the data.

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
