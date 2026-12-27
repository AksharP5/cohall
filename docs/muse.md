# Connect Muse

A hosted Muse sandbox can send work to your computers with the Cohall CLI. It can also
[receive work](#send-work-to-muse), through a small adapter that you write and run in the
sandbox.

The sandbox needs shell access, Node.js 24 or newer, and a network route to your relay.

## Relay access

Use an HTTPS relay address that the sandbox can open. Being on your Tailscale network
yourself does not give the sandbox access. For a private relay, use the route or proxy
that the sandbox's host provides.

If the sandbox reaches the network only through a proxy, set this before you run Cohall
and keep the host's proxy and certificate variables:

```bash
export NODE_USE_ENV_PROXY=1
```

A relay listed in `NO_PROXY` skips the proxy, which fails when there is no direct route.

## Pair the sandbox

This [restricted client](security.md#choose-access-when-pairing) sees its own
tasks and can use all workers. Add `--allow-device <id>` for each worker it
should reach to narrow that list. Revoke its session if you lose access to the sandbox.

On the relay machine:

```bash
cohall pair --client-only --restricted --label "Muse"
```

In the sandbox, choose a private location for the configuration that survives restarts,
and put the token in a file only its user can read:

```bash
npm install --global --prefix "$HOME/.local" @akshar5/cohall
export PATH="$HOME/.local/bin:$PATH"
export COHALL_CONFIG=/absolute/private/path/cohall/config.json

cohall join --relay https://your-relay.example --client-only --name Muse \
  --token-file /path/to/token
cohall doctor
```

`doctor` should show the relay as reachable and `client_authentication` as `ok`. Later
commands need the same `COHALL_CONFIG`. If the sandbox is replaced and the file is lost,
pair again.

## Send work

Sandboxes often end long commands, so queue the work and collect it later:

```bash
cohall delegate --target @workstation --no-wait \
  --prompt-file task.txt --context-file context.txt
cohall inbox
cohall status <task-id>
cohall inbox ack <task-id>
```

Muse does not hear about results by itself. Have it check the inbox on a later turn. See
[Using Cohall](usage.md) for questions, deadlines, and follow-ups.

If your Muse host can start local MCP servers, use `npx -y @akshar5/cohall mcp` with the
same `COHALL_CONFIG` and proxy variables. See [MCP](integrations.md#mcp).

## Send work to Muse

Cohall does not include a Muse adapter. You need a local HTTP service in the sandbox that
passes each prompt to Muse. Cohall's worker calls it like this:

| Request                            | Body                               | Response                                                                                      |
| ---------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------- |
| `POST /api/listAgents`             | `{}`                               | `[{ "id": "...", "name": "...", "description": "..." }]`                                      |
| `POST /api/sendPrompt`             | `agentId`, `prompt`, `clientNonce` | `{ "accepted": true }`                                                                        |
| `POST /api/promptAcceptanceStatus` | `agentId`, `clientNonce`           | `{ "outcome": "not-found" }`, or `{ "outcome": "found", "record": { "status": "accepted" } }` |

`status` is `accepted`, `pending`, or `rejected`. Remember each `clientNonce`, because
Cohall uses it to avoid sending a prompt twice after a restart. Requests carry
`Authorization: Bearer <token>`.

Listen on loopback only, and write the port and token to a private file:

```json
{ "port": 4567, "token": "a-long-random-value" }
```

Then pair the sandbox as a worker, with a token from `cohall pair` without
`--client-only`, and start it:

```bash
cohall join --relay https://your-relay.example --name muse-sandbox \
  --workspace "$HOME" --providers grok-bot --token-file /path/to/token
cohall configure --grok-gateway /absolute/private/path/gateway.json
cohall device
```

Muse should now appear in `cohall bots`. Give the device a different name from the bot, as
above, or `@Muse` could mean either one.

- Each prompt tells Muse to return its answer with `cohall reply`. Muse's shells need
  `cohall` on their `PATH`, the same `COHALL_CONFIG`, and write access to the
  `bot-replies` folder beside that file.
- The worker's connection to the relay is a WebSocket, which ignores the proxy settings
  above. A sandbox that has only a proxy needs a local tunnel to the relay.
- Start one worker, from the sandbox's own scheduler.
- Muse handles one request at a time. A request waiting for your approval in the Muse chat
  holds up the rest, so give requests a [deadline](usage.md#stop-work).

## Upgrade the worker

From the relay owner's machine:

```bash
cohall versions
cohall upgrade --device <device-id>
cohall upgrades
```

This goes straight to the worker, without a prompt to Muse. The worker must run from the
global installation above, not from `npx`. Restart it through the sandbox's scheduler
afterwards, then check `cohall versions`. If the scheduler relaunches a worker that exits
cleanly, you can [automate this step](upgrade.md#custom-worker-supervisors).
