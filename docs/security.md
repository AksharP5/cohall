# Security and privacy

Use one relay for computers and people you trust with each other's work. Use separate
relays for projects that must stay private from each other.

## Report a vulnerability

On [Cohall's security advisories page](https://github.com/AksharP5/cohall/security/advisories),
choose **Report a vulnerability** if available. If the button is missing,
open an issue asking only for a private security contact. Keep the details,
logs and reproduction steps out of public issues and pull requests.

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
Cohall omits malformed provider output from JSON parse errors. A provider's own
error messages and stderr can still reach the sender. Check errors, attachments,
questions and progress notes for secrets before sharing them.

## Choose access when pairing

Run `cohall pair` as the relay owner. For the packaged [Linux service](services.md#linux-relay),
use the service account for `pair`, `sessions` and `revoke`. By default a pairing
allows both full client and worker access. Choose the smallest set of permissions
the machine needs.

| Pairing flag          | What it allows                                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `--worker-only`       | Receive assignments, read their files and report progress, questions and results. No client access.              |
| `--client-only`       | Submit work without running a worker. Full access unless restricted.                                             |
| `--restricted`        | Submit to any worker. Read and manage only tasks submitted with this client credential.                          |
| `--allow-device <id>` | Restrict the client to its own tasks and to the listed workers. Repeat for each device ID from `cohall devices`. |

For example, `cohall pair --client-only --allow-device <id> --label CI` lets a
CI job use one machine. When listing devices or routing automatically, the
relay loads only the allowed workers. The client can see their capabilities,
workspace names and queue counts.

Using `init --client-only` or `join --client-only` with a combined token issues
only a client session. Anyone holding that token can still choose worker setup
before it's used. To grant client access only, issue `cohall pair --client-only`.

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
reconnect later. **Cohall 0.15.0 and later encrypt new databases automatically.**
Existing plaintext databases stay plaintext across an upgrade. Run `cohall relay status`
as the relay user to [check or convert yours](#encrypt-an-existing-relay).

On Linux, if `COHALL_DATA_DIR` is unset and the default directory has no
database, `status` also checks your running `cohall-relay.service` **user**
unit. When it finds the service, set `COHALL_DATA_DIR` to the reported
`data_directory` for other commands. For a [system service](services.md#linux-relay),
run the command with the service's account and settings.

Besides prompts and results, the database holds context, questions, replies, errors,
session IDs and attachments. Thread messages can repeat prompts and results. A thread
title can contain the start of its first prompt. `cohall inbox ack` only clears
inbox entries.

On a **named bot's computer**, `cohall reply` saves the answer as plaintext in
`bot-replies` beside the worker's config. Keep that directory private. The worker
removes the file after the relay acknowledges delivery. If delivery never finishes,
it removes the file after a week. A saved digest lets the bot retry the same answer
for six hours.
When the worker confirms cancellation, it discards any waiting answer without
recording it as delivered.

### How long does history last?

By default the relay keeps 1,000 finished tasks across all clients with no time
limit. A client that sends many tasks, even a restricted one, can push out other
clients' oldest results before they're read. Set these variables on the relay and restart it to change retention.

- `COHALL_HISTORY_DAYS=7` expires tasks seven days after they finish. Use `1`
  for 24 hours or `30` for 30 days. Leave it unset to disable expiry.
- `COHALL_HISTORY_TASK_LIMIT=100` keeps fewer tasks. Use `unlimited` to remove
  the count limit. With both limits off, history can grow until the disk fills.

The first limit reached applies. **Startup can remove unread results and files**,
including after a restore. With age limits enabled, the relay checks at startup
and one minute after each cleanup finishes. It handles requests and checks
deadlines between batches. Both limits keep unfinished tasks, their
ancestors and replies from their direct children. Once the parent finishes,
the next cleanup can remove those replies. The count limit can also keep extra
tasks for thread routing. After a turn
expires, you may need to name the target again.

Pruning removes task messages and replaces titles derived from the prompts it
removes. Cohall treats a custom title identical to the stored prompt prefix
as a generated title. A title left behind by an older relay can stay until the
thread is empty.
Used request IDs stay in place to prevent duplicate work. Pruning doesn't erase
backups, provider history or all traces on disk.

## What does encryption protect?

- **Copied database.** Cohall uses [SQLite3 Multiple Ciphers](https://utelle.github.io/SQLite3MultipleCiphers/docs/ciphers/cipher_sqlcipher/)
  in SQLCipher 4 mode. Database pages and the write-ahead log are encrypted. Temporary
  tables and sorts stay in memory. The relay reads the key at startup, so workers
  reconnect without a password.
- **Copied backup.** Backups follow the relay's encryption setting. On an encrypted
  relay the database stays encrypted and AES-256-GCM protects the owner token and
  database checksum. Restore verifies them before publishing the new directory.
  A valid older backup can still roll back history.
- **Lost machine.** Use disk encryption too. The default key lives outside the
  data directory on the same machine. Anyone with access to both can read the
  database. The live `owner-token` file and client configuration contain credentials
  in plaintext. Keep them private and use a separate OS account for the relay.
- **Running relay or worker.** They see the work they handle. Use a different relay
  or keep the work local if you can't trust them. Provider history, old backups
  and shell logs have their own retention and access settings.

## Back up and restore

Use the same account and [environment](install.md#environment-variables) as the
relay. A running relay can keep taking work during backup.

```bash
cohall relay backup ./cohall-relay-backup
```

Check `encrypted` in the output. **If it's false, the backup contains readable
history and credentials.** Keep it on private encrypted storage. Existing backup
jobs keep working without a new key until you [encrypt the relay](#encrypt-an-existing-relay).

**If it's true, save the file named by `key_file` separately** in a password manager or
another private location. One key covers this relay and its backups. Cohall
prints the path only. Anyone with the backup and key can recover the owner
token. Never paste the key into a chat, log or command argument.

To test recovery, choose a directory that doesn't exist. On the same machine
Cohall can usually find the key automatically.

```bash
COHALL_DATA_DIR="$PWD/restored" cohall relay restore ./cohall-relay-backup
COHALL_DATA_DIR="$PWD/restored" cohall relay status
```

For an **encrypted backup** on another machine, add
`--key-file /private/path/to/recovery.key` to `restore`. On Unix use `chmod 600`
on the file first. Cohall installs a private copy by default. If you set
[`COHALL_RELAY_KEY_FILE`](#manage-the-key), supply the original key there
instead. Cohall uses that file directly.

For a **plaintext backup**, omit `--key-file`. Restore encrypts the new database
with a fresh key or the one in `COHALL_RELAY_KEY_FILE`. Save the file named by
`key_file`. The backup stays plaintext and its checksums only detect accidental
damage. Use `backup --plaintext` only for [downgrades](upgrade.md#go-back-to-an-older-version).

Leave test restores stopped. Starting one can replay work and restore old
credentials. To switch hosts, follow [Move a relay](services.md#move-a-relay).

## Encrypt an existing relay

These commands require Cohall 0.15.0 or newer. [Upgrade](upgrade.md) first if
needed. Conversion leaves existing backups unchanged.

1. Run `cohall relay status` on the host. If the directory is wrong, set
   `COHALL_DATA_DIR` to the one used by the relay service.
2. If it says `plaintext`, [make and test a backup](#back-up-and-restore)
   on private encrypted storage. Allow space for a second database on the relay.
3. Let work finish, stop the relay and run `cohall relay encrypt`. For systemd
   use the [service instructions](services.md#encrypt-an-existing-linux-relay).
   The command checks the copy before replacing the database. It's safe to rerun.
4. **Save the key file named by `encrypt` separately.** By default, a test restore
   of a plaintext backup generates a different key. Restart the relay, check
   `cohall relay status` for `encrypted` and run `cohall doctor`. Clients keep
   their credentials.
5. Make a new backup in a fresh directory and check that `encrypted` is true.
   Earlier plaintext backups still contain readable history and the owner token.

Conversion can't erase old disk blocks or earlier copies. If `cohall.db` is a
link, [restore a backup into a new directory](services.md#move-a-relay) instead.
An interrupted conversion can leave an encrypted `.cohall-encrypt-*` directory.
Check free space before retrying. A failed restore of a plaintext backup can
leave a sensitive `.<name>.restore-*` directory next to the target if the
process was killed.

### Manage the key

Cohall generates a random 32-byte key under `relay-keys` in the OS
[configuration directory](install.md#configuration). The data directory only
holds its identifier in `cohall.key-id`. Set `COHALL_RELAY_KEY_DIR` to use
another private directory. Keep it outside the data and backup directories.
In a container, mount persistent storage for both the data and the key.

For a service with a secret manager, set `COHALL_RELAY_KEY_FILE` to an absolute
path to a private file containing 64 lowercase hex digits from a secure random
generator. For example, provision a new file with `openssl rand -hex 32`.
The file can be a symlink to a mounted secret. On Unix, use mode `600` or a
read-only mount with mode `440` and a group private to the relay. The file must
belong to the relay user or root. Supply the same key to offline commands, even
if the service's mount goes away when it stops. Cohall reads this file directly.
**Replacing it doesn't rotate the database key.** If it goes missing, recover
the original. Cohall can't reset it.

## Lost a device?

As the relay owner, run `cohall sessions` and `cohall revoke <session-id>` for each
affected client and worker credential. A client-only pairing has no worker to forget.
If the owner token was exposed, replace it on the relay and restart it. Review sessions
as well. Changing the owner token leaves paired credentials valid.
