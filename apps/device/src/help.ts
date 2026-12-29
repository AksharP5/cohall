const help = `Cohall connects agents running on your own devices.

Usage:
  cohall --help
  cohall --version
  cohall onboard
  cohall init [--relay url] [--name name] [--workspace path] [--providers list]
              [--client-only | --service] [--token-file <path>]
  cohall join --relay <url> (--workspace <path> | --client-only) [--name name]
              [--providers list] [--token-file <path>]
  cohall configure [--relay url] [--name name] [--description text] [--workspace path]
                   [--providers list|auto] [--model id]
                   [--sandbox read-only|workspace-write|danger-full-access]
                   [--grok-gateway path]
  cohall config
  cohall devices [--watch [--interval seconds]]
  cohall progress [task-id] --message <note>
  cohall request-input [task-id] --question <text> [--run-id uuid]
  cohall answer <task-id> --request-id uuid (--message <text|-> | --message-file <path|->)
  cohall bots
  cohall send ["@device-or-bot"] [prompt|-] [delegate options]
  cohall delegate [prompt|- | --prompt text|- | --prompt-file path|-]
                  [--target device-or-bot] [--provider provider]
                  [--context text|- | --context-file path|-]
                  [--thread uuid] [--parent task-id] [--workspace path]
                  [--attach path] [--request-id uuid] [--timeout seconds] [--deadline UTC-timestamp] [--no-wait]
  cohall status <task-id>
  cohall inbox [--after <cursor>]
  cohall inbox ack <task-id>
  cohall trace <task-id> [--follow]
  cohall wait <task-id> [--timeout seconds]
  cohall attachments <task-id>
  cohall download <task-id> <name> --output path [--direction input|output]
  cohall cancel <task-id>
  cohall reply <task-id> [--run-id uuid]
               (--message-file path|- | --message text|- | --error text | --question text)
  cohall thread <thread-id>
  cohall pair [--label name] [--client-only | --worker-only]
              [--restricted] [--allow-device <device-id> ...]
  cohall sessions
  cohall revoke <session-id>
  cohall forget <device-id>
  cohall doctor [--all]
  cohall versions
  cohall usage
  cohall upgrade [--to version|latest] [--no-restart] [--dry-run]
  cohall upgrade --device <device-id> [--to version|latest] [--no-restart] [--dry-run]
  cohall upgrade --all [--to version|latest] [--no-restart] [--dry-run]
  cohall upgrades [abandon <operation-id>]
  cohall service install
  cohall device
  cohall relay
  cohall relay status
  cohall relay encrypt
  cohall relay backup <directory> [--plaintext]
  cohall relay restore <directory> [--key-file <path>]
  cohall relay use <url> [--no-restart] [--allow-http]
  cohall mcp
  cohall skill [install [agents|claude|opencode|all] [--replace]]
  cohall integrations

Send options: -t --target, -p --prompt, -c --context, -T --thread, -w --workspace.
In PowerShell, quote "@worker" or use --target worker to keep the target.
Use - for stdin in one prompt, context or reply. Use ./- for a file named -.
To send a literal dash, run cohall send "@worker" "--" -.
Use --timeout for the wait and --deadline for the task.
Coding providers: codex (default), claude-code, opencode.
Use --thread to follow up. Select named bots from cohall bots.
Configuration is stored per user. Environment variables override it.`

export const printHelp = (): void => console.log(help)

export const isGuideCommand = (command: string) =>
  command === "onboard" || command === "skill" || command === "integrations"
