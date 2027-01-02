# Install and configure Cohall

Cohall needs Node.js 24 or newer. The relay includes native encryption support
for x64 and ARM64 Linux (glibc 2.34+ or musl), macOS and Windows.
On older glibc releases, existing plaintext relays can still run and back up.
Use a supported host to create, encrypt or restore a relay.
To have an agent do the setup, give it the
[onboarding guide](onboarding.md), or run `npx -y @akshar5/cohall onboard` to print it.

## Install

Install globally on any machine that runs a relay or a worker. Services need an
executable that stays in one place.

```bash
npm install --global @akshar5/cohall
# or
bun add --global @akshar5/cohall
# or
pnpm add --global @akshar5/cohall
```

Run `cohall --version` to see what you installed. Package managers such as
[pnpm](https://pnpm.io/settings/dependency-resolution#minimumreleaseage) and
[Yarn](https://v4.yarnpkg.com/configuration/yarnrc#npmMinimalAgeGate) can skip recent
releases until they reach a minimum age. If you need a newer version, wait until
it qualifies and install again.

To speed up repeated commands and MCP launches, Cohall lets Node.js cache compiled
JavaScript in the system temporary directory. Set `NODE_DISABLE_COMPILE_CACHE=1`
to turn it off or `NODE_COMPILE_CACHE` to choose another directory.

**Before hosting a relay**, use Cohall 0.15.0 or newer. Earlier releases create
plaintext databases that [stay plaintext after an upgrade](security.md#encrypt-an-existing-relay).

If npm fails with `EACCES`, install into your home directory instead, and make sure
`$HOME/.local/bin` is on your `PATH`:

```bash
npm install --global --prefix "$HOME/.local" @akshar5/cohall
```

If PowerShell says that running scripts is disabled, as it does by default on Windows 10
and 11, allow installed tools for your user:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

If you can't change that setting, type `npm.cmd` and `cohall.cmd` instead of `npm` and `cohall`.

To try Cohall or send work without a global install, choose a package runner
and check which version it selects.

- `npx -y @akshar5/cohall --version`
- `bunx @akshar5/cohall --version`
- `pnpm dlx @akshar5/cohall --version`
- `yarn dlx --quiet @akshar5/cohall --version`

Replace `--version` with the command you want to run. With Yarn, keep
`--quiet` so install messages stay out of Cohall's JSON.

## Pair a machine

Create a pairing token as the user that runs the relay. For the packaged
[Linux service](services.md#linux-relay), use the `sudo` form in step 4.
The token works once and expires after ten minutes.

```bash
cohall pair --label "Workstation"
```

On the machine you are adding:

```bash
cohall init --relay https://your-relay.example
```

In a terminal, `init` asks for a workspace, device name, providers and pairing
token. It saves the configuration and installs missing copies of the Cohall
skill. To skip the prompts except for the token, supply the other settings.

```bash
cohall init --relay https://your-relay.example \
  --name workstation --workspace "$HOME/dev" --providers codex,claude-code --service
```

`--workspace` names a folder that delegated work may start in. Repeat it for up to 64
folders. Use the [provider's sandbox](#providers) to limit file access.
`--service` also installs the background worker. Without it, run
`cohall service install` later, or `cohall device` to run the worker in the foreground.

Running `init` again on the same relay reuses saved settings and credentials
for that role and installs missing [skills](integrations.md#skill). When
`reused_configuration` is true, `init` didn't read a new token from stdin.

To pair again, use `cohall join` or `cohall init --token-file <path>`.
Pairing a worker again registers a new device. Remove the old entry with
`cohall forget <device-id>` once it is offline.

### Without a terminal

Scripts and agents pass the token on stdin or in a file that only they can read.
For a new worker, supply at least one existing workspace:

```bash
cohall init --relay https://your-relay.example --workspace "$HOME/dev" \
  --token-file /path/to/token
```

Never pass `--token=...`. The shell can save it in history and other processes
may see it even if Cohall rejects the option. Use `cohall join` to pair without
installing the skill or starting a worker. It does not accept `--service`.

### A machine that only sends work

```bash
cohall pair --client-only --label "Automation"                        # on the relay machine
cohall init --relay https://your-relay.example --client-only          # on the new machine
```

It needs no workspace, provider, or service. Use `cohall pair --client-only --restricted`
to limit it to its own tasks. For a machine that only receives work, use
`cohall pair --worker-only` and follow the normal worker setup.
[See all pairing options](security.md#choose-access-when-pairing).

If `init` or `join` reports a role mismatch, check which access you want first.
A worker-only pairing replaces the current worker and removes saved client access.
You can correct the flag and reuse the token before it expires. Older CLIs or relays
can spend it on the first attempt. In that case, check `cohall sessions` on the
relay, revoke the unused session and create a new pairing.

### Pair from another machine

`cohall pair` looks for the owner token in the local relay data directory
only for a loopback address. For a [Linux system service](services.md#linux-relay),
run it as the service account. From another machine, use the relay address and
owner token. This example uses Bash.

```bash
printf 'Owner token: '; read -rs owner_token; printf '\n'
COHALL_RELAY_URL=https://your-relay.example COHALL_TOKEN="$owner_token" \
  cohall pair --label "Workstation"
unset owner_token
```

### Behind a proxy

If this computer can only reach the relay through a proxy, tell Node to use the one named
in `HTTPS_PROXY`:

```bash
export HTTPS_PROXY=http://proxy.example:3128
export NODE_USE_ENV_PROXY=1
```

This needs an `https://` relay address, and Node 24.5 or newer for the worker. Hosts listed
in `NO_PROXY` skip the proxy. The background service doesn't read your shell, so
[give it the same settings](services.md#behind-a-proxy).

### When credentials expire

Client requests and worker heartbeats renew the credential they use for
90 days. The relay checks it each time and normally records a renewal
once a minute. Run `cohall sessions` on the relay host to see the exact
expiry. Pair again if it expires. The relay owner's token has no automatic
expiry.

## Providers

A worker finds the coding agents installed on its machine. Sign in to each one there
first. Cohall cannot check the login until work starts.

| Provider    | Needs this command | Option                   |
| ----------- | ------------------ | ------------------------ |
| Codex       | `codex`            | `--provider codex`       |
| Claude Code | `claude`           | `--provider claude-code` |
| OpenCode    | `opencode`         | `--provider opencode`    |

Choose which ones accept work, then restart the worker:

```bash
cohall configure --providers codex,claude-code   # or auto, for all that are installed
cohall service install
```

Nobody is there to approve a command while a worker runs, so set permissions in advance:

- **Codex** runs with approvals off, inside the sandbox from its own configuration. Set a
  different one with `cohall configure --sandbox read-only`, `workspace-write`, or
  `danger-full-access`. The first two block network access, so Codex also needs the
  [Cohall MCP server](integrations.md#codex) to report progress and ask questions.
- **Claude Code and OpenCode** follow their own permission settings. An action that would
  need approval is refused, and the agent carries on without it. A Claude Code result ends
  with a note naming the tools it refused. To allow them, add them to `permissions.allow` in
  `~/.claude/settings.json` on the worker, such as `["Bash(npm *)", "Edit", "Write"]`.
  Claude Code ignores a project's own allow rules until you open that folder in `claude`
  once and trust it. Unless your settings deny these actions or ask about them, a task can
  always return files, report progress and ask the sender a question.

`cohall configure --model <id>` sets a model for the machine. Clear it with `--model ''`.

The `grok-bot` provider delivers messages to [named bots](usage.md#named-bots).

## Configuration

`cohall config` shows the **saved** settings without tokens. Run `cohall doctor`
in the worker's environment to check its connection and provider selection.
Change the file with `cohall configure`, then restart the worker.

### Default configuration paths

- Linux: `${XDG_CONFIG_HOME:-~/.config}/cohall/config.json`
- macOS: `~/Library/Application Support/Cohall/config.json`
- Windows: `%APPDATA%\Cohall\config.json`

Editing settings keeps the current pairing, including worker-only access.
`cohall configure --relay` clears the pairing when the address changes. To move
the same relay, use [`cohall relay use`](services.md#move-a-relay) to keep your credentials.

### Environment variables

Set these in the environment of the process that needs them. They override
the saved settings.

| Variable                        | Purpose                                            |
| ------------------------------- | -------------------------------------------------- |
| `COHALL_CONFIG`                 | Path to the configuration file                     |
| `COHALL_RELAY_URL`              | Relay address                                      |
| `COHALL_CLIENT_TOKEN`           | Credential for sending work                        |
| `COHALL_DEVICE_TOKEN`           | Credential for the worker                          |
| `COHALL_DEVICE_ID`              | Device ID                                          |
| `COHALL_DEVICE_NAME`            | Device name                                        |
| `COHALL_DEVICE_DESCRIPTION`     | What the device is good for                        |
| `COHALL_DEVICE_PROVIDERS`       | Comma-separated providers, or `auto`               |
| `COHALL_DEVICE_WORKSPACES`      | Comma-separated workspace folders                  |
| `COHALL_DEVICE_WORKSPACES_JSON` | The same as a JSON array, for paths with commas    |
| `COHALL_EXIT_ON_UPGRADE`        | `1` for supervisors that restart on clean exit     |
| `COHALL_MODEL`                  | Model for the provider                             |
| `COHALL_SANDBOX`                | Codex sandbox                                      |
| `COHALL_GROK_GATEWAY`           | Gateway file for [named bots](usage.md#named-bots) |

A worker doesn't pass these to its agents, so they can't read its credentials. If you
give a worker its credential only through `COHALL_DEVICE_TOKEN`, its agents can't ask
questions or report progress. Pair it with `cohall join` to allow both.

These configure the relay:

| Variable                                 | Purpose                                                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `COHALL_RELAY_HOST`, `COHALL_RELAY_PORT` | Listening address, `127.0.0.1` and `8787` by default                                                   |
| `COHALL_RELAY_ALLOW_REMOTE`              | Set to `true` to listen on another address                                                             |
| `COHALL_DATA_DIR`                        | Database and owner token                                                                               |
| `COHALL_RELAY_KEY_DIR`                   | Absolute path to a private directory for managed [relay keys](security.md#manage-the-key)              |
| `COHALL_RELAY_KEY_FILE`                  | Absolute path to an existing private relay key supplied by the operator                                |
| `COHALL_TOKEN`                           | Owner token, at least 32 characters and at most 512 UTF-8 bytes. Let the relay create one by default   |
| `COHALL_HISTORY_TASK_LIMIT`              | 100 to 100,000 finished tasks and upgrades each. Default 1,000. Use `unlimited` for tasks only         |
| `COHALL_HISTORY_DAYS`                    | [Expire finished tasks](security.md#how-long-does-history-last) after 1 to 36,500 days. Off by default |

Choose a dedicated folder for `COHALL_DATA_DIR` or leave the variable unset.
A blank value is an error. On Linux and macOS, Cohall makes new and empty folders
private. It leaves shared folders with files untouched. For an existing relay,
check the path and ownership before making its folder private (`chmod 700`).

Leave `COHALL_TOKEN` unset for a new relay. It generates a random owner credential
and saves it in `owner-token`. Keep that file and the database on
[encrypted storage](security.md#what-stays-on-disk). The default directory depends on the OS.

- Linux: `${XDG_DATA_HOME:-~/.local/share}/cohall`
- macOS: `~/Library/Application Support/Cohall/relay`
- Windows: `%LOCALAPPDATA%\Cohall`

Cohall sets `COHALL_PROVIDER`, `COHALL_THREAD_ID`, `COHALL_TASK_ID` and, when
available, `COHALL_TASK_RUN_ID` for the coding agents it starts. These identify
the provider, parent task and current turn. Leave them unset in normal shells.
