# Cohall

Cohall lets coding agents delegate tasks between your computers. From your laptop,
ask a Mac to build an iOS app or a server to run tests against its Docker services.
Your agent can wait for the answer or pick it up later from the inbox.

It works with Codex, Claude Code, OpenCode, and any other agent that can run a command
or connect to an MCP server. You host it yourself.

```bash
cohall send "@macbook" "Build the iOS app and explain any signing errors."
```

https://github.com/user-attachments/assets/7db8ebb2-da77-484f-bba9-703a44f95f4a

<details>
<summary>Video music credits</summary>

Music: ["Hang Low" by Rewob (feat. DustyZonda)](https://ccmixter.org/files/rewob/69753),
including ["Hang Low a capella - Ashes and Dreams - main vox" by DustyZonda (feat. Liv Mircea)](https://ccmixter.org/files/DustyZonda/60053).
Both licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
Trimmed and mixed for this video.

</details>

## How it works

```text
      Your agent
 (Cohall skill or MCP)
          |
     Cohall relay
      /        \
    Mac       Linux server
  worker         worker
 Xcode, browser  Docker, repos
```

- The **relay** runs on one always-on machine. It stores tasks and results in SQLite, so
  work for a sleeping laptop waits until it wakes up.
- A **worker** runs on each computer that accepts work. It starts that computer's own
  Codex, Claude Code, or OpenCode, with that computer's files, logins, and permissions.
- Your **agent** sends work through the Cohall skill or MCP server.

Workers connect out to the relay, so they need no open ports. Provider logins stay on
the computer they belong to.

**Pair only computers you trust.** By default, clients can run work on any worker
and read other clients' tasks by ID. Since 0.15.0, new relays encrypt task
history on disk. The relay can still read it.
[Limit access or encrypt an existing relay](docs/security.md).

With the skill installed, you can say "Queue the full test suite on `@server` and keep
working here." Your agent sends a short brief. Cohall does not copy your conversation.

## Set up with your agent

Paste this into an agent on each computer you want to connect:

```text
Set up Cohall on this device. Follow https://github.com/AksharP5/cohall/blob/main/docs/onboarding.md. First determine whether this machine should host a relay or join an existing one. Complete the matching path and its verification steps, including a harmless delegation. Use my existing authorization for installation and autostart; ask before additional system-wide changes. Keep tokens private and report exactly what is working.
```

## Set up by hand

Use Node.js 24 or newer. On each worker, sign in to Codex, Claude Code, or OpenCode.
[Computers that only send work](docs/install.md#a-machine-that-only-sends-work) need
no provider. Install the [npm package](https://www.npmjs.com/package/@akshar5/cohall)
on each machine.

```bash
npm install --global @akshar5/cohall
cohall --version
```

Bun and pnpm work too. See [installation](docs/install.md) if npm asks for root or
PowerShell says that running scripts is disabled.

### 1. Start the relay

Choose a machine that stays on. **Check for Cohall 0.15.0 or newer first.**
Your [package manager](docs/install.md#install) may select an older release
that creates a plaintext database.

```bash
cohall relay
```

Leave that terminal open. Run the host commands below in another terminal as
the same user. For a permanent [Linux relay](docs/services.md#linux-relay),
use the service guide's `sudo` commands for `relay status` and `pair`.

**Save the recovery key.** Run `cohall relay status` and look for
`"storage": "encrypted"`. Keep a private copy of the file named by `key_file`
separate from your [backups](docs/security.md#back-up-and-restore).
Without it, you can't restore them.
If you see `plaintext`, [convert the existing relay](docs/security.md#encrypt-an-existing-relay).

The relay listens on `127.0.0.1:8787`. Give your other computers a private way to reach
it. With [Tailscale](https://tailscale.com/docs/features/tailscale-serve), this gives it
an HTTPS address inside your tailnet:

```bash
tailscale serve --bg 8787
```

An HTTPS reverse proxy also works. Never expose the relay over plain HTTP on a public
address.

### 2. Connect each computer

On the relay machine, create a single-use pairing token. It expires in ten minutes.

```bash
cohall pair --label "MacBook"
```

Keep `pairing_token` private. Use `--worker-only` for a machine that just takes
work. Use `--restricted` to limit a client to its own tasks or
[choose specific workers](docs/security.md#choose-access-when-pairing).

On the computer you are adding, use the relay address it can reach and an
existing project folder. Choose providers when prompted, then paste the token.

```bash
cohall init --relay https://your-relay.example --name macbook --workspace "$HOME/dev" --service
```

This pairs the computer, installs missing skills and starts a worker now and at each login.
For a foreground trial, omit `--service` and run `cohall device` after pairing.
It prints `Connected to` and the relay address once it can take work.
On a Linux server with systemd, run `loginctl enable-linger "$USER"` to start
the service at boot and keep it running after you log out. Add `sudo` if it's refused.
To accept work on the relay machine too, pair your regular account with
`--relay http://127.0.0.1:8787` if the relay listens on that address.

### 3. Check it

From a paired client or the account that started `cohall relay`, use the name
you gave the worker. A worker-only account can't send this test.

```bash
cohall doctor
cohall send "@macbook" "Reply with exactly cohall-ready."
```

Look for `"status": "completed"` and `"result": "cohall-ready"`. The default provider
is Codex. For another provider, add `--provider claude-code` or `--provider opencode`.
If a check fails, follow [troubleshooting](docs/services.md#troubleshooting)
before pairing again.

## Everyday commands

| Command                                 | What it does                                     |
| --------------------------------------- | ------------------------------------------------ |
| `cohall devices`                        | List computers, providers and workspaces         |
| `cohall send "@server" "..."`           | Send work and wait for the result                |
| `cohall send "@server" -`               | Read a UTF-8 prompt from stdin                   |
| `cohall send "@server" --no-wait "..."` | Send work and return at once                     |
| `cohall inbox`                          | Show finished work and questions waiting for you |
| `cohall tasks --active`                 | List the work you sent that is still unfinished  |
| `cohall status <task-id>`               | Show a task's state and full result              |
| `cohall wait <task-id>`                 | Resume waiting after Ctrl-C or a timeout         |
| `cohall cancel <task-id>`               | Stop a task                                      |
| `cohall trace <task-id> --follow`       | Watch a task as it runs                          |
| `cohall devices --watch`                | Watch queues and page through computers          |
| `cohall doctor`                         | Check the setup on this computer                 |
| `cohall doctor --all`                   | Find problems across all visible computers       |
| `cohall upgrade`                        | Upgrade Cohall and restart its services          |

If a task says `needs_input`, [answer the question](docs/usage.md#answer-a-question)
and wait on the same task. Run `cohall send --help` for options and an example,
or `cohall --help` for the command list.

## Before you rely on it

- **Workers run unattended.** Nobody is there to approve a command, so each provider's
  own permission settings decide what it may do. See
  [providers](docs/install.md#providers).
- **Interrupted work can run twice.** If a worker restarts in the middle of a task, the task
  may start again. Make consequential work safe to repeat.
- **Existing plaintext relays** produce readable backups.
  [Conversion](docs/security.md#encrypt-an-existing-relay) encrypts the live
  database and makes encryption the default for new backups. Earlier copies stay readable.

## Documentation

- [Install and configure providers](docs/install.md) or [set up the skill and MCP](docs/integrations.md)
- [Send work, follow up and manage devices](docs/usage.md)
- [Control access, history and encryption](docs/security.md)
- [Run a service](docs/services.md), [move a relay](docs/services.md#move-a-relay) or [troubleshoot](docs/services.md#troubleshooting)
- [Upgrade or roll back](docs/upgrade.md)
- Connect [Muse](docs/muse.md) or [Grok Bot](docs/grok-bot.md)
- [Contribute](CONTRIBUTING.md) or [publish a release](docs/releasing.md)

Cohall is licensed under the [MIT License](LICENSE).
