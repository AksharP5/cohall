import { RelayClient, RelayDecodeError, RelayRequestError, transport } from "@cohall/client"
import { DeviceOverview, makeDeviceId, Timestamp } from "@cohall/protocol"
import { Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"
import { createServer } from "node:http"
import { expect, it, vi } from "vitest"
import { layoutDeviceWatch, watchDevices, type DeviceWatchUpdate } from "./device-watch.ts"

const time = Date.parse("2026-10-08T00:10:00Z")
const device = DeviceOverview.make({
  id: makeDeviceId(),
  name: "healthy worker",
  status: "online",
  version: "0.12.0",
  lastSeenAt: Timestamp.make("2026-10-08T00:09:00Z"),
  queued: 0,
  active: 0,
  needsInput: 0,
  cancelling: 0,
})

it("puts stranded work and unanswered questions first and escapes terminal control characters", () => {
  const devices = [
    device,
    { ...device, name: "old version", version: "0.11.3" },
    { ...device, name: "needs an answer", needsInput: 1 },
    {
      ...device,
      name: "offline queue",
      status: "offline" as const,
      queued: 2,
      oldestQueuedAt: Timestamp.make("2026-10-08T00:00:00Z"),
      description: "iOS\u001b[2J\nworker",
    },
  ]
  const { text: output } = layoutDeviceWatch({ devices, updatedAt: time }, "0.12.0").render()
  expect(output.indexOf("offline queue")).toBeLessThan(output.indexOf("needs an answer"))
  expect(output.indexOf("needs an answer")).toBeLessThan(output.indexOf("old version"))
  expect(output.indexOf("old version")).toBeLessThan(output.indexOf("healthy worker"))
  expect(output).toContain("10m")
  expect(output).toContain("*0.11.3")
  expect(output).not.toContain("\u001b")
  expect(output).toContain("iOS [2J worker")
})

it("fits the empty client view in a narrow terminal", () => {
  const view = layoutDeviceWatch({ devices: [], updatedAt: time }, "0.12.0", { columns: 24 })
  expect(view.render().text).toContain("No devices visible.")
})

it("keeps the refresh error visible on a short terminal without losing the current page", () => {
  const update = {
    error: "Connection refused\nCheck your relay settings and make sure the relay is running.",
  }
  const { text, page } = layoutDeviceWatch(update, "0.12.0", { columns: 24, rows: 4 }).render(2)
  expect(page).toBe(2)
  expect(text).toContain("Unable to refresh")
  expect(text).toContain("Connection refused")
  expect(text).toMatch(/Check\s+your relay/)
  const lines = text.split("\n")
  expect(lines.length).toBeLessThanOrEqual(4)
  for (const line of lines) expect(line.length).toBeLessThanOrEqual(24)
})

it("refreshes on its cadence, recovers from a network error, and stops when interrupted", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      let calls = 0
      const updates: Array<DeviceWatchUpdate> = []
      const client = {
        deviceOverview: () =>
          Effect.suspend(() => {
            calls++
            return calls === 2
              ? Effect.fail(new RelayRequestError({ operation: "test", message: "Disconnected" }))
              : Effect.succeed([device])
          }),
      }
      const fiber = yield* watchDevices(client, 5, (update) => updates.push(update)).pipe(
        Effect.forkChild,
      )
      yield* TestClock.adjust("0 seconds")
      expect(calls).toBe(1)
      yield* TestClock.adjust("4 seconds")
      expect(calls).toBe(1)
      yield* TestClock.adjust("1 second")
      expect(updates[1]).toEqual({ error: "Disconnected" })
      yield* TestClock.adjust("5 seconds")
      expect(updates[2]).toMatchObject({ devices: [device] })
      yield* Fiber.interrupt(fiber)
      yield* TestClock.adjust("10 seconds")
      expect(calls).toBe(3)
    }).pipe(Effect.provide(TestClock.layer())),
  )
})

it("keeps identically named devices distinguishable", () => {
  const devices = [
    { ...device, id: makeDeviceId(), name: "production mac for iOS builds" },
    { ...device, id: makeDeviceId(), name: "production mac for iOS builds" },
  ]
  const { text: output } = layoutDeviceWatch({ devices, updatedAt: time }, "0.12.0").render()
  for (const target of devices) expect(output).toContain(target.id.slice(0, 8))
})

it("keeps all four job counts and the worker ID visible in small panes", () => {
  const stranded = {
    ...device,
    name: "build",
    description: "Android builds",
    status: "offline" as const,
    queued: 92,
    active: 3,
    needsInput: 4,
    cancelling: 1,
  }
  const others = Array.from({ length: 8 }, () => ({ ...device, id: makeDeviceId() }))
  const update = { devices: [...others, stranded], updatedAt: time }
  for (const [columns, rows] of [
    [24, 12],
    [39, 6],
    [40, 12],
    [50, 12],
    [51, 12],
    [80, 7],
    [80, 9],
  ] as const) {
    const view = layoutDeviceWatch(update, "0.12.0", { columns, rows })
    const seen = new Set<string>()
    for (let page = 0; page < view.pages; page++) {
      const { text } = view.render(page)
      expect(text).toMatch(/build.*92 +3 +4 +1/)
      expect(text).toContain(stranded.id.slice(0, 8))
      expect(text).toContain("offline")
      const lines = text.split("\n")
      expect(lines.length).toBeLessThanOrEqual(rows)
      for (const line of lines) expect(line.length).toBeLessThanOrEqual(columns)
      for (const worker of others) if (text.includes(worker.id.slice(0, 8))) seen.add(worker.id)
    }
    expect(seen.size).toBe(others.length)
  }
})

it("fits a full queue in the short columns and a mismatched version at 67 columns", () => {
  const devices = [{ ...device, version: "0.15.11", queued: 100 }]
  const update = { devices, updatedAt: time }
  const small = layoutDeviceWatch(update, "0.16.10", { columns: 24 }).render()
  expect(small.text).toMatch(/100 +0 +0 +0/)
  const wider = layoutDeviceWatch(update, "0.16.10", { columns: 67 }).render()
  expect(wider.text).toContain("Version\n")
  expect(wider.text).toContain("*0.15.11\n")
})

it("keeps IDs aligned after wide or combining characters without splitting a name", () => {
  const devices = [
    { ...device, name: "Cafe\u0301" },
    { ...device, name: "工程团队共享工作站西区三楼", description: "界".repeat(39) },
    { ...device, name: "123456789012345678e\u0301" },
  ]
  const { text: output } = layoutDeviceWatch({ devices, updatedAt: time }, "0.12.0").render()
  const id = device.id.slice(0, 8)
  expect(output).toContain(`Cafe\u0301                ${id}`)
  expect(output).toContain(`工程团队共享工作站~ ${id}`)
  expect(output).toContain(`123456789012345678e\u0301 ${id}`)
  expect(output).toContain(`  ${"界".repeat(37)}~\n`)
})

it("keeps stranded work and unanswered questions on screen when paging and resizing", () => {
  const devices = [
    { ...device, name: "offline queue", status: "offline" as const, queued: 1 },
    { ...device, name: "question", needsInput: 1, description: "Check the inbox" },
    ...Array.from({ length: 27 }, (_, i) => ({ ...device, name: `worker-${i + 10}` })),
  ]
  const update = { devices, updatedAt: time }
  const watch = layoutDeviceWatch(update, "0.12.0", { rows: 24 })
  const first = watch.render()
  const second = watch.render(1)
  for (const { text } of [first, second]) {
    expect(text.split("\n").length).toBeLessThanOrEqual(24)
    expect(text).toContain("offline queue")
    expect(text).toContain("question")
    expect(text).toContain("Check the inbox")
  }
  expect(second.text).toContain("Page 2/2")
  expect(watch.render(0)).toEqual(first)
  expect((first.text + second.text).match(/worker-\d+/g)).toEqual(
    devices.slice(2).map((worker) => worker.name),
  )
  const expanded = layoutDeviceWatch(update, "0.12.0", { rows: 40 }, watch.pagination).render(1)
  expect(expanded.page).toBe(0)
  expect(expanded.text).not.toContain("Page ")
  expect(expanded.text.match(/worker-\d+/g)).toHaveLength(27)
})

it("updates queue ages on unchanged pages and drops old rows when the list changes", () => {
  const waiting = {
    ...device,
    name: "waiting",
    status: "offline" as const,
    queued: 1,
    oldestQueuedAt: Timestamp.make("2026-10-08T00:09:01Z"),
  }
  const devices = [
    waiting,
    ...Array.from({ length: 4 }, (_, i) => ({ ...device, name: `idle-${i}` })),
  ]
  const size = { rows: 10 }
  const first = layoutDeviceWatch({ devices, updatedAt: time }, "0.12.0", size)
  expect(first.render(1).text).toMatch(/waiting .*59s/)

  const next = layoutDeviceWatch(
    { devices, updatedAt: time + 1000 },
    "0.12.0",
    size,
    first.pagination,
  )
  const second = next.render(1)
  expect(second.page).toBe(1)
  expect(second.text).toContain("00:10:01")
  expect(second.text).toMatch(/waiting .*1m/)

  const changed = layoutDeviceWatch(
    { devices: [device], updatedAt: time + 2000 },
    "0.12.0",
    size,
    next.pagination,
  ).render(1)
  expect(changed.page).toBe(0)
  expect(changed.text).toContain(device.name)
  expect(changed.text).not.toMatch(/^waiting /m)
})

it("shows connected queues and running tasks before idle workers without pinning them", () => {
  const devices = [
    ...Array.from({ length: 27 }, (_, i) => ({ ...device, name: `idle-${i}` })),
    { ...device, name: "old version", version: "0.11.3" },
    { ...device, name: "running", status: "busy" as const, active: 1 },
    { ...device, name: "waiting", status: "busy" as const, active: 1, queued: 1 },
  ]
  const view = layoutDeviceWatch({ devices, updatedAt: time }, "0.12.0", { columns: 80, rows: 24 })
  expect(view.render().text.match(/^(waiting|running|old version|idle-0)\b/gm)).toEqual([
    "waiting",
    "running",
    "old version",
    "idle-0",
  ])
  expect(view.render(1).text).not.toMatch(/^(waiting|running)\b/m)
})

it("lets the user reach every worker even when a screen is full of urgent work", () => {
  const devices = Array.from({ length: 6 }, (_, i) => ({
    ...device,
    name: `worker-${i}`,
    needsInput: 1,
    description: `project-${i}`,
  }))
  const update = { devices, updatedAt: time }
  const seen = new Set<string>()
  const watch = layoutDeviceWatch(update, "0.12.0", { rows: 11 })
  for (let page = 0; page < watch.pages; page++) {
    const frame = watch.render(page)
    expect(frame.text.split("\n").length).toBeLessThanOrEqual(11)
    for (const worker of devices) {
      if (!frame.text.includes(worker.name)) continue
      expect(frame.text).toContain(worker.description)
      seen.add(worker.name)
    }
  }
  expect([...seen]).toEqual(devices.map((worker) => worker.name))
})

it("refreshes again after the relay connection closes during a response body", async () => {
  let requests = 0
  let disconnect: (() => void) | undefined
  const server = createServer((_request, response) => {
    response.setHeader("content-type", "application/json")
    if (++requests === 1) {
      response.write("[")
      disconnect = () => response.destroy()
      return
    }
    response.end(JSON.stringify([device]))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const originalSend = transport.send
  const fetch = vi.spyOn(transport, "send").mockImplementation(async (...arguments_) => {
    const response = await originalSend(...arguments_)
    // Close only after the client receives headers, so this exercises body reading.
    disconnect?.()
    disconnect = undefined
    return response
  })
  const controller = new AbortController()
  const updates: Array<DeviceWatchUpdate> = []
  try {
    const address = server.address()
    if (address === null || typeof address === "string") throw new Error("Missing test port")
    const client = RelayClient.make({
      baseUrl: `http://127.0.0.1:${address.port}`,
      token: "test",
    })
    await Effect.runPromise(
      watchDevices(client, 0.01, (update) => {
        updates.push(update)
        if ("devices" in update) controller.abort()
      }).pipe(Effect.timeout("2 seconds")),
      { signal: controller.signal },
    ).catch(() => undefined)
    expect(updates).toEqual([
      { error: expect.stringContaining("terminated") },
      { devices: [device], updatedAt: expect.any(Number) },
    ])
    expect(requests).toBe(2)
  } finally {
    controller.abort()
    fetch.mockRestore()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

it.each([
  new RelayRequestError({ operation: "test", message: "Unauthorized", status: 401 }),
  new RelayRequestError({ operation: "test", message: "Update relay", status: 404 }),
  new RelayDecodeError({ operation: "test", message: "Invalid response" }),
])("reports a permanent failure and stops instead of repeatedly requesting it", async (error) => {
  const updates: Array<DeviceWatchUpdate> = []
  await expect(
    Effect.runPromise(
      watchDevices({ deviceOverview: () => Effect.fail(error) }, 5, (update) =>
        updates.push(update),
      ),
    ),
  ).rejects.toThrow(error.message)
  expect(updates).toEqual([{ error: error.message }])
})
