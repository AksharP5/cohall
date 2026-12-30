# Upgrade Cohall

## One machine

On a Windows **relay host**, let tasks finish and stop the relay before upgrading.
Windows locks the loaded SQLite driver. If you leave it running, npm can warn
that it couldn't remove the old file. Start the relay again after upgrading.
Worker-only machines can upgrade normally.

```bash
cohall upgrade
```

By default, Cohall checks `latest` once and installs that version using the
original package manager. Use `--to <version>` to choose an exact release.
Cohall can restart active services even when the package is already current.
Add `--dry-run` to see the plan or `--no-restart` to restart them yourself.

Sometimes a registry lists a new version before the download is ready.
If npm or pnpm reports a missing archive (HTTP 404), Cohall retries the
download before installing. In a local terminal, Cohall shows the version
and delay before each retry. Remote upgrades, agent tasks and commands
with stdout or stderr redirected skip these notices.

If a restart was interrupted, run `cohall upgrade` again. Cohall can finish a
pending restart for a running service even when the registry is unreachable.

Upgrade the relay's machine first. [Back up the relay](security.md#back-up-and-restore) before a
production upgrade, because the new version can change its database.
The first restart can take longer on large relays while Cohall indexes tasks and messages.
After upgrading, check `cohall relay status` on the host. If it says `plaintext`,
[convert the relay](security.md#encrypt-an-existing-relay) to encrypt the database
and future backups. Protect the pre-upgrade backup separately. It stays plaintext.

For the [packaged Linux relay](services.md#linux-relay), keep the root-owned
installation readable by the service account.

```bash
(umask 022 && sudo /usr/local/bin/cohall upgrade)
sudo -u cohall /usr/local/bin/cohall --version
```

Check `relay status` as the service account. If a worker uses the same
installation, run `systemctl --user restart cohall-device` as the worker's
user once it is idle. The system upgrade can't restart another user's worker.

Run `cohall doctor` to check the local CLI (`version`), the running relay
(`relay_version`) and the local worker (`device_version`). If the relay still
reports its old version, check which installation its service starts.
Older relays may omit their version.

Installing the package directly with npm, Bun, or pnpm also works, but services keep
running the old version until you restart them.

For automatic restarts on Linux, name the relay unit `cohall-relay.service`
(system or user) and the worker unit `cohall-device.service` (user only).
Point `ExecStart` at the global `cohall` command.
Cohall also recognizes `node /absolute/path/to/cohall.js relay` or
`node /absolute/path/to/cohall.js device` without extra arguments or spaces
in the paths. Check `services_pending_restart` in `cohall upgrade --dry-run`
before relying on an automatic restart.

When you upgrade from 0.17.7 or later, `cohall upgrade` also refreshes the
[skill](integrations.md#skill) copies Cohall installed. It leaves any you edited or linked
alone. If you came from an earlier version or used a package manager, run
`cohall skill install all --replace`, but only if you haven't customized them.
Reconnect any running MCP servers.

For scripts that pass `--workspace` without a target, check the roots in
`cohall devices`. Automatic routing now requires a matching root. Name the
worker with `--target` for an unlisted symlink that resolves inside a root.

## All machines

Each worker must be able to update its own global installation. Upgrade
root-owned copies on their hosts. Run these commands as the relay owner.

```bash
cohall versions
cohall upgrade --all --dry-run
cohall upgrade --all
cohall upgrades
cohall versions
```

`--all` supports up to 256 registered workers, including offline ones. For one
worker or a larger group, use `cohall upgrade --device <device-id>` for each
worker. Copy the IDs from `cohall versions`. Remote upgrades require Cohall
0.5.0 or newer on each selected worker.

With the CLI and relay on 0.16.18 or newer, `--dry-run` checks for an upgrade
already assigned or running on any selected worker. The preview leaves the
queue unchanged. A new request replaces a queued upgrade. Offline workers
upgrade when they reconnect. Busy workers finish their work first.

`cohall upgrades` lists every unfinished request and the latest 50 completed or failed
requests, ordered by request time. A worker that was offline for a while can drop
off this list as soon as its upgrade finishes.

For one request, run `cohall upgrades <operation-id>` with the `id` from the
`operations` array printed by `cohall upgrade`. This returns a single JSON object.
With a relay older than 0.16.18, it can only find requests still on the list.

The relay keeps 1,000 finished upgrades by default.
[`COHALL_HISTORY_TASK_LIMIT`](install.md#environment-variables) applies separately to
tasks and upgrades. With `unlimited`, the relay still keeps 1,000 finished upgrades.
`COHALL_HISTORY_DAYS` only expires tasks.

An upgrade can show `completed` before the replacement worker connects.
Check `cohall versions` after it reconnects. `current` means the worker's reported
version matches your local CLI. For an offline worker, that's its last known version.

If a machine is gone for good, `cohall upgrades abandon <operation-id>` marks its request
as failed. It cannot stop an installer already running on that machine.

## Custom worker supervisors

If your supervisor launches exactly one global worker and restarts it on **exit
code 0**, set this in its worker command and restart the worker once:

```bash
COHALL_EXIT_ON_UPGRADE=1 cohall device
```

With `cohall upgrade --device` or `--all`, the worker finishes current tasks
before installing the upgrade. Once it verifies a version change, it leaves
new work for the replacement, even if the relay connection drops. It waits for
the relay to acknowledge the upgrade and earlier results before exiting.
Check `cohall versions` after the supervisor restarts it.

Leave this off for a terminal, a supervisor that only restarts on failure, or a
service installed by Cohall. Local installs and `--no-restart` still require a
manual restart under a custom supervisor.

## Go back to an older version

**Releases before 0.15.0** can't open an encrypted database. Only export
plaintext when going back to one of those releases. Finish pending work,
stop the relay and use the current CLI to run
`cohall relay backup ./downgrade --plaintext` on private encrypted storage.
This exports readable task history and the owner credential. Leave the encrypted
original and its key intact. Restore the export with the older CLI into a new
`COHALL_DATA_DIR` before starting that relay.

Name the exact version and keep the relay stopped until the restore is ready.

```bash
cohall upgrade --to 0.14.9 --no-restart
```

Without `--to`, Cohall never replaces a newer version with an older one.

Finish queued work before downgrading the relay. Versions without restricted
pairing support reject restricted client tokens. Keep the relay current if
those clients need access.

On a Windows worker, run `cohall service install` after going back to 0.17.1 or older.
Those versions can't read the newer task, so without this the next upgrade stops.

## If an upgrade fails

- **npm can't find or download a release.** If you used `--to`, check the version.
  npm can list a new version before the file is ready. If the download returns 404,
  Cohall retries for about four minutes before giving up. Your current installation
  stays in place. If the error persists, try again later.
- **A service did not restart.** Fix or start the service, then run the same upgrade
  command again. It finishes the restarts it still owes.
- **The error names a different Cohall executable.** Run that executable's
  `upgrade`. To switch installations, run `cohall service install` from the
  new copy for a worker. For a system relay, update the unit's command,
  run `sudo systemctl daemon-reload`, then restart the relay.
- **Cohall no longer starts.** Reinstall it with the package manager you used, for example
  `npm install --global @akshar5/cohall`, then restart the services.
