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
  if (device.version !== localVersion) return 3
  return 4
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

const pageOfDevices = (
  devices: ReadonlyArray<DeviceOverview>,
  version: string,
  capacity: number,
  requested: number,
) => {
  const ordered = [...devices].sort(
    (left, right) =>
      attention(left, version) - attention(right, version) ||
      left.name.localeCompare(right.name) ||
      left.id.localeCompare(right.id),
  )
  const lines = (device: DeviceOverview) => (capacity > 1 && device.description ? 2 : 1)

  // Reserve enough space for the next worker and its description, even if every
  // worker needs attention. Descriptions stay on the same page as their worker.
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
  const page = Math.max(0, Math.min(requested, starts.length - 1))
  return {
    visible: ordered.slice(0, pinned).concat(ordered.slice(starts[page], starts[page + 1])),
    pinned,
    page,
    pages: starts.length,
  }
}

export const renderDeviceWatch = (
  update: DeviceWatchUpdate,
  localVersion: string,
  { columns = 80, rows = Infinity, page: requested = 0, interactive = true } = {},
) => {
  const line = (text: string) => cell(text, Math.min(columns, 160)).trimEnd()
  if ("error" in update) {
    return {
      text: `Cohall devices\n\nUnable to refresh: ${cell(update.error, 160).trimEnd()}\n`,
      page: requested,
      pages: 1,
    }
  }

  const compact = rows < 7
  const capacity = Math.max(1, rows - (compact ? 3 : 6))
  const { visible, pinned, page, pages } = pageOfDevices(
    update.devices,
    localVersion,
    capacity,
    requested,
  )
  const otherWidths = [8, 7, 5, 6, 5, 6, 6, 10]
  const fixedWidth = otherWidths.reduce((sum, width) => sum + width + 1, 0)
  const nameWidth = Math.max(8, Math.min(19, columns - fixedWidth))
  const widths = [nameWidth, ...otherWidths]
  const row = (values: ReadonlyArray<string | number>) => {
    const text = values
      .map((value, index) => cell(value, widths[index] ?? 10))
      .join(" ")
      .trimEnd()
    return columns < fixedWidth + nameWidth ? line(text) : text
  }
  const lines = compact
    ? []
    : [line(`Cohall devices | ${new Date(update.updatedAt).toISOString()} | Ctrl-C to exit`), ""]
  if (visible.length === 0) lines.push(line("No devices are registered."))
  else if (rows >= 4)
    lines.push(
      row(["Device", "ID", "State", "Queue", "Active", "Input", "Cancel", "Oldest", "Version"]),
    )
  for (const device of visible) {
    lines.push(
      row([
        device.name,
        device.id.slice(0, 8),
        device.status,
        device.queued,
        device.active,
        device.needsInput,
        device.cancelling,
        age(device.oldestQueuedAt, update.updatedAt),
        `${device.version === localVersion ? "" : "*"}${device.version}`,
      ]),
    )
    if (device.description && capacity > 1 && columns > 2)
      lines.push(`  ${cell(device.description, Math.min(76, columns - 2)).trimEnd()}`)
  }
  if (pages > 1 && rows >= 3) {
    const controls = interactive ? "n next  p previous  q quit" : "Pipe output to see all devices"
    lines.push(
      line(`Page ${page + 1}/${pages} | ${controls}${pinned ? ` | ${pinned} pinned` : ""}`),
    )
  } else if (!compact) lines.push("")
  if (!compact)
    lines.push(
      line(
        `Input: waiting for an answer. Oldest: queued wait. * differs from CLI ${localVersion}.`,
      ),
    )
  return { text: lines.join("\n") + "\n", page, pages }
}

export const watchDevices = Effect.fn("Cohall.watchDevices")(function* (
  client: Pick<RelayClient, "deviceOverview">,
  intervalSeconds: number,
  onUpdate: (update: DeviceWatchUpdate) => void,
) {
  yield* client.deviceOverview().pipe(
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
  let latest: DeviceWatchUpdate | undefined
  let page = 0
  let pages = 1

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
    if (pages < 2) return
    if (key.name === "home") page = 0
    else if (key.name === "end") page = pages - 1
    else if (["n", "right", "pagedown"].includes(key.name ?? "") && page + 1 < pages) page++
    else if (["p", "left", "pageup"].includes(key.name ?? "") && page > 0) page--
    else return
    draw()
  }
  const draw = () => {
    if (!latest) return
    const frame = renderDeviceWatch(latest, localVersion, {
      columns: stdout.columns || 80,
      rows: stdout.rows || Infinity,
      interactive: stdin.isTTY === true,
      page,
    })
    page = frame.page
    pages = frame.pages
    if (pages > 1 && stdin.isTTY && !listening) {
      emitKeypressEvents(stdin)
      stdin.setRawMode(true)
      listening = true
      stdin.on("keypress", keyPress)
    }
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
  stdout.on("resize", draw)
  try {
    await Effect.runPromise(
      watchDevices(client, interval, (update) => {
        latest = update
        draw()
      }),
      { signal: controller.signal },
    ).catch((cause: unknown) => {
      if (!controller.signal.aborted) throw cause
    })
  } finally {
    stdout.off("resize", draw)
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
