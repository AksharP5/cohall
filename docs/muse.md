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

As the [relay owner](services.md#linux-relay), create a token.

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
cohall delegate --target "@workstation" --no-wait \
  --prompt-file task.txt --context-file context.txt
cohall inbox
cohall status <task-id>
cohall inbox ack <task-id>
```

Muse does not hear about results by itself. Have it check the inbox on a later turn. See
[Using Cohall](usage.md) for questions, deadlines, and follow-ups.

If your Muse host can start local MCP servers, use `cohall mcp` with the
same `COHALL_CONFIG` and proxy variables. See [MCP](integrations.md#mcp).

## Send work to Muse

You need to supply a local HTTP service in the sandbox that passes each prompt
to Muse. The worker sends JSON to these endpoints.

| Request                            | Body                                                                  | Response                                                                                      |
| ---------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `POST /api/listAgents`             | `{}`                                                                  | `[{ "id": "...", "name": "...", "description": "..." }]`                                      |
| `POST /api/sendPrompt`             | `agentId`, `prompt`, `clientNonce`, `directAddressedAcceptance: true` | `{ "accepted": true }`                                                                        |
| `POST /api/promptAcceptanceStatus` | `agentId`, `clientNonce`, `accountSlot: "host"`                       | `{ "outcome": "not-found" }`, or `{ "outcome": "found", "record": { "status": "accepted" } }` |

Cohall shows the first 128 characters of a bot's name, or its ID if it has none.

Store each `clientNonce` across restarts and accept each prompt once.
Cohall checks the nonce before delivery. Return `not-found` only for a new
nonce. For a known nonce, return `found` with status `accepted`, `pending` or
`rejected`. If the record was lost and acceptance is uncertain, return
`{ "outcome": "unknown-durability" }`. On the pre-delivery check this fails
the task without resending. If a `sendPrompt` request is interrupted and the
gateway keeps returning `not-found` for about 30 seconds, Cohall sends the
prompt once more with the same nonce. If that isn't received either, the task fails.

Require `Authorization: Bearer <token>` on every request. Once you've accepted
a prompt, return success. Cohall treats a `sendPrompt` 4xx response as a
refusal, except for 408, 409 and 429.

Listen on loopback only, and write the port and token to a private file:

```json
{ "port": 4567, "token": "a-long-random-value" }
```

Collect the old client's results first. Have the relay owner issue a new token.

- To send and receive, use `cohall pair --restricted --label "Muse worker"`
  and repeat any `--allow-device` limits.
- To receive only, use `cohall pair --worker-only --label "Muse worker"`.

Put the new token in a private file and start the worker.

```bash
cohall join --relay https://your-relay.example --name muse-sandbox \
  --workspace "$HOME" --providers grok-bot --token-file /path/to/token
cohall configure --grok-gateway /absolute/private/path/gateway.json
cohall device
```

Check `cohall bots` from a client that can see the worker. Give the device a
different name from the bot, or `@Muse` could mean either one. After verifying
the new pairing, [revoke the old client session](security.md#choose-access-when-pairing).

- Each prompt tells Muse to return its answer with `cohall reply`. Muse's shells need
  `cohall` on their `PATH`, the same `COHALL_CONFIG`, and write access to the
  `bot-replies` folder beside that file.
- The worker's connection to the relay is a WebSocket, which ignores the proxy settings
  above. A sandbox that has only a proxy needs a local tunnel to the relay.
- Start one worker, from the sandbox's own scheduler.
- Muse handles one request at a time. A request waiting for your approval in the Muse chat
  holds up the rest, so give requests a [deadline](usage.md#stop-work).

## Upgrade the worker

As the [relay owner](services.md#linux-relay), check versions and request the upgrade.

```bash
cohall versions
cohall upgrade --device <device-id>
cohall upgrades <operation-id>
```

Use the [operation ID from the upgrade request](upgrade.md#all-machines).
The upgrade goes straight to the worker, without a prompt to Muse. Run the
worker from the global installation above so it can update its own copy.

After the install, restart the worker through the sandbox's scheduler and check
`cohall versions`. If the scheduler relaunches a worker that exits cleanly,
you can [automate this step](upgrade.md#custom-worker-supervisors).
