# Connect a Grok Bot computer

Bots on current Grok Bot computers can send work to your devices and get the results.
They cannot receive work, because Grok Bot keeps its local gateway private to another
user.

You need a running [relay](services.md#linux-relay) and Node.js 24 or newer on the Bot's
computer.

## 1. Let the computer reach the relay

If your relay has an HTTPS address the computer can open, skip to
[pairing](#2-pair-the-computer).

If the relay is only on your Tailscale network, add the Bot's computer to that network
with access to nothing else. In the Tailscale admin console, under **Access controls**,
add these entries to your policy, with your relay's Tailscale IP and port:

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

If your relay uses `tailscale serve`, the port is 443. Check that no broader rule in your
policy gives the tag more access.

Under **Keys**, create a one-off, non-ephemeral
[auth key](https://tailscale.com/docs/features/access-control/auth-keys) with
`tag:grokbot`. Give it to the computer through a masked secret input or a file only it can
read, then join with `tailscale up --auth-key=file:/path/to/key` and delete the file.
Never paste a key into Bot chat.

Check the connection from the Bot's computer:

```bash
curl -fsS http://100.101.102.103:8787/api/health
```

## 2. Pair the computer

The network rule limits which host the computer can reach. Its
[client credential](security.md#choose-access-when-pairing) still lets it run work
through the relay. Add `--allow-device <id>` for each worker it should reach
if it doesn't need all of them.

On the relay machine:

```bash
cohall pair --client-only --restricted --label "Grok Bot computer"
```

On the Bot's computer, put the token in a file only its user can read, then:

```bash
npm install --global --prefix "$HOME/.local" @akshar5/cohall
export PATH="$HOME/.local/bin:$PATH"
cohall init --relay http://100.101.102.103:8787 --client-only --token-file /path/to/token
rm /path/to/token
cohall doctor
```

A Bot can now send work to any computer in `cohall devices`:

```bash
cohall delegate --target @workstation --prompt 'Run the test suite and report failures.'
```

If the Bot's computer pauses before the result arrives, find it later with
`cohall inbox`.

## 3. Receive messages, if the gateway is readable

Skip this on current Grok Bot computers. It applies only where Cohall's user can already
read the gateway file, usually `$HOME/agent-data/gateway.json`:

```bash
test -r "$HOME/agent-data/gateway.json" && echo readable
```

If that prints nothing, leave the file's permissions alone and use the computer for
sending only. If it prints `readable`, pair the computer again as a worker, with a token
from `cohall pair` without `--client-only`:

```bash
cohall init --relay http://100.101.102.103:8787 --name grokbot \
  --workspace /workspace --providers grok-bot --token-file /path/to/token
cohall configure --grok-gateway "$HOME/agent-data/gateway.json"
cohall device
```

Add `codex` to `--providers` if Codex is signed in on that computer and should take work
too.

These computers may have no systemd, so start `cohall device` from the computer's own
supervisor or a recurring routine. Keep Cohall's configuration and Tailscale's state on
storage that survives updates. The Bot's shell needs `cohall` on its `PATH` to send its
answer back. A supervisor that restarts on clean exits can also
[pick up remote upgrades](upgrade.md#custom-worker-supervisors).

`cohall bots` now lists the Bots, and [named bots](usage.md#named-bots) explains how to
message them. If a Grok Bot update makes the gateway private, `cohall doctor` says so.
Sending keeps working.

## Have a Bot do the setup

After you update the Tailscale policy, send this to a Bot, with your relay's address:

```text
Set up Cohall on this Grok Bot computer, following docs/grok-bot.md in
https://github.com/AksharP5/cohall. My relay is http://100.101.102.103:8787.

Install Tailscale from its official package and join my tailnet with a one-off,
non-ephemeral key tagged tag:grokbot. Make sure Node.js 24 or newer is available,
install Cohall globally, and pair this computer as a client that only sends work.

Ask me for the Tailscale key and the Cohall pairing token one at a time, when you
need each, through a masked secret input. Keep them out of chat, command arguments,
and logs.

Then run cohall doctor and send one harmless test task to a device I choose. Set up
this computer's supported routine to bring Tailscale back after a restart. Tell me
what survives a computer update and what I must do by hand. Do not change permissions
on Grok Bot's own files.
```
