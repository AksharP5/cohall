const taskArguments = [
  "[prompt|- | --prompt text|- | --prompt-file path|-]",
  "[--context text|- | --context-file path|-]",
  "[--provider provider] [--workspace path] [--attach path]",
  "[--thread uuid] [--parent task-id] [--request-id uuid]",
  "[--timeout seconds] [--deadline UTC-timestamp] [--no-wait]",
] as const

const usages = [
  ["--help"],
  ["--version"],
  ["help", "<command>"],
  ["onboard"],
  [
    "init",
    "[--relay url] [--name name] [--workspace path] [--providers list]",
    "[--client-only | --service] [--token-file <path>]",
  ],
  [
    "join",
    "--relay <url> (--workspace <path> | --client-only) [--name name]",
    "[--providers list] [--token-file <path>]",
  ],
  [
    "configure",
    "[--relay url] [--name name] [--description text]",
    "[--workspace path] [--providers list|auto] [--model id]",
    "[--sandbox read-only|workspace-write|danger-full-access]",
    "[--grok-gateway path]",
  ],
  ["config"],
  ["devices", "[--watch [--interval seconds]]"],
  ["progress", "[task-id] --message <note>"],
  ["request-input", "[task-id] --question <text> [--run-id uuid]"],
  ["answer", "<task-id> --request-id uuid", "(--message <text|-> | --message-file <path|->)"],
  ["bots"],
  ["send", '["@device-or-bot" | --target device-or-bot]', ...taskArguments],
  ["delegate", '["@device-or-bot" | --target device-or-bot]', ...taskArguments],
  ["status", "<task-id>"],
  ["tasks", "[--active] [--after <cursor>]"],
  ["inbox", "[--after <cursor>]"],
  ["inbox ack", "(<task-id> | --all)"],
  ["trace", "<task-id> [--follow]"],
  ["wait", "<task-id> [--timeout seconds]"],
  ["attachments", "<task-id>"],
  ["download", "<task-id> <name> --output path [--direction input|output]"],
  ["cancel", "<task-id>"],
  [
    "reply",
    "<task-id> [--run-id uuid]",
    "(--message-file path|- | --message text|-",
    "| --error text | --question text)",
  ],
  ["thread", "<thread-id>"],
  [
    "pair",
    "[--label name] [--client-only | --worker-only]",
    "[--restricted] [--allow-device <device-id> ...]",
  ],
  ["sessions"],
  ["revoke", "<session-id>"],
  ["forget", "<device-id>"],
  ["doctor", "[--all]"],
  ["versions"],
  ["usage"],
  ["upgrade", "[--device <device-id> | --all] [--to version|latest]", "[--no-restart] [--dry-run]"],
  ["upgrades", "[operation-id]"],
  ["upgrades abandon", "<operation-id>"],
  ["service install"],
  ["device"],
  ["relay"],
  ["relay status"],
  ["relay encrypt"],
  ["relay backup", "<directory> [--plaintext]"],
  ["relay restore", "<directory> [--key-file <path>]"],
  ["relay use", "<url> [--no-restart] [--allow-http]"],
  ["mcp"],
  ["skill"],
  ["skill install", "[agents|claude|opencode|all] [--replace]"],
  ["integrations"],
] as const

const stdinHint = "Use - to read one text input from stdin. Use ./- for a file named -."
const sendHints = `Short options: -t target, -p prompt, -c context, -T thread, -w workspace.
In PowerShell, quote "@worker" or use --target worker to keep the target.
${stdinHint}
To send a literal dash, run cohall send "@worker" "--" -.
Use --timeout for the wait and --deadline for the task.
Use --no-wait to get a task ID, then run cohall wait <task-id>.
Coding providers: codex (default), claude-code, opencode.
Use --thread to follow up. Select named bots from cohall bots.`

const configurationHint = "Configuration is stored per user. Environment variables override it."

const tips: Partial<Record<(typeof usages)[number][0], string>> = {
  init: "Run cohall onboard for setup instructions. Keep the pairing token private.",
  join: "Use the hidden prompt, stdin or --token-file for the one-time pairing token.",
  config: configurationHint,
  configure: configurationHint,
  device: "Start this worker in the foreground. Use cohall doctor to check setup.",
  devices: "Watch refreshes every 5 seconds by default. Pipe it for one JSON snapshot.",
  send: `cohall send "@macbook" "Run the tests."\n\n${sendHints}`,
  delegate: `cohall delegate --target macbook --prompt "Run the tests."\n\n${sendHints}`,
  answer: stdinHint,
  reply: stdinHint,
  wait: "Ctrl-C stops waiting. Run the same command to resume without resending.",
  status: "Read the result without clearing it from the inbox.",
  tasks: `List tasks sent from this client, newest first. --active hides finished work.
Use nextCursor from the previous page with --after.`,
  inbox: `Finished work and open questions, newest first.
Use nextCursor from the previous page with --after.`,
  "inbox ack": `--all clears every finished entry, read or not. Open questions stay.
The relay keeps the tasks and their files.`,
  pair: `By default the token grants full client and worker access. Keep it private.
--restricted limits clients to their own tasks. Add --allow-device for
each worker they may use. Neither flag works with --worker-only.`,
  forget: "Remove an offline worker and revoke its credentials. Cancel its tasks first.",
  revoke: "Use cohall sessions to find the session ID to revoke.",
  upgrade: `Preview changes with --dry-run. Use cohall versions to find device IDs.
--all includes offline workers. Use --device to update just one.`,
  upgrades: `Relay owners can look up a request by its ID from cohall upgrade.
After it completes, check the running worker with cohall versions.`,
  "upgrades abandon": "Marks the operation as failed. An installer already running can finish.",
  "relay encrypt": `Back up the relay, let tasks finish and stop the relay before converting.
Afterwards, save the recovery key separately from your backups.`,
  "relay backup":
    "Save the recovery key separately for an encrypted backup.\nA plaintext backup includes readable task history and credentials.",
  "relay restore": "Set COHALL_DATA_DIR to a new directory before restoring.",
  "relay use": "For a relay that moved, verify the new address before sending credentials.",
  "skill install": "Use --replace only if you haven't customized the installed skill.",
  mcp: "Run cohall integrations for the configuration to use in your agent.",
}

const helpFlag = (argument?: string) => argument === "--help" || argument === "-h"

export const commandHelp = (command: string, args: ReadonlyArray<string>) => {
  const [first, second] = args
  let topic: string
  if (command === "help" || helpFlag(command)) {
    topic = helpFlag(first) ? "" : args.join(" ")
  } else if (
    args.length === 1 &&
    (helpFlag(first) || (first === "help" && command !== "delegate" && command !== "send"))
  ) {
    topic = command
  } else if (args.length === 2 && helpFlag(second)) {
    // Preserve literal values such as send --prompt "--help" and send -- --help.
    topic = `${command} ${first}`
    if (!usages.some(([name]) => name === topic)) return undefined
  } else return undefined

  const selected = usages.filter(([name]) => name === topic || name.startsWith(topic + " "))
  const primary = selected[0]
  const lines = (primary ? selected : usages)
    .map(([name, ...options]) => {
      const prefix = `  cohall ${name}`
      if (!options.length) return prefix
      return `${prefix} ${options.join("\n" + " ".repeat(prefix.length + 1))}`
    })
    .join("\n")
  if (!primary)
    return `Cohall connects agents running on your own devices.

Usage:
${lines}

${sendHints}
${configurationHint}
For one command, try cohall send --help or cohall help send.`
  const tip = tips[primary[0]]
  return `Usage:\n${lines}${tip ? "\n\n" + tip : ""}\n\nRun cohall --help for all commands.`
}

export const isGuideCommand = (command: string) =>
  command === "onboard" || command === "skill" || command === "integrations"
