export interface Arguments {
  readonly options: ReadonlyMap<string, ReadonlyArray<string> | true>
  readonly positionals: ReadonlyArray<string>
}

const valueOptions = new Set([
  "after",
  "allow-device",
  "attach",
  "context",
  "context-file",
  "deadline",
  "description",
  "device",
  "direction",
  "grok-gateway",
  "key-file",
  "interval",
  "error",
  "label",
  "model",
  "message",
  "message-file",
  "name",
  "output",
  "parent",
  "prompt",
  "prompt-file",
  "question",
  "request-id",
  "provider",
  "providers",
  "relay",
  "run-id",
  "sandbox",
  "target",
  "thread",
  "timeout",
  "token-file",
  "to",
  "workspace",
])
const flagOptions = new Set([
  "active",
  "all",
  "allow-http",
  "client-only",
  "dry-run",
  "follow",
  "no-restart",
  "no-wait",
  "plaintext",
  "replace",
  "restricted",
  "worker-only",
  "service",
  "watch",
])
const aliases = new Map([
  ["-c", "context"],
  ["-p", "prompt"],
  ["-t", "target"],
  ["-T", "thread"],
  ["-w", "workspace"],
])

const optionName = (rawName: string): string => aliases.get(rawName) ?? rawName.replace(/^--/, "")

// Values may begin with a dash, such as Markdown lists; only a known option means one is missing.
const isKnownOption = (argument: string): boolean => {
  const name = optionName(argument.split("=", 1)[0] ?? argument)
  return argument.startsWith("-") && (valueOptions.has(name) || flagOptions.has(name))
}

export const parseArguments = (values: ReadonlyArray<string>, command?: string): Arguments => {
  const options = new Map<string, ReadonlyArray<string> | true>()
  const positionals: Array<string> = []
  for (let index = 0; index < values.length; index += 1) {
    // Option values and everything after -- are consumed separately.
    const argument =
      values[index] === "-" && (command === "send" || command === "delegate")
        ? "--prompt=-"
        : values[index]
    if (argument === undefined) {
      break
    }
    if (argument === "--") {
      positionals.push(...values.slice(index + 1))
      break
    }
    const separator = argument.indexOf("=")
    const rawName = separator === -1 ? argument : argument.slice(0, separator)
    // Option names never contain whitespace, so "- check the tests" is prompt text.
    if (!argument.startsWith("-") || /\s/.test(rawName)) {
      positionals.push(argument)
      continue
    }
    const inline = separator === -1 ? undefined : argument.slice(separator + 1)
    const name = optionName(rawName)
    if (flagOptions.has(name)) {
      if (inline !== undefined) {
        throw new Error(`--${name} does not accept a value`)
      }
      options.set(name, true)
      continue
    }
    if (!valueOptions.has(name)) {
      if (name === "token")
        throw new Error(
          "Provide the pairing token on stdin or with --token-file, never as an argument",
        )
      throw new Error(`Unknown option: ${rawName}`)
    }
    const value = inline ?? values[index + 1]
    if (value === undefined || (inline === undefined && (value === "--" || isKnownOption(value)))) {
      throw new Error(`${rawName} requires a value`)
    }
    const previous = options.get(name)
    options.set(name, previous === undefined || previous === true ? [value] : [...previous, value])
    if (inline === undefined) {
      index += 1
    }
  }
  return { options, positionals }
}

export const values = (arguments_: Arguments, name: string): ReadonlyArray<string> => {
  const option = arguments_.options.get(name)
  if (option === true) {
    throw new Error(`--${name} requires a value`)
  }
  return option ?? []
}
export const option = (arguments_: Arguments, name: string): string | undefined => {
  const found = values(arguments_, name)
  if (found.length > 1) {
    throw new Error(`--${name} may only be specified once`)
  }
  return found[0]
}
export const allowOptions = (arguments_: Arguments, names: ReadonlyArray<string>): void => {
  const allowed = new Set(names)
  for (const name of arguments_.options.keys()) {
    if (!allowed.has(name)) {
      throw new Error(`--${name} is not valid for this command`)
    }
  }
}

export const noPositionals = (arguments_: Arguments, command: string): void => {
  if (arguments_.positionals.length > 0) {
    throw new Error(`${command} does not accept positional arguments`)
  }
}
