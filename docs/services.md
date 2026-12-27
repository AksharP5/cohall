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

Run `cohall service install` again after you change settings, move the configuration file,
or reinstall Node.js in a different place. It restarts the worker. The service does not
copy other environment variables from your shell, so save settings with
`cohall configure`.

Some cloud computers have no systemd user manager. There, have the host's own supervisor
run `cohall device`, and run only one worker per pairing.

### Check it

```bash
# Linux
systemctl --user status cohall-device
journalctl --user -u cohall-device -f

# macOS
launchctl print gui/"$(id -u)"/com.cohall.device
```

On Windows, look for the Cohall task in Task Scheduler.

## Linux relay

These steps run the relay as its own user, start it at boot, and keep its socket open
while it restarts. The packaged unit expects Cohall at `/usr/local/bin/cohall`, with
Node.js in a system location.

1. Install Cohall and create the user:

   ```bash
   sudo npm install --global --prefix /usr/local @akshar5/cohall
   sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin cohall
   ```

2. Tell it where to keep its data. It creates an owner token there when it first starts:

   ```bash
   sudo mkdir -p /etc/cohall
   echo COHALL_DATA_DIR=/var/lib/cohall | sudo tee /etc/cohall/relay.env
   ```

3. Install and start the units:

   ```bash
   units=/usr/local/lib/node_modules/@akshar5/cohall/deploy/systemd
   sudo cp "$units/cohall-relay.service" "$units/cohall-relay.socket" /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now cohall-relay.socket cohall-relay.service
   curl -fsS http://127.0.0.1:8787/api/health
   ```

4. Pair your machines. Only root and the relay can read the owner token, so load the
   relay's settings for the command:

   ```bash
   sudo sh -c 'set -a; . /etc/cohall/relay.env; exec cohall pair --label "MacBook"'
   ```

Follow the logs with `journalctl -u cohall-relay -f`.

The service keeps its own data. If you already paired machines with `cohall relay` in a
terminal, stop that relay and bring its data over with a
[backup and restore](#move-a-relay) between steps 2 and 3.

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

   For the packaged service, run it as root with the relay's settings:

   ```bash
   sudo sh -c 'set -a; . /etc/cohall/relay.env; exec cohall relay backup /root/cohall-relay-backup'
   ```

3. [Encrypt the backup](security.md#encrypt-a-backup), transfer the encrypted file and
   unpack it on private storage on the new machine. The directory holds the owner
   token and task history in plaintext. It excludes device configurations, service files
   and proxy settings. For the packaged service, unpack it in `/root`.

4. Restore it before you start the new relay. The data directory must not exist yet:

   ```bash
   cohall relay restore ./cohall-relay-backup
   ```

   For the packaged service, do steps 1 and 2 of [Linux relay](#linux-relay) first. If the
   old `relay.env` sets `COHALL_TOKEN`, copy that line too. Then restore, and continue with
   step 3 there:

   ```bash
   sudo sh -c 'set -a; . /etc/cohall/relay.env; exec cohall relay restore /root/cohall-relay-backup'
   sudo chown -R cohall:cohall /var/lib/cohall
   ```

5. Start the new relay. If its address changed, run this on every machine:

   ```bash
   cohall relay use https://new-relay.example
   ```

   It checks your credentials against the new relay before it saves the address, then
   restarts the worker. Plain HTTP needs `--allow-http`, for networks such as Tailscale that
   already encrypt traffic. If you set the address with `COHALL_RELAY_URL`, change it there
   instead.

6. Check `cohall devices`.

You can also back up a running relay before an upgrade. New backups omit unused
SQLite pages that can hold deleted task data. This leaves the live database and
older backups unchanged. Anyone with the backup can still read retained tasks.

## Startup behavior

- Tasks for an offline worker wait on the relay and start when it reconnects.
- Tasks survive a relay restart. While the relay is down, nobody can send new work.
- A worker reconnects by itself after sleep or a network change. A running task continues
  through the disconnect, and its result is sent afterwards.
- A task interrupted by a worker restart can run again.
- Only one relay can use a data directory at a time.

## Troubleshooting

Start with `cohall doctor`. It checks the configuration, relay, credentials, providers,
and workspaces, and never prints tokens. `cohall doctor --all` covers every machine.

| Problem                                      | Try                                                                                       |
| -------------------------------------------- | ----------------------------------------------------------------------------------------- |
| The relay is unreachable                     | `curl <relay-address>/api/health`. A login page or a redirect means a proxy is in the way |
| Could not verify the device credential       | Retry when the relay responds. Pair again only if the relay rejects the credential        |
| A worker is offline                          | Check the service with the commands [above](#check-it)                                    |
| "does not advertise the codex provider"      | Pass `--provider`, or install Codex on that machine                                       |
| A provider reports an authentication error   | Sign in to it on that machine                                                             |
| A task seems stuck                           | `cohall trace <task-id> --follow`                                                         |
| Two devices share a name after pairing again | `cohall forget <device-id>` for the offline one                                           |

A trace omits the prompt and result fields. Redact error messages, progress notes,
questions, answers, device details and paths before sharing it.
