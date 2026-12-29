# Set up Cohall with your agent

These instructions are for the agent doing the setup. Read the path that matches
the owner's request, complete the verification steps, and report what works.
`cohall onboard` prints this same guide without changing the machine.

## Choose the role

- A relay address and pairing token mean **join an existing relay**.
- A request to host a relay means **host a relay** on an always-on machine.
- If neither is clear, ask whether this machine should host or join, and obtain
  the relay address before pairing. A laptop that sleeps is a poor relay host.
- For an existing installation, inspect `cohall config` and run `cohall doctor`
  before repairing it. Reuse working credentials and workspace settings.

Detect the OS, Node.js version, package manager, installed provider CLIs, and
existing workspace roots. Cohall requires Node.js 24 or newer. Follow
[installation](https://github.com/AksharP5/cohall/blob/main/docs/install.md) for package commands and
[services](https://github.com/AksharP5/cohall/blob/main/docs/services.md) for the current OS. Use the owner's authorization for
installation and autostart; obtain it when missing. Provider login requires the
owner's account and should stay on the machine that runs that provider.

Pair only trusted machines. By default a client can use any worker and read
other clients' tasks by ID. Keep tokens out of chat, command arguments,
shell history and logs. Use a hidden terminal prompt, stdin or a private token file.

## Host a relay

1. Choose a machine that stays awake, and install Cohall globally on it.
   Check `cohall --version` before starting the relay. If it's older than
   0.15.0, [update the installation](https://github.com/AksharP5/cohall/blob/main/docs/install.md#install)
   first. Earlier versions create plaintext databases.
2. Use the relay's default data folder or a dedicated folder owned by the relay
   user. Never change a shared folder's permissions to make setup pass.
   Set up the relay so it starts by itself. On Linux, follow
   [Linux relay](https://github.com/AksharP5/cohall/blob/main/docs/services.md#linux-relay).
   On macOS or Windows, run `cohall relay` under a supervisor the owner approves.
   `cohall service install` installs a **device worker**, not a relay. The relay listens
   on `127.0.0.1:8787` and creates an owner token. Run `cohall relay status` with
   the service's settings. New relays should report `encrypted`. Have the owner
   save the key file separately from [backups](https://github.com/AksharP5/cohall/blob/main/docs/security.md#back-up-and-restore).
   Never display the key. For an existing plaintext relay, follow the
   [conversion steps](https://github.com/AksharP5/cohall/blob/main/docs/security.md#encrypt-an-existing-relay)
   before changing its database.
3. Make the relay reachable through the owner's private Tailscale network, for example
   with `tailscale serve --bg 8787`, or an HTTPS reverse proxy. Plain HTTP is suitable
   only inside a private network that already encrypts traffic, never on a public
   address. Confirm the address from a joining machine with `GET /api/health`.
4. On the relay host, create a ten-minute, single-use pairing token for each
   joining machine:

   ```bash
   cohall pair --label "Workstation"
   ```

   Use `--worker-only` for a machine that only receives work. For a client,
   `--restricted` limits access to its own tasks and `--allow-device <id>` also
   limits where it can send them. [Check the pairing options](https://github.com/AksharP5/cohall/blob/main/docs/security.md#choose-access-when-pairing)
   before granting full access. Revoke any superseded credentials.

   For the packaged Linux relay, use the `sudo` form in the service instructions. The
   printed `join_instructions` contain the address that `pair` used, so replace a loopback
   address with the one joining machines can reach. Send the pairing token privately and
   the instructions separately.

5. To send or receive work from this host, follow the joining steps as the
   regular user who will run the agent. Use `http://127.0.0.1:8787` for the
   default listener. Only an account with access to the relay's data directory
   can read the owner token there. Keep using the service account for owner
   commands on the packaged Linux relay.

## Join an existing relay

1. Confirm the relay address and the role. A worker runs providers against its
   own allowed workspaces; a client-only installation submits work elsewhere.
   Request a fresh token if the supplied one has expired or was already used.
2. Choose existing workspace roots and installed providers for a worker.
   Confirm provider login on this machine, and check that the provider's own permission
   settings suit unattended work. Limit the selection with `--providers codex`,
   `claude-code`, or `opencode`. Use `auto` for all detected providers. For Grok Bot,
   [check gateway access](https://github.com/AksharP5/cohall/blob/main/docs/grok-bot.md)
   before setting up a receiving worker.
   Hosted Muse sandboxes have [their own guide](https://github.com/AksharP5/cohall/blob/main/docs/muse.md).
3. Run `cohall init` with the confirmed address.

   ```bash
   cohall init --relay https://your-relay.example \
     --workspace "$HOME/dev" --providers codex
   ```

   A terminal prompts for missing settings and hides the pairing token.
   Without a terminal, a new worker needs `--workspace`. The name defaults
   to the hostname and providers to `auto`. For a client, use `--client-only`
   with a client-only pairing and omit the workspace. Pass the token on stdin
   or with [`--token-file`](https://github.com/AksharP5/cohall/blob/main/docs/install.md#without-a-terminal).

   On a paired machine, `init` reuses the saved settings and credentials for
   that role. Check `reused_configuration` before requesting a new invitation.
   If the relay says the role is wrong, confirm the intended role with the owner
   before retrying. Never start a worker to work around a pairing error.

   `init` writes configuration and installs missing skills for Codex, Claude Code
   and OpenCode. Check `skipped_skills` for [local edits or links](https://github.com/AksharP5/cohall/blob/main/docs/integrations.md#skill).
   Keep customizations and merge changes from `cohall skill` at their source.

4. For a worker, install Cohall globally and run `cohall service install`, or add
   `--service` to `init`. A client-only installation needs no service.
5. Use the CLI and installed skill in a harness that can run commands. If the
   owner prefers MCP, run `cohall integrations` and follow the entry for the
   actual harness in [agent integrations](https://github.com/AksharP5/cohall/blob/main/docs/integrations.md).
   Configure one Cohall server and reconnect the harness. Installing a skill
   does not configure MCP.

## Verify before calling setup complete

1. Run `cohall doctor`. Confirm relay access and client authentication. If a check
   fails, verify the address and retry any outage before replacing credentials. For a
   worker-only pairing, expect `not configured` for `client_authentication` and `mcp`.
   Run `cohall doctor --all` from a client. Check that the worker is online or
   busy with the intended providers and workspaces.
2. For MCP, call `list_devices` from the actual client host. On a worker-only
   host, verify that it lists `task_progress` and `task_request_input` instead.
   The `mcp` field in `doctor` checks only the server. `mcp_host` records recent
   connections. If that record is unavailable, the tools can still work.
3. From the requesting client, run a harmless delegation to the intended
   worker, using its target from `cohall devices` and an advertised provider.
   On a client-only machine, choose a worker it can access.

   ```bash
   cohall delegate --target "@workstation" --provider codex --timeout 60 \
     "Reply with exactly cohall-ready. Do not inspect or change files."
   ```

   Require a completed result containing `cohall-ready`. Provider detection
   alone does not prove authentication or execution works. For a named bot,
   use its target from `cohall bots` and omit `--provider codex`.

4. Report this machine's role, selected providers, autostart state, integration
   and checks that passed. Identify any remaining login, permission or
   connectivity step. Omit tokens, private addresses, paths and task content.
