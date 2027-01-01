# Run Cohall as a service

## Device worker

Install Cohall [globally](install.md#install), pair the machine, then run:

```bash
cohall service install
cohall doctor
```

| System  | Uses                 | Starts                                      |
| ------- | -------------------- | ------------------------------------------- |
| Linux   | systemd user service | At login, or at boot with lingering enabled |
| macOS   | LaunchAgent          | At login                                    |
| Windows | Scheduled task       | At logon                                    |

On a Linux server, enable lingering so the worker starts at boot and keeps running after
you log out:

```bash
loginctl enable-linger "$USER"
```

If that says `Access denied`, run it with `sudo`.

After `su` or `sudo -iu`, a shell has no login session, so `cohall service install` can't
reach the user's services. Log in directly instead, for example over SSH, or run the two
commands that the error prints.

Run `cohall service install` again after you change settings, move the configuration file,
or install Node.js or a coding agent in a different place. It restarts the worker. The service does not
copy other environment variables from your shell, so save settings with
`cohall configure`.

On Linux, the service blocks `sudo` in tasks, even where it needs no password. To allow it,
run `systemctl --user edit cohall-device`, add these lines, and restart the worker with
`systemctl --user restart cohall-device`. Where `sudo` needs no password, any task can then
act as root.

```ini
[Service]
NoNewPrivileges=false
```

Some cloud computers have no systemd user manager. There, have the host's own supervisor
run `cohall device`, and run only one worker per pairing. If it restarts the worker
on a clean exit, it can also [pick up remote upgrades](upgrade.md#custom-worker-supervisors).

### Behind a proxy

On Linux, run `systemctl --user edit cohall-device`, add the
[proxy settings](install.md#behind-a-proxy), and restart the worker with
`systemctl --user restart cohall-device`:

```ini
[Service]
Environment=HTTPS_PROXY=http://proxy.example:3128
Environment=NODE_USE_ENV_PROXY=1
```

On macOS and Windows, `cohall service install` can't pass these settings on. Run
`cohall device` from a shell or supervisor that has them.

### Check it

```bash
# Linux
systemctl --user status cohall-device
journalctl --user -u cohall-device -f

# macOS
launchctl print gui/"$(id -u)"/com.cohall.device
```

On Windows, look for the Cohall task in Task Scheduler. The worker runs without a
window and starts again a few seconds after a crash.

On macOS, Windows and anywhere else without systemd's journal, the worker saves its output
with timestamps to `config.json.log` beside its config. `cohall doctor` shows the path as
`worker_log`. The log has no prompts or results. When the worker starts with a log over
1 MiB, it renames it to `config.json.log.old` and begins a new one.

Services installed by Cohall 0.17.11 or earlier on Linux make every file an agent creates
readable only by you, so containers and web servers that run as another user cannot read them.
Those from 0.17.10 or earlier also give agents their own hidden `/tmp`, and `ssh` can fail in
tasks with `Bad owner or permissions`. Those from 0.17.8 or earlier also restart the worker
when an agent's command runs out of memory. Upgrade, then run `cohall service install` once to
fix all of these.

Services installed by Cohall 0.17.7 or earlier run at low priority on macOS and Windows, and
so do their agents. Commands ran about 5 times slower on an M1 Mac, and a busy Windows
computer could stall them. On Windows, services from 0.17.30 or earlier can leave a PowerShell
window in the taskbar, and closing it stops the worker. Those from 0.17.1 or earlier also stay
stopped after a crash. Upgrade, then run `cohall service install` once on that computer to
replace the service.

### Stop it

```bash
# Linux
systemctl --user disable --now cohall-device

# macOS
launchctl bootout gui/"$(id -u)"/com.cohall.device
rm ~/Library/LaunchAgents/com.cohall.device.plist
```

On Windows, stopping the task leaves the worker running, so end both in PowerShell:

```powershell
Disable-ScheduledTask 'Cohall Device'
Stop-ScheduledTask 'Cohall Device'
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
  Where-Object CommandLine -Match 'cohall\.js"? device' |
  ForEach-Object { Stop-Process -Id $_.ProcessId }
```

A task that was running may run again when a worker reconnects, so let it finish or cancel
it first. `cohall service install` brings the worker back.

## Linux relay

These steps run the relay as its own user, start it at boot, and keep its socket open
while it restarts. The packaged unit expects Cohall at `/usr/local/bin/cohall`, with
Node.js in a system location.

1. On a fresh host, install Cohall and check that the service account can run
   version 0.15.0 or newer. Earlier versions create plaintext databases.

   ```bash
   (umask 022 && sudo npm install --global --prefix /usr/local @akshar5/cohall)
   sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin cohall
   sudo -u cohall /usr/local/bin/cohall --version
   ```

2. Keep the database and key in separate private directories. For a fresh install, run

   ```bash
   sudo install -d -o root -g cohall -m 750 /etc/cohall
   sudo install -o root -g cohall -m 640 /dev/null /etc/cohall/relay.env
   printf '%s\n' COHALL_DATA_DIR=/var/lib/cohall COHALL_RELAY_KEY_DIR=/var/lib/cohall-keys |
     sudo tee /etc/cohall/relay.env
   ```

3. Install and start the units:

   ```bash
   units=/usr/local/lib/node_modules/@akshar5/cohall/deploy/systemd
   sudo cp "$units/cohall-relay.service" "$units/cohall-relay.socket" /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now cohall-relay.socket cohall-relay.service
   curl -fsS http://127.0.0.1:8787/api/health
   ```

4. Run `status` with the service's settings. Check for `"storage": "encrypted"`
   and save a private copy of the key file separately from the backups. If you
   see `plaintext`, follow [the conversion steps](#encrypt-an-existing-linux-relay)
   before pairing.

   ```bash
   sudo -u cohall sh -c 'set -a; . /etc/cohall/relay.env; exec /usr/local/bin/cohall relay status'
   ```

   Create a pairing token for each machine.

   ```bash
   sudo -u cohall sh -c 'set -a; . /etc/cohall/relay.env; exec /usr/local/bin/cohall pair --label "MacBook"'
   ```

Use the same account and environment for other owner commands. Replace
`pair --label "MacBook"` inside the quotes with `sessions`, `revoke <session-id>`
or `upgrade --all --dry-run`. Keep `relay.env` owned by root. The shell executes
its contents. To send work from this host, [pair your regular
account](install.md#a-machine-that-only-sends-work) as a client.

Follow the logs with `journalctl -u cohall-relay -f`.

The service keeps its own data. If you already paired machines with `cohall relay` in a
terminal, stop that relay and bring its data over with a
[backup and restore](#move-a-relay) between steps 2 and 3.

### Encrypt an existing Linux relay

This requires Cohall 0.15.0 or newer. [Upgrade](upgrade.md) first if needed.

If you copied an older service file, update it from the package in step 3.
Preserve your local changes. The new unit makes `/var/lib/cohall-keys` writable
under `ProtectSystem=strict`. Add `COHALL_RELAY_KEY_DIR=/var/lib/cohall-keys`
to the existing `/etc/cohall/relay.env`. Set its owner to `root:cohall` and mode
to `640`. Keep this file under root's control because the commands source it.

```bash
sudo systemctl daemon-reload
sudo install -d -m 700 -o cohall -g cohall /var/lib/cohall-keys /var/lib/cohall-backups
sudo -u cohall sh -c 'set -a; . /etc/cohall/relay.env; exec /usr/local/bin/cohall relay backup /var/lib/cohall-backups/before-encryption'
```

This backup is plaintext. Keep it on encrypted storage and [test recovery](security.md#back-up-and-restore).
Restore it as `cohall` into a new directory. Set `COHALL_DATA_DIR` after loading
`relay.env`, which names the live relay's directory.

```bash
sudo -u cohall sh -c 'set -a; . /etc/cohall/relay.env; COHALL_DATA_DIR=/var/lib/cohall-backups/test; exec /usr/local/bin/cohall relay restore /var/lib/cohall-backups/before-encryption'
```

Once active tasks finish, stop both units so a client can't restart the relay.

```bash
sudo systemctl stop cohall-relay.socket cohall-relay.service
sudo -u cohall sh -c 'set -a; . /etc/cohall/relay.env; exec /usr/local/bin/cohall relay encrypt'
sudo systemctl start cohall-relay.socket cohall-relay.service
sudo -u cohall sh -c 'set -a; . /etc/cohall/relay.env; exec /usr/local/bin/cohall relay status'
```

Save a private copy of the key named by `status`, separate from your backups.
The key generated by a test restore of the plaintext backup won't unlock this
database. [Back up again](security.md#back-up-and-restore) to a fresh directory
and check that `encrypted` is true. The first backup stays plaintext.

### Make it reachable

The socket listens on `127.0.0.1:8787`. Put `tailscale serve --bg 8787` or an HTTPS
reverse proxy that supports WebSockets in front of it.

To listen on a private address instead, such as the machine's Tailscale IP, change
`ListenStream` with `sudo systemctl edit --full cohall-relay.socket`, then restart both
units. `cohall pair` then needs the [address and owner
token](install.md#pair-from-another-machine). Never listen on a public address without HTTPS.

### macOS and Windows

Cohall has no packaged relay service for these. Run `cohall relay` under a supervisor you
already use.

## Move a relay

Your machines stay paired when you move a relay. Stop it first. Restoring an older
backup can bring back revoked credentials and rerun tasks that finished after the
backup. If the backup has no session for a first turn, the worker starts a fresh one.

1. Let running tasks finish, then stop the relay and keep it stopped. With the packaged
   service:

   ```bash
   sudo systemctl disable --now cohall-relay.socket cohall-relay.service
   ```

2. Back it up as the user that runs it:

   ```bash
   cohall relay backup ./cohall-relay-backup
   ```

   For the packaged service, use a private directory outside the relay data.

   ```bash
   sudo install -d -m 700 -o cohall -g cohall /var/lib/cohall-backups
   sudo -u cohall sh -c 'set -a; . /etc/cohall/relay.env; exec /usr/local/bin/cohall relay backup /var/lib/cohall-backups/move'
   ```

3. Transfer the backup directory to the new host over a private channel. If
   `encrypted` is true, transfer the file named by `key_file` separately. The backup
   includes the owner token and task history. It excludes device configurations,
   service files and proxy settings.

4. Restore before starting the new relay. The data directory must not exist yet.
   Use the recovery file from step 3 with mode `600` on Unix. For a plaintext backup,
   omit `--key-file` and save the new key named by `restore`.

   ```bash
   cohall relay restore ./cohall-relay-backup --key-file /private/path/to/recovery.key
   ```

   For a fresh packaged service, do steps 1 and 2 of [Linux relay](#linux-relay).
   Put the backup and recovery file in separate private locations. The example
   uses `/root/move` and `/root/recovery.key`. Restore as root, give the new
   directories to the service user, then continue with step 3.

   ```bash
   sudo sh -c 'set -a; . /etc/cohall/relay.env; exec /usr/local/bin/cohall relay restore /root/move --key-file /root/recovery.key'
   sudo chown -R cohall:cohall /var/lib/cohall /var/lib/cohall-keys
   ```

5. Start the new relay. If its address changed, run this on every machine:

   ```bash
   cohall relay use https://new-relay.example
   ```

   It checks your credentials against the new relay before saving the address and
   restarting the worker. If the relay reports a device ID that conflicts with the
   saved pairing or an environment override, neither step runs. When an older
   relay omits the ID, Cohall can only check the credential.

   Plain HTTP needs `--allow-http`, for networks such as Tailscale that
   already encrypt traffic. If you set the address with `COHALL_RELAY_URL`, change it there
   instead.

6. Check `cohall devices`.

You can also back up a running relay before an upgrade. New backups omit unused
SQLite pages that can hold deleted task data. [Older backups](security.md#back-up-and-restore)
keep their original format.

## Startup behavior

- Tasks for an offline worker wait on the relay and start when it reconnects.
- Tasks survive a relay restart. While the relay is down, nobody can send new work.
- A worker reconnects by itself after sleep or a network change. A running task continues
  through the disconnect, and its result is sent afterwards.
- If the worker retries its last coding turn after a restart or relay restore,
  it tells the agent to check what the earlier attempt already did. If the worker
  stops three times in a row during that turn, it reports the task as failed.
  A finished attempt resets the count.
- Only one relay can use a data directory at a time.

## Troubleshooting

Start with `cohall doctor`. It checks configuration, relay access, credentials, providers
and workspaces. Before checking credentials, it requires a successful
`/api/health` response with `"ok": true`, valid UTF-8 JSON and at most 2 MiB.
It won't follow redirects. On current relays, the client check requests one worker
record at most. If the relay can't report this worker's status directly, doctor
also checks the device list. Use `cohall doctor --all` to check every visible machine.
If a credential is invalid, check for extra whitespace or line breaks locally.
Keep tokens out of relay URLs. Never share your configuration file. The local
report gives HTTP status codes for failed credential checks and omits the
server's error text. Redact relay addresses, paths and device names before sharing.

| Problem                                         | Try                                                                                          |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------- |
| The relay is unreachable                        | Fix the reason `cohall doctor` gives. A login page or a redirect means a proxy is in the way |
| Could not verify the device credential          | Retry when the relay responds. Pair again only if the relay rejects the credential           |
| Worker credential and device ID do not match    | Use the ID and credential from the same pairing. Check service environment overrides         |
| A worker is offline                             | Check the service with the commands [above](#check-it)                                       |
| The relay's disk is full                        | Free up space on the relay computer. Results of running tasks arrive once it can write       |
| "does not advertise the codex provider"         | Choose a provider listed in the error or check `cohall devices`                              |
| `ssh` in a task says `Bad owner or permissions` | On Linux, upgrade and run `cohall service install`                                           |
| A provider reports an authentication error      | Sign in to it on that machine                                                                |
| Provider returned invalid JSON or UTF-8         | Check the worker's CLI. Its wrapper should send logs to stderr and UTF-8 JSON to stdout      |
| A task seems stuck                              | `cohall trace <task-id> --follow`                                                            |
| Two devices share a name after pairing again    | `cohall forget <device-id>` for the offline one                                              |

A trace omits the prompt and result fields. Redact error messages, progress notes,
questions, answers, device details and paths before sharing it.

`cohall trace <task-id> --follow` writes one JSON snapshot per line. If a pipe
stops reading, Cohall pauses polling. When the pipe catches up, Cohall asks for
the latest snapshot. Intermediate progress notes can be skipped.
