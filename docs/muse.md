# Connect Muse

A hosted Muse sandbox can send work to your devices and receive work from them.
Sending needs only the Cohall CLI. [Receiving](#send-work-to-muse) also needs an
adapter that you run in the sandbox.

Muse can submit tasks to Cohall from a sandbox with shell access, Node.js 24 or
newer, and an approved network route to your relay. Pair it as a client-only
requester. Your existing Cohall device workers run the delegated work.

## Relay access

Use an HTTPS relay address reachable from the sandbox. A private relay requires
an approved private network route or tunnel proxy provided by the sandbox host.
Tailscale access on your computer does not give the sandbox the same access.
Keep the relay address stable. If the relay moves with its existing data, switch
the stored address after the new endpoint is reachable:

```bash
unset COHALL_RELAY_URL
npx -y @akshar5/cohall relay use https://new-relay.example.com
```

This verifies and preserves the stored credential. Changing only
`COHALL_RELAY_URL` does not reuse a credential bound to the old address.
See [relay migration](../README.md#move-a-relay) for moving the relay data.

Cohall's requester uses Node's `fetch`. In a proxy-only environment, enable
Node's use of the proxy settings before starting Cohall:

```bash
export NODE_USE_ENV_PROXY=1
```

Preserve the host's `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`, and
`NODE_EXTRA_CA_CERTS` settings. If the regular egress proxy cannot reach the
private relay, obtain the correct route from the host operator. Do not guess
proxy endpoints or copy proxy credentials into chat, command arguments, or
checked-in files. A relay listed in `NO_PROXY` bypasses the proxy, which fails
when the sandbox has no direct route to it.

`NODE_USE_ENV_PROXY=1` is supported for `fetch` starting with Node.js 24.0.0,
as documented in [Node's 24.0.0 command-line API](https://nodejs.org/download/release/v24.0.0/docs/api/cli.html#node_use_env_proxy1).
The separate `--use-env-proxy` flag and `http`/`https` agent support need 24.5.0;
this guide uses the environment variable with `fetch`.
See [Node's proxy and certificate guidance](https://nodejs.org/en/learn/http/enterprise-network-configuration).
Keep certificate verification enabled; use the host-provided CA bundle when
its proxy or relay requires one.

## Pair the requester

On an owner-authenticated machine, create a single-use client pairing token
valid for ten minutes:

```bash
npx -y @akshar5/cohall pair --client-only --label "Muse"
```

Transfer that token privately to a mode-`0600` file in the sandbox. Keep the
owner and device credentials on their own machines. Choose a private writable
configuration path, outside shared repositories and artifacts:

```bash
export COHALL_CONFIG=/absolute/private/path/cohall/config.json

npx -y @akshar5/cohall join \
  --relay https://cohall.example.com \
  --client-only \
  --name Muse \
  --token-file /absolute/private/path/cohall-pairing-token

npx -y @akshar5/cohall doctor
npx -y @akshar5/cohall devices
```

`join` stores the client credential at `COHALL_CONFIG`; it does not install a
worker service. No workspace or coding provider is required for this requester.
`doctor` should report a reachable relay and `client_authentication.status` of
`ok`. Its MCP check verifies the local Cohall server, not Muse's tool loading.

Use the same `COHALL_CONFIG` and network environment for later commands. If the
sandbox is replaced, retain the configuration through the host's private
persistent storage or issue a new pairing token. Cohall cannot preserve a file
the host discards.

Client credentials expire after 90 days without successful authentication.
Authenticated requests renew that window automatically, preserving the same
credential, completion inbox, and ownership of outstanding clarification answers.
Keeping the configuration file alone does not renew an unused credential.

Expired or revoked credentials cannot renew themselves. For an expired pairing,
have the relay owner create a new client-only pairing token, repeat `join` with
that token file, and run `doctor` again. Each new pairing has a separate completion
inbox; earlier results remain accessible through `status <task-id>` while the relay
retains those tasks. Ask the owner to answer outstanding questions from an expired
pairing. Upgrade the relay to enable automatic renewal for existing credentials
before they expire; older relays use a fixed 90-day lifetime even for active
credentials.

## Delegate and collect results

For work that may exceed the host's command timeout, enqueue it and keep the
returned task ID:

```bash
npx -y @akshar5/cohall delegate \
  --target @workstation \
  --prompt-file /absolute/path/task.txt \
  --context-file /absolute/path/context.txt \
  --no-wait

npx -y @akshar5/cohall status <task-id>
npx -y @akshar5/cohall inbox
npx -y @akshar5/cohall inbox ack <task-id>
```

Replace `@workstation` with a name or ID from `devices`. Send the question,
relevant facts, prior findings, and constraints in the prompt and context files.
Cohall cannot read the Muse conversation automatically.

Fetch the full result with `status` and acknowledge it after handling it. If
`status`, `wait`, or `delegate` returns `needs_input`, read `input_request` and
answer its question using known conversation facts:

```bash
npx -y @akshar5/cohall answer <task-id> \
  --request-id <input-request-id> --message-file /absolute/path/answer.txt
npx -y @akshar5/cohall wait <task-id> --timeout 900
```

The same task resumes on its worker. Questions appear in `inbox` as
`inputRequest`; answer or cancel them instead of acknowledging them. Upgrade
the requester, relay, and worker first; see
[clarification and resume](integrations.md#clarification-and-resume).

`wait <task-id> --timeout <seconds>` polls a specific task; it does not receive
incoming requests. A wait timeout leaves the task running.
If the host ends long commands or does not deliver background output, check
`status` or `inbox` during subsequent turns. Scheduling and background command
notifications depend on the host.

When coding work must stop by a fixed time, add
`--deadline <future-UTC-ISO-timestamp>` to `delegate`. The deadline includes time
waiting for clarification and survives restarts. Upgrade the requester, relay,
and worker first. See [task deadlines](integrations.md#task-deadlines) for
cancellation states and offline behavior.

## Optional MCP

If your Muse host supports local stdio MCP subprocesses, configure it to launch:

```bash
npx -y @akshar5/cohall mcp
```

Pass the same `COHALL_CONFIG`, `NODE_USE_ENV_PROXY=1`, and applicable proxy and CA
settings into that subprocess through the host's secure environment mechanism.
Use only the client credential. Cohall's MCP transport is stdio; the relay URL
is not a remote MCP endpoint.

For queued work, call `delegate` with `wait: false`, then `task_status` or
`completion_inbox`. Answer `needs_input` with `task_answer`, then `wait_task`.
Use `acknowledge_completion` after handling a completed result.
See [agent integrations](integrations.md) for the common CLI and MCP behavior.

## Send work to Muse

Cohall ships no Muse adapter. Run a local HTTP service in the sandbox that accepts
the worker's `listAgents`, `promptAcceptanceStatus`, and `sendPrompt` calls and passes
each prompt to Muse. Bind it to loopback (for example, `127.0.0.1`) and put its `port`
and `token` in a private [gateway discovery file](grok-bot.md#3-receive-messages-if-the-gateway-is-readable).
The worker needs direct loopback access. It bypasses the proxy for these calls
even with `NODE_USE_ENV_PROXY=1`. If an older worker uses an environment proxy,
add the adapter's loopback address to `NO_PROXY` and keep the existing entries.
Keep the [relay proxy settings](#relay-access) in place.

Each prompt asks Muse to run `cohall reply`. Starting a worker with `npx` alone
doesn't put `cohall` on the responding shell's `PATH`. Install it in a persistent
location such as `$HOME/.local`.

```bash
npm install --global --prefix "$HOME/.local" @akshar5/cohall
```

Add `$HOME/.local/bin` to `PATH` in the environment that starts Muse's shells.
Run `command -v cohall` and `cohall --version` in a fresh Muse shell. The shell
also needs write access to the `bot-replies` directory beside the worker's
configuration file.

Pair the sandbox as a device, then point its worker at the discovery file.

```bash
cohall configure \
  --grok-gateway /absolute/private/path/gateway.json --providers grok-bot
"$HOME/.local/bin/cohall" device
```

Check that Muse appears in `cohall bots`. Receiving has been
verified with a private sandbox adapter.

- The worker connects over a WebSocket, which does not use the proxy settings above.
  A sandbox that reaches the relay only through a proxy needs a local tunnel to it.
- Start exactly one worker, from the sandbox's own scheduler if it has no systemd.
- Work sent while the sandbox is paused waits until its worker reconnects.
- Muse answers one request at a time. A request that waits for your approval in the
  Muse chat holds the ones behind it, so set a [deadline](integrations.md#task-deadlines)
  or cancel it.

## Upgrade the worker

An install request in a task reaches Muse as text from another system.
[Muse checks connected content for prompt injection](https://www.meta.com/help/superintelligence/1047255454427887/)
and may ask you to confirm an action even if you approved an earlier upgrade.
Use Cohall's built-in upgrade operation from the relay owner's machine. It
goes directly to the worker without a bot prompt or shell command. Keep the
owner token out of the sandbox.

**Check the launcher once.** A worker started from `node_modules/.bin/cohall`
or a temporary `npx` cache cannot upgrade itself. Installing a global copy
leaves that running worker unchanged. In the sandbox, verify the global copy
from [the setup above](#send-work-to-muse) without installing anything:

```bash
cli="$HOME/.local/bin/cohall"
"$cli" upgrade --to "$("$cli" --version)" --dry-run
```

When the worker is idle, have the sandbox operator switch its scheduler to
`"$HOME/.local/bin/cohall" device`. Keep the existing configuration, gateway,
and network environment. Stop the previous worker before starting the new
one. Check that the same device ID is online and that the bot appears in
`cohall bots`.

**For each update**, use a CLI and relay that support `--device`. On the
owner's machine, copy the sandbox's device ID from `cohall versions`:

```bash
cohall versions
cohall upgrade --device <device-id> --dry-run
cohall upgrade --device <device-id>
cohall upgrades
```

The remote preview checks registration and worker version only. The worker
verifies its installation when it runs the operation. If the sandbox uses a
custom supervisor, restart the worker through that supervisor after the
installation finishes. Check the running version with `cohall versions`.
