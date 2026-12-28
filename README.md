# Cohall

Cohall lets coding agents delegate tasks between your computers. From your laptop,
ask a Mac to build an iOS app or a server to run tests against its Docker services.
The answer comes back to the same conversation.

It works with Codex, Claude Code, OpenCode, and any other agent that can run a command
or connect to an MCP server. You host it yourself.

```bash
cohall send @macbook 'Build the iOS app and explain any signing errors.'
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
and read other clients' tasks by ID. New relays encrypt task history on disk.
The relay can still read it. [Limit access or encrypt an existing relay](docs/security.md).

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
no provider. Install Cohall on each machine:

```bash
npm install --global @akshar5/cohall
```

Bun and pnpm work too. See [installation](docs/install.md) if npm asks for root.

### 1. Start the relay

On a machine that stays on:

```bash
cohall relay
```

Leave that terminal open. Run the host commands below in another terminal as
the same user. For a permanent [Linux relay](docs/services.md#linux-relay),
use the service guide's `sudo` commands for `relay status` and `pair`.

**Save the recovery key.** Run `cohall relay status`.
For an encrypted relay, keep a private copy of the key file separate from your
[backups](docs/security.md#back-up-and-restore). Without it, you can't restore them.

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

Use `--worker-only` for a machine that just takes work. Use `--restricted` to
limit a client to its own tasks or [choose specific workers](docs/security.md#choose-access-when-pairing).

On the computer you are adding, run this with your relay's address and the folder that
holds your projects. It asks which providers may take work, then for the token:

```bash
cohall init --relay https://your-relay.example --name macbook --workspace "$HOME/dev" --service
```

This pairs the computer, installs missing skills, and starts a worker that runs at
login. On a Linux server, run `loginctl enable-linger "$USER"` for startup at boot.
To accept work on the relay machine too, pair your regular account with
`--relay http://127.0.0.1:8787` if the relay listens on that address.

### 3. Check it

From a paired client or the account that started `cohall relay`, use the name
you gave the worker. A worker-only account can't send this test.

```bash
cohall doctor
cohall send @macbook 'Reply with exactly cohall-ready.'
```

Look for `"status": "completed"` and `"result": "cohall-ready"`. The default provider
is Codex. For another provider, add `--provider claude-code` or `--provider opencode`.
If a check fails, follow [troubleshooting](docs/services.md#troubleshooting)
before pairing again.

## Everyday commands

| Command                               | What it does                                     |
| ------------------------------------- | ------------------------------------------------ |
| `cohall devices`                      | List your computers and what they can do         |
| `cohall send @server "..."`           | Send work and wait for the result                |
| `cohall send @server --no-wait "..."` | Send work and return at once                     |
| `cohall inbox`                        | Show finished work and questions waiting for you |
| `cohall status <task-id>`             | Show a task's state and full result              |
| `cohall answer <task-id> ...`         | Answer a question from a worker                  |
| `cohall cancel <task-id>`             | Stop a task                                      |
| `cohall trace <task-id> --follow`     | Watch a task as it runs                          |
| `cohall devices --watch`              | Watch queues and page through computers          |
| `cohall doctor`                       | Check the setup and explain what is wrong        |
| `cohall upgrade`                      | Upgrade Cohall and restart its services          |

`cohall --help` lists every command.

## Before you rely on it

- **Workers run unattended.** Nobody is there to approve a command, so each provider's
  own permission settings decide what it may do. See
  [providers](docs/install.md#providers).
- **Interrupted work can run twice.** If a worker restarts in the middle of a task, the task
  may start again. Make consequential work safe to repeat.
- **Existing plaintext relays** also back up in plaintext until you
  [convert them](docs/security.md#encrypt-an-existing-relay).

## Documentation

- [Using Cohall](docs/usage.md): follow-ups, questions, files, deadlines, named bots, and
  managing devices
- [Installation and configuration](docs/install.md): pairing, providers, and settings
- [Security and privacy](docs/security.md) covers who can read tasks, how long they
  stay on the relay and [what encryption protects](docs/security.md#what-does-encryption-protect).
- [Agent integrations](docs/integrations.md): the skill, and MCP for Codex, Claude Code,
  and OpenCode
- [Running as a service](docs/services.md): autostart, hosting and moving a relay, and
  troubleshooting
- [Upgrading](docs/upgrade.md): one computer or all of them, and rolling back
- [Muse](docs/muse.md): send work from a hosted Muse sandbox, and receive it
- [Grok Bot](docs/grok-bot.md) covers sending work and checking whether the host can receive it.
- [Contributing](CONTRIBUTING.md)

Cohall is licensed under the [MIT License](LICENSE).
