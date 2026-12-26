# Install Cohall

Cohall requires Node.js 24 or newer. It is a standard public npm package with no
bundled agent harness.

For agent-led setup, follow [onboarding](onboarding.md) or run
`npx -y @akshar5/cohall onboard`. It separates hosting a relay from joining one
and ends with a real delegation check.

## Package runners

Use one command. The documentation uses `npx` in later examples.

**npm**

```bash
npx -y @akshar5/cohall --version
```

**Bun**

```bash
bunx @akshar5/cohall --version
```

**pnpm**

```bash
pnpm dlx @akshar5/cohall --version
```

**Yarn**

```bash
yarn dlx @akshar5/cohall --version
```

## Global installation for services

An unattended relay or device worker needs a stable executable path. Install it
globally with the package manager that will own the service.

**npm**

```bash
npm install --global @akshar5/cohall
```

**Bun**

```bash
bun add --global @akshar5/cohall
```

**pnpm**

```bash
pnpm add --global @akshar5/cohall
```

Then verify:

```bash
cohall --version
```

## Pair a machine

The relay owner creates a token valid for ten minutes and one exchange:

```bash
printf 'Owner token: '; read -rs owner_token; printf '\n'
COHALL_RELAY_URL=https://cohall.example.com \
COHALL_TOKEN="$owner_token" \
npx -y @akshar5/cohall pair --label "Workstation"
unset owner_token
```

Transfer it privately. On the machine being added, `cohall init` collects any
missing values interactively, exchanges the pairing token, writes the
configuration, and installs the Cohall skill. Provide the token through stdin
so it does not appear in process arguments or shell history:

```bash
printf 'Pairing token: '; read -rs pairing_token; printf '\n'
printf '%s' "$pairing_token" | npx -y @akshar5/cohall init \
  --relay https://cohall.example.com \
  --name workstation \
  --providers codex \
  --workspace "$HOME/dev"
unset pairing_token
```

Pairing also returns `join_instructions`: a copyable agent setup brief for the
selected role and relay. It contains no pairing token; transfer that separately.

When run in a terminal, omitted relay, name, workspace, provider, and token
values are prompted. Without a terminal, nothing is prompted: a new device
setup requires `--workspace`, the device name defaults to the hostname, and
providers to `auto`. A fresh setup validates the relay URL, device name (1–128
characters), and provider selection before reading a pairing token. A device
`join` also requires at least one workspace first.
`init` and `join` reuse a saved address but never assume a local relay for a new
installation. Re-running `cohall init` repairs the
skill installation and reuses credentials when the selected relay has not
changed. Keeping the default workspace retains all configured roots;
`init --client-only` and `join --client-only` retain worker settings and the
saved device credential without revalidating unused workspace directories.
The CLI and MCP use that device credential to report progress and request
clarification when paired with a saved client credential or on a device-only
worker (with an inherited or supplied turn ID for clarification). If you
override `COHALL_CLIENT_TOKEN` or fall back to the relay owner credential
without a saved client credential, Cohall does not silently substitute the
saved device credential. Set `COHALL_DEVICE_TOKEN` as well to use a separate
worker identity.

Explicit `join --workspace` changes still require existing directories.
`--providers` can override the provider selection. An explicit
`--token-file` requests a new pairing exchange even when credentials are saved.
`cohall join` remains the non-guided configuration primitive. In a terminal it
prompts for a hidden pairing token; otherwise it reads one from stdin or
`--token-file`.
`--client-only` and `--service` cannot be combined.

Worker setup accepts up to 64 existing workspace directories. Cohall resolves
them to canonical paths and rejects delegated work outside them. Each device
can have up to 100 [unfinished tasks](integrations.md) across all its providers.
Gateway discovery accepts up to 256 bots.

For a client that submits work but never runs a device worker:

```bash
npx -y @akshar5/cohall pair --client-only --label "Automation client"
printf 'Pairing token: '; read -rs pairing_token; printf '\n'
printf '%s' "$pairing_token" | npx -y @akshar5/cohall init \
  --relay https://cohall.example.com \
  --client-only
unset pairing_token
```

Automation may use a mode-`0600` token file with `join --token-file
/path/to/token`.

## Keep a device available

After a global installation, install and start the current user's device
service with one command:

```bash
cohall service install
cohall doctor
```

Linux uses a systemd user service, macOS uses a LaunchAgent, and Windows uses a
per-user scheduled task. The installer records the exact global Cohall
executable, so it refuses temporary package-runner and source-checkout paths.

## Providers

Target devices advertise installed coding providers. Authentication is checked
when delegated work starts.

| Provider    | Required command | Session continuation     |
| ----------- | ---------------- | ------------------------ |
| Codex       | `codex`          | `codex exec resume`      |
| Claude Code | `claude`         | `claude --resume`        |
| OpenCode    | `opencode`       | `opencode run --session` |

The experimental `grok-bot` provider delivers messages to named Bots through a local
gateway on their computer. Current [Grok Bot computers](grok-bot.md) keep that gateway
private, so Bots there can send work but not receive it. A worker
configured with `--providers grok-bot` advertises all Bots found by that
gateway. Add `codex` only when its CLI is installed and signed in on that
computer. Bot model selection and permissions remain with Grok Bot.

Limit a device to providers configured for that user:

```bash
cohall configure --providers codex,claude-code
cohall configure --providers auto
```

Restart the worker after changing its provider selection. Queued work for a
disabled provider fails with an error instead of starting that provider.
`auto` enables all detected providers.

## Configuration

`cohall config` shows stored configuration without tokens. `cohall configure`
changes the device name, description, workspace roots, providers, Grok gateway path, model, sandbox, or relay
for a fresh pairing. Use `cohall relay use <url>` when moving an existing relay;
it preserves credentials only after verifying them at the restored address.
Use `cohall configure --description 'iOS builds and simulator testing'` to
advertise a device's specialties, or `--description ''` to clear them. Clear a
saved model or Grok gateway path the same way with `--model ''` or
`--grok-gateway ''`. Descriptions
allow up to 512 characters and appear after restarting the worker on an updated
relay. They describe the device; advertised providers and workspace roots still
determine what work it can accept.
`cohall relay use` refuses non-loopback HTTP unless `--allow-http` explicitly
confirms that an independent private network such as Tailscale encrypts the
connection.
Use the final relay address, including its scheme. Cohall reports an error if
the address redirects an API request.
`cohall doctor` checks the effective configuration, relay connection, provider
executables, workspace roots, client and device credentials, and versions.
It checks credentials only after `/api/health` returns a successful JSON response
with `"ok": true`. If you see an invalid health response, check whether a proxy
serves a login page at the relay address. With a client credential,
it also runs a local MCP server self-test and separately reports observed agent
host connections. The self-test lists tools without calling one or requiring
the relay. To verify your harness, ask it to call `list_devices` and inspect
`mcp_host` using the same config path; see [MCP host verification](integrations.md#verify-the-mcp-host).

Paired credentials expire after 90 days of inactivity. Successful client
authentication and valid device heartbeats renew their own credentials for another
90 days. No re-pairing is needed while they remain active; expiry, revocation, and
device forgetting still prevent access. This requires an updated relay, but no
client or worker update. Already expired credentials require a fresh pairing.
The relay owner lists credentials with `cohall sessions` and ends one with
`cohall revoke <session-id>`.

Configuration locations:

- Linux: `${XDG_CONFIG_HOME:-~/.config}/cohall/config.json`
- macOS: `~/Library/Application Support/Cohall/config.json`
- Windows: `%APPDATA%\Cohall\config.json`

Use `COHALL_CONFIG` to override the path. If the configuration file is a symbolic
link, Cohall updates its target and keeps the link. The target must be an
existing, valid Cohall configuration. On Unix, Cohall creates missing
configuration directories with mode `0700` and protects the file with mode `0600`.
A file that is already private can be read from a read-only filesystem.
Pairing needs write access to the target directory. Both `init` and `join`
check that the same profile is selected after reading the token. Cohall creates
a private temporary file before exchanging the token. If the profile changes during
the exchange, Cohall stops without overwriting either profile. Check the selected
profile and the relay's sessions before requesting a new one-use token.

On Linux, `XDG_CONFIG_HOME` and `XDG_DATA_HOME` must be absolute paths. Empty or
relative values use `~/.config` and `~/.local/share` instead. Relay data defaults
to the `cohall` directory under `XDG_DATA_HOME`; `COHALL_DATA_DIR` overrides it.

### Live device status

`cohall devices --watch` shows device availability, descriptions, version
differences, and current task counts. `Input` counts tasks paused for an answer;
`Active` includes assigned and running tasks. `Oldest` is the oldest queued wait.
Completed, failed, and cancelled tasks are excluded, as are forgotten devices.
Descriptions and counts describe all registered devices, not just tasks sent
by the current client.

Refreshes run sequentially every five seconds after the previous request
finishes. Use `--interval <seconds>` with a whole number from 1 to 300 to change
the cadence. Ctrl-C or SIGTERM stops the watch and any pending request. A temporary
relay failure displays an error and retries; authentication failures or an
unsupported relay end the watch. Upgrade the relay before using this command.
When stdout is redirected, `--watch` prints one compact JSON snapshot and exits;
plain `cohall devices` keeps its existing full JSON roster.

### Environment variables

Environment variables override stored values:

| Variable                                  | Purpose                                        |
| ----------------------------------------- | ---------------------------------------------- |
| `COHALL_CONFIG`                           | Configuration file override                    |
| `COHALL_RELAY_URL`                        | Relay URL for CLI, MCP, and device             |
| `COHALL_CLIENT_TOKEN`                     | Client credential override                     |
| `COHALL_DEVICE_TOKEN`                     | Device credential override                     |
| `COHALL_TOKEN`                            | Relay owner credential                         |
| `COHALL_DEVICE_ID`                        | Stable device ID override                      |
| `COHALL_DEVICE_NAME`                      | Advertised device name                         |
| `COHALL_DEVICE_DESCRIPTION`               | Advertised device specialties                  |
| `COHALL_DEVICE_PROVIDERS`                 | Provider allowlist or `auto`                   |
| `COHALL_DEVICE_WORKSPACES`                | Comma-separated workspace roots                |
| `COHALL_DEVICE_WORKSPACES_JSON`           | JSON workspace roots; supports commas in paths |
| `COHALL_MODEL`                            | Target provider model override                 |
| `COHALL_SANDBOX`                          | Codex sandbox override                         |
| `COHALL_THREAD_ID`                        | Inherited thread for nested delegation         |
| `COHALL_TASK_ID`                          | Inherited parent task for nested delegation    |
| `COHALL_TASK_RUN_ID`                      | Inherited turn ID for delegated work           |
| `COHALL_GROK_GATEWAY`                     | Local Grok Bot gateway discovery file          |
| `COHALL_DATA_DIR`                         | Relay database and owner-token directory       |
| `COHALL_RELAY_HOST` / `COHALL_RELAY_PORT` | Relay listener                                 |
| `COHALL_RELAY_ALLOW_REMOTE`               | Explicit non-loopback binding opt-in           |
| `COHALL_HISTORY_TASK_LIMIT`               | History limit, 100–100,000 (default 1,000)     |

The relay keeps the ancestors of unfinished tasks so it can cancel nested work.
For each thread with active tasks or tasks inside the history limit, it also
keeps the latest top-level turn per provider. These extra turns preserve
follow-up destinations and expire when the thread falls outside the limit.

Owner tokens require at least 32 characters and at most 512 UTF-8 bytes. They
must fit an HTTP header and have no leading or trailing whitespace. Generate a
compatible token with `openssl rand -hex 32`.
Upgrade the relay and workers together before using owner tokens longer than
256 characters.

The relay must be reachable to submit work or read status. Accepted tasks wait
durably while a target is offline and survive relay restarts when its data
directory is persistent.

## Upgrade

Package runners resolve a current release. Upgrade a global installation and
its active services with:

```bash
cohall upgrade
```

Cohall uses the package manager and global prefix that installed it, verifies
the new version, and restarts only the active Cohall services that use it. If
every active service points to another global installation, Cohall stops and
reports the correct executable instead.

Upgrades and device service installation require a verified global installation.
Project dependencies and package-runner caches are rejected before making changes.
For npm, the global `cohall` command must still point to this installation.
For Bun, Cohall checks the selected Bun executable's configured global directory,
including custom `install.globalDir` or `BUN_INSTALL_GLOBAL_DIR` settings, and pins
installation to that directory. Use the same Bun configuration when invoking
Cohall; a different global directory is rejected.

The default target, `latest`, is resolved through that package manager using its
registry and network settings, then pinned before installation. Bun installations
require Bun 1.2.15 or newer for this lookup; older Bun versions can still use an
exact `--to` version. pnpm runs this lookup from its verified global directory.
If `latest` is older than the running or installed version,
Cohall leaves the installation and services untouched. Version ordering includes
prereleases and ignores build metadata. A failed or invalid lookup, or unreadable
installed package metadata, stops the upgrade before installation. If the CLI
still starts, use an exact `--to` version to repair damaged metadata. If Node
cannot load the package at all, reinstall a known good version with the original
package manager and global directory. For example, for an npm installation in
`$HOME/.local`, use `npm install --global --prefix "$HOME/.local" @akshar5/cohall@<version>`
after replacing `<version>` with the intended version. Verify `cohall --version`
and restart the affected services.

npm and pnpm downloads finish before the installed version is replaced, so a slow
or interrupted download leaves the installed version working. Cohall retries
a missing release tarball up to four times before asking you to try again.

Use `cohall upgrade --to 1.2.3` for an exact version, including an intentional
rollback. Use `--dry-run` to inspect the plan, or `--no-restart` to leave services
pending a manual restart. Back up a
production relay's data directory before an upgrade because SQLite migrations
run in place.

An exact version already installed on disk skips package installation and still
restarts active services. Dry runs and failed installations preserve restart
recovery state. A new explicit version takes precedence over an older recovery
record, while retaining unfinished restarts for the new version. `--no-restart`
also preserves pending restarts for a later retry. A later
`cohall upgrade --no-restart` still checks the latest release and carries those
pending restarts forward if another version is installed.

Upgrade tools use the first PATH candidate that passes ownership and permission
checks. Unsafe candidates are skipped; an explicit executable path must pass
those checks itself. The Linux worker service runs in a user namespace that hides
who owns files belonging to root. It trusts fixed OS directories, `/usr/local`,
`/opt`, and the directories above your home there; other executables still
require trusted ownership and permissions. On macOS, current-user-owned Homebrew package managers under
`/opt/homebrew` or `/usr/local` may use admin-group-writable paths even when
Cohall uses a separate global prefix. On Linux, paths you own may be writable by
your private group, as Ubuntu's default umask of `002` makes them, when no other
account belongs to that group. Other group- or world-writable paths remain
rejected.

The relay owner can queue the built-in upgrade for one device or the whole
fleet. For one device, copy its ID from `cohall versions`. Names and bot
targets are ambiguous. Upgrade the CLI and relay first for `--device`.

```bash
cohall versions
cohall upgrade --device <device-id> --dry-run
cohall upgrade --device <device-id> --to 1.2.3
cohall upgrades
```

For every registered device, use `--all` instead:

```bash
cohall upgrade --all --dry-run
cohall upgrade --all --to 1.2.3
cohall upgrades
cohall upgrades abandon <operation-id>
```

Both commands require the relay owner credential. The preview checks registration
and version support for the selected workers. The limit for `--all` is 256
registered devices. Each worker checks its own installation when the upgrade runs.
The relay stores requests for offline devices. If a temporary storage error
delays delivery after the relay saves an upgrade, it returns the queued
operation ID and retries automatically. Use `cohall upgrades` to check progress.
Active tasks and the child tasks
they need can finish before the upgrade. New independent work waits until the
upgrade finishes, including when the worker reconnects. `cohall upgrades` shows
the 50 newest queued, running, completed, or failed results. A `latest`
operation applies the same downgrade check on each device when it executes;
upgrade older daemons individually once to gain this protection. Upgrade devices
older than Cohall 0.5.0 locally once before using remote upgrades. A new upgrade
replaces queued requests only on the selected devices. A waiting request for an exact version
is skipped if the device has moved to a newer version in the meantime. If a
device is lost while its operation is running, the owner can abandon that
operation so later upgrades are not blocked. Abandonment records a failed terminal result; it does not stop an upgrade
already executing on a reachable device. Forgetting an offline device also closes
its outstanding maintenance operation and finishes tasks waiting for it to confirm
a cancellation. Cancel its other unfinished tasks first; the error lists them. The operation accepts only `latest` or an
exact semantic version and invokes Cohall's existing package upgrade path; it
cannot transport arbitrary commands. Devices running from a temporary package
runner report a failure until Cohall is installed globally on that device.

Use `cohall doctor --all` for device health, unavailable Grok Bot gateways and version drift, `cohall versions`
for a compact version inventory, and `cohall usage` for retained task counts by
device, status, and provider. Usage is Cohall task activity, not provider token
or billing data.
