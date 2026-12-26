# Connect Grok Bot

Cohall works in one direction on current Grok Bot computers:

- **Sending works.** Bots can hand work to your other devices and get the results.
- **Receiving does not.** You cannot message those Bots through Cohall. Grok Bot keeps
  its local gateway private to another user, so Cohall cannot reach the Bots.

Sending needs steps 1 and 2 only, with no worker to keep running. Step 3 is for a
computer where Cohall's user can still read the gateway file.

You need a running Cohall relay, Node.js 24 or newer on the Grok Bot computer,
and a way for that computer to reach the relay. Use an HTTPS relay if you have
one. The Tailscale steps below are for a relay reachable only through a tailnet.

## 1. Give the computer access to the relay

`tag:grokbot` is a suggested Tailscale identity for the **computer**, not a tag
that Cohall requires. Tailscale tags replace a device's user identity, so use it
for the Bot computer rather than your personal laptop. The Bot initiates an
outbound connection to the relay. It does not need Tailscale SSH, an exit node,
subnet routes, or an inbound grant. [Tailscale's tag guide](https://tailscale.com/docs/features/tags)
explains tag ownership and device identity.

The relay must listen on its Tailscale address and port, not only on
`127.0.0.1`. Follow [Linux relay setup](services.md#linux-relay) if it is still
local-only. Keep the listener private.

In the Tailscale admin console's **Access controls**, add these entries to your
existing policy. Replace the example IP and port with your relay's Tailscale IP
and listening port. Keep the rest of your policy:

```jsonc
{
  "tagOwners": {
    "tag:grokbot": ["autogroup:admin"],
  },
  "grants": [
    {
      "src": ["tag:grokbot"],
      "dst": ["100.101.102.103"],
      "ip": ["tcp:8787"],
    },
  ],
}
```

This grant allows tagged computers to initiate TCP connections to that relay
port. Tailscale combines grants, so check existing broader rules if you want
this to be the computer's only tailnet access. See the
[grants syntax](https://tailscale.com/docs/reference/syntax/grants).

For a new Tailscale device, create a **one-off, non-ephemeral** auth key with
`tag:grokbot` selected under **Keys** in the Tailscale admin console. Give that
key to the Grok Bot computer through a masked secret input or a mode-`0600`
temporary file. Never paste it into an ordinary Bot chat or a shell command
argument. The Tailscale CLI accepts `--auth-key=file:/path/to/key`; remove the
temporary file after joining. A tagged key applies the tag when the device
joins. If the computer is already on your tailnet, an admin can instead add
`tag:grokbot` under **Machines > Edit tags** without creating a new key.
[Tailscale's auth key guide](https://tailscale.com/docs/features/access-control/auth-keys)
covers both one-off keys and tagged devices.

On the Bot computer, verify that Tailscale is connected and that the relay
responds:

```bash
tailscale status
curl -fsS http://100.101.102.103:8787/api/health
```

Replace the example address again. Check the computer's `tag:grokbot` identity
on the Tailscale **Machines** page. A successful `curl` proves the route works;
it does not by itself prove which grant allowed it.

## 2. Pair the computer to send work

On the **relay owner account**, create a client-only pairing token:

```bash
cohall pair --client-only --label "Grok Bot computer"
```

The token lasts ten minutes and works once. Transfer it through a masked secret
input or a private channel, not the ordinary Bot chat. On the Grok Bot computer,
install Cohall globally and pair it. Replace the relay URL with your own:

```bash
npm install --global --prefix "$HOME/.local" @akshar5/cohall
"$HOME/.local/bin/cohall" --version
"$HOME/.local/bin/cohall" init \
  --relay http://100.101.102.103:8787 \
  --client-only
"$HOME/.local/bin/cohall" doctor
"$HOME/.local/bin/cohall" devices
```

Run `init` in an interactive terminal for its masked pairing-token prompt. For
an agent-run setup without an interactive terminal, put the token in a private
mode-`0600` file and pass `--token-file /path/to/token`; delete the file after
pairing. Do not put the token in command arguments or logs. Use an HTTPS URL
instead if your relay is exposed through HTTPS.

A Bot can now send work to any device that `devices` lists:

```bash
cohall delegate --target @workstation --prompt 'Run the test suite and report failures.'
```

The command returns the result. If the computer pauses first, find it with
`cohall inbox`. You are done unless step 3 applies.

## 3. Receive messages, if the gateway is readable

One Cohall worker discovers all named Bots on the computer, and you address them by
name from any paired device. The Bots keep their Grok conversations, tools, and
permissions.

Find the gateway discovery file on **that computer**, usually
`$HOME/agent-data/gateway.json`. Check it without printing or copying it, because it
contains a local credential:

```bash
test -f "$HOME/agent-data/gateway.json" && test -r "$HOME/agent-data/gateway.json" &&
  echo readable
```

If this prints nothing, look for the file elsewhere. If Cohall's user has no
permission to read it, stop here: leave the permissions as they are and use the
computer for sending only.

If it is readable, create a full-worker token with
`cohall pair --label "Grok Bot computer"`, pair the computer again as a worker, and
connect the gateway. The workspace must exist:

```bash
"$HOME/.local/bin/cohall" init \
  --relay http://100.101.102.103:8787 \
  --name grokbot \
  --workspace /workspace \
  --providers grok-bot \
  --token-file /path/to/token
"$HOME/.local/bin/cohall" configure \
  --grok-gateway "$HOME/agent-data/gateway.json" \
  --providers grok-bot
```

If a Grok Bot update later makes the file private, `cohall doctor` says that Cohall
has no permission to read it, and messages to those Bots stop arriving. Sending
keeps working.

The worker must reach the gateway directly over loopback. Its gateway calls
bypass environment proxies even with `NODE_USE_ENV_PROXY=1`. Older workers need
the gateway's loopback address in `NO_PROXY` when using an environment proxy.
Keep `$HOME/.local/bin` on the responding Bot shell's `PATH` so it can run
`cohall reply`. Check `cohall --version` in that shell.

If Codex is also installed and signed in **on the Bot computer**, use
`--providers codex,grok-bot` so Bots can delegate coding to that local Codex.
Cohall does not transfer a Codex login, GitHub login, or skills from another
computer. The gateway credential stays on the Bot computer; Cohall advertises
the discovered Bot names through its relay.

Start one Cohall worker and keep it running. Restart an existing worker after
changing its providers or gateway path. On a computer with systemd, use
`cohall service install`. Grok Bot cloud computers may have no systemd, so use
the computer's supported supervisor or recurring routine to start the worker
and Tailscale again after processes stop. Keep Cohall configuration and the
Tailscale node state on persistent storage. A computer update may remove
installed packages and stop processes even when its home files survive; the
recovery routine must reinstall missing programs and restart exactly one copy
of each worker. An hourly routine can restore availability after an update,
but does not keep a suspended computer awake or guarantee an immediate restart.
See [service behavior](services.md#startup-behavior).

The worker checks the gateway every 15 seconds. Regular heartbeats update
device status without resending an unchanged bot list. The worker sends the
list when it changes, when the gateway becomes unavailable or recovers,
on reconnect, and after a relay error. The relay keeps the last known bots
during a gateway outage. A successful lookup returning no bots clears the list.

After a large forward wall-clock jump, the worker reconnects within two seconds
instead of waiting for the stale-socket deadline. Read-only
pre-dispatch acceptance and bot-roster checks retry network failures and HTTP 502,
503, and 504 until the reply deadline. Backoff starts at one second
and is capped at five seconds so the gateway can recover after a multi-minute VM
freeze. Gateway discovery is reread on each attempt. A missing or incomplete
discovery file is retried for two minutes, because a computer that has just started
may run the worker first. The prompt is sent once
the gateway recovers, unless you cancel the task first.
Other pre-dispatch HTTP errors, invalid responses, and unknown acceptance durability
still fail without sending the prompt. If the gateway refuses the prompt itself
with an HTTP 4xx other than 408, 409, or 429, the task fails at once. After other
send failures, reconciliation continues to await the existing receipt without
resending. This recovery does not keep a
suspended VM awake.

The relay requeues work interrupted by a device disconnect and redelivers it when
the worker reconnects, including work the worker had not acknowledged. The same
task identity and local dispatch receipt prevent a duplicate prompt. An offline
relay status means the worker connection is absent; it does not prove the VM is
powered off. Cohall uses relay status, not Tailscale's control-plane Online flag.

Verify on the Bot computer:

```bash
"$HOME/.local/bin/cohall" doctor
"$HOME/.local/bin/cohall" bots
```

`doctor` should report the relay and local gateway reachable, no warnings, and
the worker online. `bots` should list all discovered Bots, not just the one
that helped with setup. From another paired device:

```bash
cohall bots
cohall send '@yt desk' 'Give me three video ideas.'
cohall send --thread <returned-thread-id> 'Expand the second idea.'
```

Bot names with spaces need quotes. If a name appears on more than one computer,
use the full target shown by `cohall bots`. A Bot can delegate to Codex on the
same computer:

```bash
cohall delegate --target @grokbot --provider codex \
  --parent <parent-task-id> --thread <thread-id> \
  --prompt 'Concrete task'
```

See [Bot replies and cancellation](../README.md#message-named-bots) for
how Cohall records the answer. The local gateway is experimental and may change
with Grok Bot updates.

The worker allows up to six hours per turn or until the task deadline, whichever
comes first. `cohall reply` enforces this limit even while the worker is offline.
You can retry an identical reply submitted on time. The worker watches for the
saved reply and also checks every 250 ms in case a filesystem misses a notification.

Bots must preserve the task and `--run-id` in their supplied callback command.
Use `--question 'Your question'` for essential missing information, then end the
turn. The requester answers with `cohall answer`; Cohall sends a resumed handoff
with the answer and a new callback. Questions submitted while the worker is
disconnected reach the requester's inbox when it reconnects. Paused tasks can be cancelled. See
[clarification and resume](integrations.md#clarification-and-resume).

## Give the setup to a Bot

Once you have added the Tailscale policy, you can send this to a Bot on the
computer. Replace the example relay URL before sending it. Create each one-off
key only when the Bot asks for it, so the Cohall pairing token does not expire
while Tailscale is being installed.

```text
Set up Cohall on this Grok Bot computer using the current docs/grok-bot.md in
https://github.com/AksharP5/cohall. My relay URL is
http://100.101.102.103:8787.

Install the official Tailscale package and join my tailnet with a one-off,
non-ephemeral key tagged tag:grokbot. Pause for the key through a masked secret
input. Never ask me to paste a secret into ordinary chat, and keep it out of
command arguments, logs, and history. Verify the tag and relay reachability.

Ensure Node.js 24 or newer is available. Then install Cohall globally. Ask for
a separate one-time Cohall client-only pairing token through secure input and
pair this computer as a client that only sends work. Do not start a worker.
Verify cohall doctor and cohall devices, then send one harmless test task to a
device I choose.

Use this computer's supported routine to bring Tailscale back after a restart.
Preserve the pairing, Tailscale identity, and home state. Report what survives a
computer update and anything I must do manually. Do not change permissions on
Grok Bot's own files.
```
