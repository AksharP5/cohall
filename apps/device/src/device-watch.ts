import { RelayDecodeError, RelayRequestError, type Interface as RelayClient } from "@cohall/client"
import type { DeviceOverview } from "@cohall/protocol"
import { Effect, Schedule } from "effect"
import { displayWidth } from "effect/cli/CliOutput"
import { emitKeypressEvents, type Key } from "node:readline"

export type DeviceWatchUpdate =
  | { readonly devices: ReadonlyArray<DeviceOverview>; readonly updatedAt: number }
  | { readonly error: string }

const attention = (device: DeviceOverview, localVersion: string): number => {
  if (
    device.status === "offline" &&
    device.queued + device.active + device.needsInput + device.cancelling > 0
  )
    return 0
  if (device.needsInput > 0) return 1
  if (device.cancelling > 0) return 2
  if (device.queued > 0) return 3
  if (device.active > 0) return 4
  if (device.version !== localVersion) return 5
  return 6
}

const graphemes = new Intl.Segmenter()

const cell = (value: string | number, width: number): string => {
  // oxlint-disable-next-line no-control-regex -- Device metadata must not execute terminal controls.
  const text = String(value).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
  if (/^[ -~]*$/.test(text))
    return text.length > width ? `${text.slice(0, width - 1)}~` : text.padEnd(width)
  let used = 0
  for (const { segment, index } of graphemes.segment(text)) {
    const next = used + displayWidth(segment)
    if (next > width || (next === width && index + segment.length < text.length)) {
      return `${text.slice(0, index)}~${" ".repeat(width - used - 1)}`
    }
    used = next
  }
  return text + " ".repeat(width - used)
}

const age = (timestamp: string | undefined, time: number): string => {
  if (timestamp === undefined) return "-"
  const seconds = Math.max(0, Math.floor((time - Date.parse(timestamp)) / 1000))
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`
  return `${Math.floor(seconds / 86400)}d`
}

const paginateDevices = (
  devices: ReadonlyArray<DeviceOverview>,
  version: string,
  capacity: number,
  stacked: boolean,
) => {
  const ordered = [...devices].sort(
    (left, right) =>
      attention(left, version) - attention(right, version) ||
      left.name.localeCompare(right.name) ||
      left.id.localeCompare(right.id),
  )
  const lines = (device: DeviceOverview) =>
    capacity > 1 && (stacked || device.description) ? 2 : 1

  // Leave room for a whole two-line row, even when every worker needs attention.
  let pinned = 0
  let room = capacity
  for (const device of ordered) {
    if (attention(device, version) >= 3 || room - lines(device) < 2) break
    room -= lines(device)
    pinned++
  }
  const starts = [pinned]
  let remaining = room
  for (const [index, device] of ordered.entries()) {
    if (index < pinned) continue
    const size = lines(device)
    if (size > remaining) {
      starts.push(index)
      remaining = room
    }
    remaining -= size
  }
  return { devices, version, capacity, stacked, ordered, pinned, starts }
}

export const layoutDeviceWatch = (
  update: DeviceWatchUpdate,
  localVersion: string,
  { columns = 80, rows = Infinity, interactive = true } = {},
  previous?: ReturnType<typeof paginateDevices>,
) => {
  const line = (text: string) => cell(text, Math.min(columns, 160)).trimEnd()
  const compact = rows < 10
  // A newline on the bottom row would scroll the heading out of view.
  const frame = (lines: string[]) => lines.join("\n") + (lines.length < rows ? "\n" : "")
  if ("error" in update) {
    const lines = compact ? [] : [line("Cohall devices"), ""]
    if (rows > 1) lines.push(line("Unable to refresh:"))
    let message = ""
    for (const word of cell(update.error, 160).trim().split(/\s+/)) {
      const next = message ? `${message} ${word}` : word
      if (message && lines.length + 1 < rows && displayWidth(next) > columns) {
        lines.push(line(message))
        message = word
      } else message = next
    }
    lines.push(line(message))
    const text = frame(lines)
    return { pages: 1, pagination: undefined, render: (page = 0) => ({ text, page }) }
  }

  const narrow = columns < 51
  const stacked = columns < 40
  const showAge = columns >= 58
  const showVersion = columns >= 67
  // The full header and footer must leave room for a pinned worker and a paged one.
  const capacity = Math.max(1, rows - (compact ? 2 : 6))
  // A 304 keeps the same array. Queue ages and the clock still change.
  const pagination =
    previous?.devices === update.devices &&
    previous.version === localVersion &&
    previous.capacity === capacity &&
    previous.stacked === stacked
      ? previous
      : paginateDevices(update.devices, localVersion, capacity, stacked)
  const { ordered, pinned, starts } = pagination
  const pages = starts.length
  const fields: Array<
    [label: string, width: number, read: (device: DeviceOverview) => string | number]
  > = []
  if (!stacked) fields.push(["ID", 8, (d) => d.id.slice(0, 8)], ["State", 7, (d) => d.status])
  // The relay allows at most 100 unfinished tasks per worker across these four states.
  fields.push(
    [narrow ? "Q" : "Queue", narrow ? 3 : 5, (d) => d.queued],
    [narrow ? "Act" : "Active", narrow ? 3 : 6, (d) => d.active],
    [narrow ? "In" : "Input", narrow ? 3 : 5, (d) => d.needsInput],
    [narrow ? "Cxl" : "Cancel", narrow ? 3 : 6, (d) => d.cancelling],
  )
  if (showAge) fields.push(["Oldest", 6, (d) => age(d.oldestQueuedAt, update.updatedAt)])
  if (showVersion)
    fields.push(["Version", 10, (d) => `${d.version === localVersion ? "" : "*"}${d.version}`])
  const fixedWidth = fields.reduce((sum, [, width]) => sum + width + 1, 0)
  const nameWidth = Math.max(narrow ? 1 : 8, Math.min(19, columns - fixedWidth))
  const row = (device?: DeviceOverview) => {
    let text = cell(device?.name ?? "Device", nameWidth)
    for (const [label, width, read] of fields)
      text += " " + cell(device ? read(device) : label, width)
    text = text.trimEnd()
    return columns < fixedWidth + nameWidth ? line(text) : text
  }
  const time = new Date(update.updatedAt).toISOString()
  const title = `Cohall devices | ${time} | Ctrl-C to exit`
  const shortTitle = title.length > columns
  const header = compact
    ? []
    : [line(shortTitle ? `Cohall devices ${time.slice(11, 19)}Z` : title), ""]
  if (ordered.length === 0) header.push(line("No devices visible."))
  else if (rows >= 4) header.push(row())
  const addDevice = (lines: string[], device: DeviceOverview) => {
    lines.push(row(device))
    if (capacity <= 1 || columns <= 2) return
    if (stacked)
      lines.push(line(`  ${device.id.slice(0, 8)} ${device.status}  ${device.description ?? ""}`))
    else if (device.description)
      lines.push(`  ${cell(device.description, Math.min(76, columns - 2)).trimEnd()}`)
  }
  for (const device of ordered.slice(0, pinned)) addDevice(header, device)
  return {
    pages,
    pagination,
    render(requested = 0) {
      const page = Math.max(0, Math.min(requested, pages - 1))
      const lines = [...header]
      for (const device of ordered.slice(starts[page], starts[page + 1])) addDevice(lines, device)
      if (pages > 1 && rows >= 3) {
        const controls = narrow ? "n/p q quit" : "n next  p previous  q quit"
        const hint = interactive
          ? controls
          : narrow
            ? "Pipe for all"
            : "Pipe output to see all devices"
        const pageInfo = `Page ${page + 1}/${pages} | ${hint}`
        const pinnedInfo = ` | ${pinned} pinned`
        const showPinned = pinned > 0 && pageInfo.length + pinnedInfo.length <= columns
        lines.push(line(showPinned ? pageInfo + pinnedInfo : pageInfo))
      } else if (!compact) lines.push(shortTitle ? line("Ctrl-C to exit") : "")
      if (!compact) {
        let help = narrow ? "In = input  Cxl = cancel" : "Input: waiting for an answer."
        if (showAge) help += " Oldest: queued wait."
        if (showVersion) help += ` * differs from CLI ${localVersion}.`
        lines.push(line(help))
      }
      return { text: frame(lines), page }
    },
  }
}

export const watchDevices = Effect.fn("Cohall.watchDevices")(function* (
  client: Pick<RelayClient, "deviceOverview">,
  intervalSeconds: number,
  onUpdate: (update: DeviceWatchUpdate) => void,
) {
  yield* client.deviceOverview("watch").pipe(
    Effect.matchEffect({
      onSuccess: (devices) => Effect.sync(() => onUpdate({ devices, updatedAt: Date.now() })),
      onFailure: (cause) =>
        Effect.sync(() => onUpdate({ error: cause.message })).pipe(
          Effect.andThen(
            cause instanceof RelayDecodeError ||
              (cause instanceof RelayRequestError &&
                cause.status !== undefined &&
                [401, 403, 404].includes(cause.status))
              ? Effect.fail(cause)
              : Effect.void,
          ),
        ),
    }),
    Effect.repeat(Schedule.spaced(intervalSeconds * 1000)),
  )
})

export const runDeviceWatch = async (
  client: Pick<RelayClient, "deviceOverview">,
  interval: number,
  localVersion: string,
) => {
  const { stdin, stdout } = process
  const controller = new AbortController()
  const stop = () => controller.abort()
  const wasRaw = stdin.isRaw
  const wasFlowing = stdin.readableFlowing === true
  let listening = false
  let needsNewline = false
  let latest: DeviceWatchUpdate | undefined
  let page = 0
  let view: ReturnType<typeof layoutDeviceWatch> | undefined

  const keyPress = (_text: string, key: Key) => {
    if (key.ctrl && (key.name === "c" || key.name === "d")) return stop()
    if (key.ctrl && key.name === "z" && process.platform !== "win32") {
      stdin.setRawMode(wasRaw)
      // Suspend the foreground job, including wrappers such as npx.
      process.kill(0, "SIGTSTP")
      stdin.setRawMode(true)
      return
    }
    if (key.ctrl || key.meta) return
    if (key.name === "q") return stop()
    if (!view || view.pages < 2) return
    if (key.name === "home") page = 0
    else if (key.name === "end") page = view.pages - 1
    else if (["n", "right", "pagedown"].includes(key.name ?? "") && page + 1 < view.pages) page++
    else if (["p", "left", "pageup"].includes(key.name ?? "") && page > 0) page--
    else return
    draw()
  }
  const layout = () => {
    if (!latest) return
    view = layoutDeviceWatch(
      latest,
      localVersion,
      {
        columns: stdout.columns || 80,
        rows: stdout.rows || Infinity,
        interactive: stdin.isTTY === true,
      },
      view?.pagination,
    )
    if (view.pages > 1 && stdin.isTTY && !listening) {
      emitKeypressEvents(stdin)
      stdin.setRawMode(true)
      listening = true
      stdin.on("keypress", keyPress)
    }
    draw()
  }
  const draw = () => {
    if (!view) return
    const frame = view.render(page)
    page = frame.page
    needsNewline = !frame.text.endsWith("\n")
    stdout.write(`\u001b[H\u001b[2J${frame.text}`)
  }
  const resume = () => {
    // The shell received any resizes while we were suspended. Refresh Node's cached size.
    const { columns, rows } = stdout
    process.emit("SIGWINCH", "SIGWINCH")
    if (columns === stdout.columns && rows === stdout.rows) draw()
  }
  process.on("SIGINT", stop)
  process.on("SIGTERM", stop)
  if (process.platform !== "win32") process.on("SIGCONT", resume)
  stdout.on("resize", layout)
  try {
    await Effect.runPromise(
      watchDevices(client, interval, (update) => {
        latest = update
        layout()
      }),
      { signal: controller.signal },
    ).catch((cause: unknown) => {
      if (!controller.signal.aborted) throw cause
    })
  } finally {
    if (needsNewline) stdout.write("\n")
    stdout.off("resize", layout)
    process.off("SIGINT", stop)
    process.off("SIGTERM", stop)
    if (process.platform !== "win32") process.off("SIGCONT", resume)
    if (listening) {
      stdin.off("keypress", keyPress)
      stdin.setRawMode(wasRaw)
      if (!wasFlowing) stdin.pause()
    }
  }
}
