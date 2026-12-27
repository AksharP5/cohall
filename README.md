# Cohall

Cohall lets the coding agents on your own computers hand work to each other. Your
laptop's agent can ask your Mac to build the iOS app, or ask a server to run the tests
against its Docker services, and get the answer back in the same conversation.

It works with Codex, Claude Code, OpenCode, and any other agent that can run a command
or connect to an MCP server. You host it yourself.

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

## What you can ask

Once the skill is installed, ask your agent in plain language:

- "Ask `@macbook` to build the iOS app and diagnose the signing error."
- "Have `@server` reproduce this failure against its Docker services."
- "Queue the full test suite on `@server`, keep working here, and report back."

Your agent includes a short brief with the relevant facts from your conversation. It
does not send the transcript.

## Set up with your agent

Paste this into an agent on each computer you want to connect:

```text
Set up Cohall on this device. Follow https://github.com/AksharP5/cohall/blob/main/docs/onboarding.md. First determine whether this machine should host a relay or join an existing one. Complete the matching path and its verification steps, including a harmless delegation. Use my existing authorization for installation and autostart; ask before additional system-wide changes. Keep tokens private and report exactly what is working.
```

## Set up by hand

You need Node.js 24 or newer on every machine, and Codex, Claude Code, or OpenCode
installed and signed in on each computer that will accept work. Install Cohall on all of
them:

```bash
npm install --global @akshar5/cohall
```

Bun and pnpm work too. See [installation](docs/install.md) if npm asks for root.

### 1. Start the relay

On a machine that stays on:

```bash
cohall relay
```

This runs until you close the terminal, which is enough to try Cohall. For a permanent
relay on Linux, [install it as a service](docs/services.md#linux-relay) instead.

The relay listens on `127.0.0.1:8787`. Give your other computers a private way to reach
it. With [Tailscale](https://tailscale.com/docs/features/tailscale-serve), this gives it
an HTTPS address inside your tailnet:

```bash
tailscale serve --bg 8787
```

An HTTPS reverse proxy also works. Never expose the relay over plain HTTP on a public
address.

### 2. Connect each computer

On the relay machine, create a pairing token. It works once and expires after ten
minutes:

```bash
cohall pair --label "MacBook"
```

On the computer you are adding, run this with your relay's address and the folder that
holds your projects. It asks which providers may take work, then for the token:

```bash
cohall init --relay https://your-relay.example --name macbook --workspace "$HOME/dev" --service
```

This pairs the computer, installs the Cohall skill for your agents, and starts a worker
in the background that starts again whenever you log in. On a Linux server, also run
`loginctl enable-linger "$USER"` so it starts at boot. To let the relay machine accept work too, pair it the
same way with `--relay http://127.0.0.1:8787`, which keeps `cohall pair` working there.

### 3. Check it

```bash
cohall doctor
cohall delegate --target @macbook "Reply with exactly cohall-ready."
```

Cohall runs Codex unless you name another provider. Add `--provider claude-code` or
`--provider opencode` for a computer without Codex.

## Everyday commands

| Command                                  | What it does                                     |
| ---------------------------------------- | ------------------------------------------------ |
| `cohall devices`                         | List your computers and what they can do         |
| `cohall delegate --target @server "..."` | Send work and wait for the result                |
| `cohall delegate --no-wait ...`          | Send work and return at once                     |
| `cohall inbox`                           | Show finished work and questions waiting for you |
| `cohall status <task-id>`                | Show a task's state and full result              |
| `cohall answer <task-id> ...`            | Answer a question from a worker                  |
| `cohall cancel <task-id>`                | Stop a task                                      |
| `cohall trace <task-id> --follow`        | Watch a task as it runs                          |
| `cohall devices --watch`                 | Watch all computers and their queues             |
| `cohall doctor`                          | Check the setup and explain what is wrong        |
| `cohall upgrade`                         | Upgrade Cohall and restart its services          |

`cohall --help` lists every command. [Using Cohall](docs/usage.md) covers follow-ups,
files, deadlines, and named bots.

## Before you rely on it

- **Pairing gives real access.** Anyone holding a paired credential can have an agent act
  as you on your workers. Pair only computers and people you trust, and keep the relay on
  a private network or behind HTTPS.
- **Workers run unattended.** Nobody is there to approve a command, so each provider's
  own permission settings decide what it may do. See
  [providers](docs/install.md#providers).
- **Interrupted work can run twice.** If a worker restarts in the middle of a task, the task
  may start again. Make consequential work safe to repeat.
- **The relay can read your tasks.** It stores prompts and results as plain text in its
  data directory.

## Documentation

- [Using Cohall](docs/usage.md): follow-ups, questions, files, deadlines, named bots, and
  managing devices
- [Installation and configuration](docs/install.md): pairing, providers, and settings
- [Agent integrations](docs/integrations.md): the skill, and MCP for Codex, Claude Code,
  and OpenCode
- [Running as a service](docs/services.md): autostart, hosting and moving a relay, and
  troubleshooting
- [Upgrading](docs/upgrade.md): one computer or all of them, and rolling back
- [Muse](docs/muse.md): send work from a hosted Muse sandbox, and receive it
- [Grok Bot](docs/grok-bot.md): send work from Grok Bot computers
- [Contributing](CONTRIBUTING.md)

Cohall is licensed under the [MIT License](LICENSE).
