import { openTestRelay, testDevice } from "./test-fixtures.ts"
import {
  AttachmentName,
  BotId,
  decodeCreateTaskInput,
  defaultDevicePageSize,
  Device,
  makeTaskId,
  makeThreadId,
  noVisibleDevicesError,
  type Task,
  Timestamp,
} from "@cohall/protocol"
import * as fc from "fast-check"
import { Effect, ManagedRuntime } from "effect"
import { expect, it, onTestFinished, vi } from "vitest"
import { Database } from "./database.ts"
import { resolveDelegation } from "./main.ts"
import { RelayStore } from "./store.ts"

const botId = BotId.make("research-bot")
const otherBotId = BotId.make("engineering-bot")
const device = (name: string) =>
  testDevice({
    name,
    hostname: `${name}.local`,
    providers: ["codex", "grok-bot"],
    bots: [
      { id: botId, name: "Research" },
      { id: otherBotId, name: "Engineering" },
    ],
  })

it("checks a named worker's capabilities without loading unrelated rosters or workspaces", () => {
  const { store } = openTestRelay()
  const worker = Device.make({
    ...device("studio"),
    workspaces: [{ path: "/work", label: "Projects" }],
    capabilities: [{ id: "task-deadlines", label: "Deadlines" }],
  })
  Effect.runSync(store.upsertDevice(worker))
  const target = Effect.runSync(store.findRoutingDevice(worker.id))
  expect(target?.capabilities).toEqual(worker.capabilities)
  expect(target?.workspaces).toEqual([])
  expect(target?.bots).toBeUndefined()
  expect(Effect.runSync(store.findRoutingDevice(worker.id, botId))?.bots).toEqual(worker.bots)
})

it("keeps bot discovery and routing in sync across roster changes and gateway outages", () => {
  const { runtime, store } = openTestRelay()
  const worker = device("studio")
  const input = { prompt: "Inspect", botId, targetDeviceId: worker.id }
  const targets = (target: string) =>
    Effect.runSync(store.listDevicePage(undefined, "targets", { target })).devices[0]
  Effect.runSync(store.upsertDevice(worker))
  expect(targets("studio/research")).toMatchObject({ bots: [{ id: botId }] })
  expect(runtime.runSync(resolveDelegation(input)).targetDeviceId).toBe(worker.id)

  const replacement = { id: otherBotId, name: "Design" }
  Effect.runSync(store.heartbeat(worker.id, "busy", [replacement]))
  expect(runtime.runSync(Effect.flip(resolveDelegation(input)))).toMatchObject({ status: 404 })
  expect(targets("studio/research")).toMatchObject({ status: "busy", bots: [] })
  expect(targets("DESIGN")).toMatchObject({ bots: [replacement] })

  Effect.runSync(store.heartbeat(worker.id, "online", [], true))
  expect(
    runtime.runSync(resolveDelegation({ prompt: "Design", botId: otherBotId })).targetDeviceId,
  ).toBe(worker.id)
  expect(targets(otherBotId)).toMatchObject({
    status: "online",
    bots: [replacement],
    botsUnavailable: true,
  })
  Effect.runSync(store.upsertDevice(worker))
  expect(targets("design")).toMatchObject({ bots: [] })
  expect(targets("research")).not.toHaveProperty("botsUnavailable")
})

it("matches capability hints in the prompt and context across candidates", () => {
  const { runtime, store } = openTestRelay()
  const browser = testDevice({
    name: "b-web",
    capabilities: [{ id: "browser-session", label: "Browser" }],
  })
  const mac = testDevice({ name: "c-mac", capabilities: [{ id: "xcode", label: "Xcode" }] })
  for (const worker of [device("a-default"), browser, mac])
    Effect.runSync(store.upsertDevice(worker))
  expect(runtime.runSync(resolveDelegation({ prompt: "Open CHROME" })).targetDeviceId).toBe(
    browser.id,
  )
  expect(
    runtime.runSync(resolveDelegation({ prompt: "Check the browser", context: "For an iOS app" }))
      .targetDeviceId,
  ).toBe(mac.id)
})

it("uses prompt hints among connected workers before queuing on a sleeping one", () => {
  const { runtime, store } = openTestRelay()
  const builder = testDevice({ name: "builder" })
  const studio = testDevice({
    name: "studio",
    capabilities: [
      { id: "xcode", label: "Xcode" },
      { id: "browser-session", label: "Browser" },
    ],
  })
  const input = { prompt: "Why does the iOS browser test fail?" }
  Effect.runSync(store.upsertDevice(builder))
  expect(runtime.runSync(resolveDelegation(input)).targetDeviceId).toBe(builder.id)
  Effect.runSync(store.upsertDevice(studio))
  expect(runtime.runSync(resolveDelegation(input)).targetDeviceId).toBe(studio.id)

  Effect.runSync(store.upsertDevice({ ...studio, status: "offline" }))
  expect(runtime.runSync(resolveDelegation(input)).targetDeviceId).toBe(builder.id)
  expect(
    runtime.runSync(resolveDelegation({ ...input, targetDeviceId: studio.id })).targetDeviceId,
  ).toBe(studio.id)

  Effect.runSync(store.heartbeat(studio.id, "busy", []))
  expect(runtime.runSync(resolveDelegation(input)).targetDeviceId).toBe(studio.id)
})

it("prefers the worker that was connected until the relay restarted over one long offline", () => {
  const { runtime, store } = openTestRelay()
  const laptop = testDevice({ name: "a-laptop", status: "offline" })
  const server = testDevice({ name: "b-server" })
  Effect.runSync(
    store.upsertDevice({ ...laptop, lastSeenAt: Timestamp.make("2026-01-01T00:00:00.000Z") }),
  )
  Effect.runSync(
    store.upsertDevice({ ...server, lastSeenAt: Timestamp.make("2026-01-05T00:00:00.000Z") }),
  )
  Effect.runSync(store.recover())
  expect(runtime.runSync(resolveDelegation({ prompt: "hi" })).targetDeviceId).toBe(server.id)
  Effect.runSync(store.upsertDevice({ ...laptop, status: "online" }))
  Effect.runSync(store.upsertDevice(server))
  expect(runtime.runSync(resolveDelegation({ prompt: "hi" })).targetDeviceId).toBe(laptop.id)
})

it.each([
  { platform: "windows", root: "C:\\dev", workspace: "C:\\dev\\project", matches: true },
  { platform: "windows", root: "C:\\Dev\\", workspace: "c:/dev/project", matches: true },
  { platform: "linux", root: "/", workspace: "/dev/project", matches: true },
  { platform: "linux", root: "/dev/", workspace: "/dev/project", matches: true },
  { platform: "darwin", root: "/tmp/../work//app", workspace: "/work/app/.", matches: true },
  { platform: "linux", root: "dev", workspace: "/dev/project", matches: false },
  { platform: "linux", root: "/dev", workspace: "project", matches: false },
  { platform: "linux", root: "/dev", workspace: "/dev/..cache", matches: true },
  { platform: "linux", root: "/dev", workspace: "/dev/../other", matches: false },
  { platform: "windows", root: "C:\\dev", workspace: "D:\\dev\\project", matches: false },
  { platform: "linux", root: "/", workspace: "C:\\dev\\project", matches: false },
] as const)("routes $workspace against $platform workspace root $root", async (test) => {
  const { runtime, store } = openTestRelay()
  const fallback = device("a-default")
  const matching = Device.make({
    ...device("b-workspace"),
    platform: test.platform,
    workspaces: [{ path: test.root, label: "Workspace" }],
  })
  await Effect.runPromise(store.upsertDevice(fallback))
  await Effect.runPromise(store.upsertDevice(matching))
  const route = runtime.runPromise(
    resolveDelegation({ prompt: "Inspect the project", workspace: test.workspace }),
  )
  if (test.matches) await expect(route).resolves.toMatchObject({ targetDeviceId: matching.id })
  else
    await expect(route).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("workspace"),
    })
})

it("ranks the entire fleet when more than a page of workers share a root", () => {
  const { runtime, store } = openTestRelay()
  const workspaces = [{ path: "/work", label: "Projects" }]
  for (let i = 0; i < defaultDevicePageSize("targets"); i++)
    Effect.runSync(store.upsertDevice(testDevice({ name: `build-${i}`, workspaces })))
  const mac = testDevice({
    name: "mac",
    workspaces,
    capabilities: [{ id: "xcode", label: "Xcode" }],
  })
  Effect.runSync(store.upsertDevice(mac))
  const input = { prompt: "Run Xcode", workspace: "/work/app" }
  expect(runtime.runSync(resolveDelegation(input)).targetDeviceId).toBe(mac.id)
})

it("queues for a sleeping workspace instead of sending work to an unrelated online worker", () => {
  const { runtime, store } = openTestRelay()
  const online = testDevice({ workspaces: [{ path: "/other", label: "Other" }] })
  const sleeping = testDevice({
    name: "asleep",
    status: "offline",
    workspaces: [{ path: "/work", label: "Work" }],
  })
  for (const worker of [online, sleeping]) Effect.runSync(store.upsertDevice(worker))
  const input = { prompt: "Inspect", workspace: "/work/repo" }
  expect(runtime.runSync(resolveDelegation(input)).targetDeviceId).toBe(sleeping.id)
  // Workers resolve local aliases and enforce their own canonical roots.
  expect(
    runtime.runSync(resolveDelegation({ ...input, targetDeviceId: online.id })).targetDeviceId,
  ).toBe(online.id)
})

const restrictedClient = (store: RelayStore.Interface, worker: Device) => {
  const run = Effect.runSync
  const pairing = run(
    store.createPairing({
      label: "CI",
      roles: ["client"],
      scope: { tasks: "own", targets: [worker.id] },
    }),
  )
  const client = run(store.exchangePairing(pairing.token)).credentials[0]?.session
  if (!client) throw new Error("Missing restricted client")
  return client
}

it("keeps tool preferences across a limited search, a disconnection and a reconnect", () => {
  const { runtime, store } = openTestRelay()
  const builder = testDevice({ name: "builder" })
  const studio = testDevice({
    name: "studio",
    capabilities: [{ id: "browser-session", label: "Browser" }],
  })
  for (const worker of [builder, studio]) Effect.runSync(store.upsertDevice(worker))
  const client = restrictedClient(store, builder)
  const input = { prompt: "Check in a browser" }
  const target = () => runtime.runSync(resolveDelegation(input)).targetDeviceId
  expect(runtime.runSync(resolveDelegation(input, undefined, client)).targetDeviceId).toBe(
    builder.id,
  )
  expect(target()).toBe(studio.id)

  Effect.runSync(store.markDeviceOffline(studio.id))
  expect(target()).toBe(builder.id)
  Effect.runSync(store.heartbeat(studio.id, "online"))
  expect(target()).toBe(studio.id)
})

it("finds a second root after registration without exposing it to a restricted client", () => {
  const { runtime, store } = openTestRelay()
  const run = Effect.runSync
  const input = { prompt: "Build", workspace: "/work/app" }
  const route = resolveDelegation(input)
  expect(runtime.runSync(Effect.flip(route)).message).toBe(noVisibleDevicesError)
  const other = testDevice({ workspaces: [{ path: "/other", label: "Other" }] })
  run(store.upsertDevice(other))
  const client = restrictedClient(store, other)
  const worker = testDevice({ workspaces: [...other.workspaces, { path: "/work", label: "Work" }] })
  run(store.upsertDevice(worker))
  expect(runtime.runSync(route).targetDeviceId).toBe(worker.id)
  expect(
    runtime.runSync(Effect.flip(resolveDelegation(input, undefined, client))).message,
  ).toContain("No worker advertises this workspace")
  run(store.upsertDevice({ ...worker, workspaces: other.workspaces }))
  expect(runtime.runSync(Effect.flip(route)).message).toContain(
    "No worker advertises this workspace",
  )
})

it("keeps tool preferences separate when providers run on different workers", () => {
  const { runtime, store } = openTestRelay()
  const codex = testDevice({ name: "codex" })
  const plain = testDevice({ name: "a-plain", providers: ["opencode"] })
  const mac = testDevice({
    name: "b-mac",
    providers: ["opencode"],
    capabilities: [{ id: "xcode", label: "Xcode" }],
  })
  for (const worker of [codex, plain, mac]) Effect.runSync(store.upsertDevice(worker))
  const input = { prompt: "Check the Xcode build" }
  expect(runtime.runSync(resolveDelegation(input)).targetDeviceId).toBe(codex.id)
  expect(
    runtime.runSync(resolveDelegation({ ...input, provider: "opencode" })).targetDeviceId,
  ).toBe(mac.id)
})

it("offers only visible coding providers without switching a new task away from Codex", () => {
  const { runtime, store } = openTestRelay()
  const studio = testDevice({
    providers: ["claude-code", "grok-bot"],
    workspaces: [{ path: "/work", label: "Project" }],
  })
  const other = testDevice({ name: "other", providers: ["opencode"] })
  const run = Effect.runSync
  for (const worker of [studio, other]) run(store.upsertDevice(worker))
  const client = restrictedClient(store, studio)
  const input = { prompt: "Inspect" }
  for (const request of [
    resolveDelegation({ ...input, targetDeviceId: studio.id }),
    resolveDelegation(input, undefined, client),
    resolveDelegation({ ...input, workspace: "/work/project" }),
  ]) {
    const error = runtime.runSync(Effect.flip(request))
    expect(error.status).toBe(409)
    expect(error.message).toContain("--provider claude-code")
    expect(error.message).not.toMatch(/opencode|--provider grok-bot/)
  }
  expect(
    runtime.runSync(resolveDelegation({ ...input, provider: "claude-code" })).targetDeviceId,
  ).toBe(studio.id)
})

it("checks bot ambiguity only among visible workers, even after a wider lookup", () => {
  const { store, runtime } = openTestRelay()
  const run = Effect.runSync
  const studio = Device.make({
    ...device("studio"),
    capabilities: [{ id: "bot-cancellation", label: "Bot cancellation" }],
  })
  const backup = device("backup")
  for (const worker of [studio, device("other"), backup]) run(store.upsertDevice(worker))
  run(store.markDeviceOffline(backup.id))
  const input = { prompt: "Inspect", botId }
  const roster = run(store.routingDevices(input, [studio.id, backup.id]))
  expect(roster).toMatchObject([
    { id: backup.id, bots: backup.bots },
    { id: studio.id, bots: studio.bots },
  ])
  const client = restrictedClient(store, studio)
  const expiresAt = Timestamp.make(new Date(Date.now() + 60_000).toISOString())
  for (const request of [input, { ...input, expiresAt }]) {
    expect(runtime.runSync(Effect.flip(resolveDelegation(request))).message).toContain(
      "more than one",
    )
    expect(runtime.runSync(resolveDelegation(request, undefined, client)).targetDeviceId).toBe(
      studio.id,
    )
  }
})

it("distinguishes a missing bot from an empty client scope without revealing other workers", () => {
  const { store, runtime } = openTestRelay()
  const run = Effect.runSync
  const worker = testDevice({ name: "京都", status: "offline" })
  run(store.upsertDevice(device("hidden")))
  run(store.upsertDevice(worker))
  const client = restrictedClient(store, worker)
  const error = () =>
    runtime.runSync(Effect.flip(resolveDelegation({ prompt: "Inspect", botId }, undefined, client)))
  expect(error()).toMatchObject({ status: 409, message: expect.stringContaining("advertises bot") })
  run(store.forgetDevice(worker.id))
  expect(error()).toMatchObject({ status: 409, message: noVisibleDevicesError })
})

it("matches escaped bot IDs beyond the cached rosters without treating a bot name as an ID", () => {
  const { store, runtime } = openTestRelay()
  const id = BotId.make('review/"design"\\notes')
  for (let i = 0; i < defaultDevicePageSize("targets"); i++)
    Effect.runSync(store.upsertDevice(device(`a-${i}`)))
  const host = testDevice({
    name: "z-host",
    providers: ["grok-bot"],
    bots: [{ id, name: "Design" }],
  })
  Effect.runSync(store.upsertDevice(host))
  Effect.runSync(store.upsertDevice({ ...device("z-other"), bots: [{ id: otherBotId, name: id }] }))
  const input = { prompt: "Review", botId: id }
  expect(runtime.runSync(resolveDelegation(input)).targetDeviceId).toBe(host.id)
})

it("explains when matching workers need file attachment support", async () => {
  const { runtime, store } = openTestRelay()
  await Effect.runPromise(store.upsertDevice(device("older-worker")))
  await expect(
    runtime.runPromise(
      resolveDelegation({
        prompt: "Inspect this file",
        attachments: [{ name: AttachmentName.make("report.txt"), data: "eA==" }],
      }),
    ),
  ).rejects.toMatchObject({
    status: 409,
    message: expect.stringContaining("supports file attachments"),
  })
})

it.each(["heartbeat", "assigned", "running", "cancelling"] as const)(
  "prefers an idle worker unless the %s worker holds the workspace",
  (state) => {
    const { runtime, store } = openTestRelay()
    const run = Effect.runSync
    const busy = Device.make({
      ...device("a-busy"),
      status: state === "heartbeat" ? "busy" : "online",
      workspaces: [{ path: "/work/app", label: "App" }],
    })
    const idle = device("b-idle")
    run(store.upsertDevice(busy))
    run(store.upsertDevice(idle))
    if (state !== "heartbeat") {
      const task = run(store.createDelegation({ prompt: "Existing work" }, busy.id, "owner"))
      const { work } = run(store.assignTask(task.id))
      if (state !== "assigned") run(store.acceptTask(task.id, busy.id, work.runId))
      if (state === "cancelling") run(store.requestCancellation(task.id))
    }
    expect(runtime.runSync(resolveDelegation({ prompt: "Summarize" })).targetDeviceId).toBe(idle.id)
    expect(
      runtime.runSync(resolveDelegation({ prompt: "Summarize", workspace: "/work/app/src" }))
        .targetDeviceId,
    ).toBe(busy.id)
  },
)

it.each(["idle", "busy"] as const)(
  "spreads work across tied %s workers without counting separate bot queues",
  (status) => {
    const { runtime, store } = openTestRelay()
    const run = Effect.runSync
    const first = device("a")
    const second = device("b")
    for (const worker of [first, second]) {
      run(store.upsertDevice(worker))
      if (status === "idle") continue
      const active = run(store.createDelegation({ prompt: "Long build" }, worker.id, "owner"))
      run(store.assignTask(active.id))
    }
    run(store.createDelegation({ prompt: "Research", botId }, second.id, "owner"))
    const targets = []
    for (const prompt of ["One", "Two", "Three", "Four"]) {
      const route = runtime.runSync(resolveDelegation({ prompt }))
      targets.push(route.targetDeviceId)
      run(store.createDelegation(route.input, route.targetDeviceId, "owner"))
    }
    expect(targets).toEqual([first.id, second.id, first.id, second.id])
  },
)

it("uses the sender's worker when the other queue is full, even if the sender is offline", () => {
  const { runtime, store } = openTestRelay()
  const run = Effect.runSync
  const available = device("a")
  const full = Device.make({ ...device("b"), capabilities: [{ id: "xcode", label: "Xcode" }] })
  for (const worker of [available, full]) run(store.upsertDevice({ ...worker, status: "busy" }))
  run(store.createDelegation({ prompt: "Next build" }, available.id, "owner"))
  for (let i = 0; i < 99; i++)
    run(store.createDelegation({ prompt: "Research", botId }, full.id, "owner"))
  const next = { prompt: "Test" }
  expect(runtime.runSync(resolveDelegation(next, available.id)).targetDeviceId).toBe(full.id)
  const build = resolveDelegation({ prompt: "Build an iOS app" })
  expect(runtime.runSync(build).targetDeviceId).toBe(full.id)
  const last = run(store.createDelegation({ prompt: "Last build" }, full.id, "owner"))
  expect(runtime.runSync(build).targetDeviceId).toBe(available.id)
  expect(runtime.runSync(resolveDelegation(next, available.id)).targetDeviceId).toBe(available.id)
  expect(
    runtime.runSync(resolveDelegation({ ...next, threadId: last.threadId }, available.id))
      .targetDeviceId,
  ).toBe(full.id)
  expect(runtime.runSync(resolveDelegation(next)).targetDeviceId).toBe(available.id)

  run(store.upsertDevice({ ...available, status: "offline" }))
  expect(runtime.runSync(resolveDelegation(next, available.id)).targetDeviceId).toBe(available.id)
  run(store.upsertDevice({ ...full, status: "offline" }))
  expect(runtime.runSync(resolveDelegation(next, available.id)).targetDeviceId).toBe(available.id)
  expect(runtime.runSync(build).targetDeviceId).toBe(available.id)
  run(store.requestCancellation(last.id))
  expect(runtime.runSync(build).targetDeviceId).toBe(full.id)
})

it("checks queue capacity when switching providers and offering another worker", () => {
  const { runtime, store } = openTestRelay()
  const run = Effect.runSync
  const providers = ["codex", "claude-code"] as const
  const full = testDevice({ name: "builder", status: "busy", providers })
  const other = testDevice({ name: "studio", status: "busy", providers })
  for (const worker of [full, other]) run(store.upsertDevice(worker))
  const first = run(store.createDelegation({ prompt: "Build" }, full.id, "owner"))
  for (let i = 0; i < 99; i++) run(store.createDelegation({ prompt: "Test" }, full.id, "owner"))

  const followUp = { prompt: "Review", threadId: first.threadId }
  expect(runtime.runSync(resolveDelegation(followUp, other.id)).targetDeviceId).toBe(full.id)
  const switchProvider = { ...followUp, provider: "claude-code" as const }
  expect(runtime.runSync(resolveDelegation(switchProvider, other.id)).targetDeviceId).toBe(other.id)
  run(store.upsertDevice({ ...other, status: "offline" }))
  const route = runtime.runSync(resolveDelegation(switchProvider, other.id))
  expect(route.targetDeviceId).toBe(other.id)
  run(store.createDelegation(route.input, route.targetDeviceId, "owner"))
  expect(runtime.runSync(resolveDelegation(followUp)).targetDeviceId).toBe(other.id)
})

it.each(["windows", "linux"] as const)(
  "uses %s path components across generated workspace roots",
  (platform) => {
    const { runtime, store } = openTestRelay()
    const fallback = device("a-default")
    const target = device("b-workspace")
    Effect.runSync(store.upsertDevice(fallback))
    const parts = fc.array(fc.constantFrom("Work", "Projects", "App", "repo-name", "A B"), {
      minLength: 1,
      maxLength: 5,
    })
    fc.assert(
      fc.property(parts, parts, (rootParts, children) => {
        const windows = platform === "windows"
        const root = (windows ? "C:/" : "/") + rootParts.join("/")
        const advertised = windows ? root.replaceAll("/", "\\").toUpperCase() : root
        Effect.runSync(
          store.upsertDevice({
            ...target,
            platform,
            workspaces: [{ path: advertised, label: "Repo" }],
          }),
        )
        const route = (workspace: string) => resolveDelegation({ prompt: "Inspect", workspace })
        expect(runtime.runSync(route(root)).targetDeviceId).toBe(target.id)
        expect(runtime.runSync(route(root + "/" + children.join("/"))).targetDeviceId).toBe(
          target.id,
        )
        expect(
          runtime.runSync(Effect.flip(route(root + "-other/" + children.join("/")))).status,
        ).toBe(409)
        expect(
          runtime.runSync(Effect.flip(route(root + "/../sibling/" + children.join("/")))).status,
        ).toBe(409)
      }),
      { seed: 205, numRuns: 36 },
    )
  },
)

it("keeps follow-ups on the thread's device even when the prompt suggests another worker", async () => {
  const { runtime, store } = openTestRelay()
  const other = testDevice({
    name: "a-other",
    capabilities: [
      { id: "browser-session", label: "Browser" },
      { id: "xcode", label: "Xcode" },
      { id: "task-attachments", label: "Files" },
    ],
    workspaces: [{ path: "/work", label: "Projects" }],
  })
  const original = testDevice({ name: "b-original", status: "busy" })
  await Effect.runPromise(store.upsertDevice(other))
  await Effect.runPromise(store.upsertDevice(original))
  const first = await Effect.runPromise(
    store.createDelegation({ prompt: "Find three ideas" }, original.id, "owner"),
  )
  const followUp = { prompt: "Check the second idea in the iOS browser", threadId: first.threadId }
  expect(await runtime.runPromise(resolveDelegation(followUp))).toMatchObject({
    targetDeviceId: original.id,
  })
  expect(
    await runtime.runPromise(resolveDelegation({ ...followUp, workspace: "/work/project" })),
  ).toMatchObject({ targetDeviceId: other.id })
  expect(
    await runtime.runPromise(
      resolveDelegation({
        ...followUp,
        attachments: [{ name: AttachmentName.make("report.txt"), data: "eA==" }],
      }),
    ),
  ).toMatchObject({ targetDeviceId: other.id })
  await Effect.runPromise(store.upsertDevice({ ...original, status: "offline" }))
  await expect(runtime.runPromise(resolveDelegation(followUp))).rejects.toMatchObject({
    status: 409,
    message: expect.stringContaining(`Pass --target ${original.id}`),
  })
  expect(
    await runtime.runPromise(resolveDelegation({ ...followUp, targetDeviceId: other.id })),
  ).toMatchObject({ targetDeviceId: other.id })
  // With no online alternative, the follow-up still waits for the thread's device.
  await Effect.runPromise(store.upsertDevice({ ...other, status: "offline" }))
  expect(await runtime.runPromise(resolveDelegation(followUp))).toMatchObject({
    targetDeviceId: original.id,
  })
  await Effect.runPromise(store.upsertDevice(other))
  await Effect.runPromise(
    store.upsertDevice({ ...original, status: "offline", providers: ["grok-bot"] }),
  )
  expect(await runtime.runPromise(resolveDelegation(followUp))).toMatchObject({
    targetDeviceId: other.id,
  })
})

it("keeps thread follow-ups on the thread's provider unless they name another", async () => {
  const { runtime, store } = openTestRelay()
  const worker = Device.make({ ...device("worker"), providers: ["codex", "opencode"] })
  await Effect.runPromise(store.upsertDevice(worker))
  const first = await Effect.runPromise(
    store.createDelegation(
      { prompt: "Find three ideas", provider: "opencode" },
      worker.id,
      "owner",
    ),
  )
  const followUp = { prompt: "Expand the second idea", threadId: first.threadId }
  // Decode as the relay does a request body, so a default added there cannot hide the thread's.
  const provider = async (input: object) =>
    (
      await runtime.runPromise(
        decodeCreateTaskInput(input).pipe(Effect.flatMap((decoded) => resolveDelegation(decoded))),
      )
    ).input.provider
  expect(await provider(followUp)).toBe("opencode")
  expect(await provider({ ...followUp, targetDeviceId: worker.id })).toBe("opencode")
  expect(await provider({ ...followUp, provider: "codex" })).toBe("codex")
})

it("sends a follow-up naming a provider to that provider's device in the thread", async () => {
  const { runtime, store } = openTestRelay()
  const providers = ["codex", "claude-code"] as const
  const codexDevice = Device.make({ ...device("a-codex"), providers })
  const claudeDevice = Device.make({ ...device("b-claude"), providers })
  await Effect.runPromise(store.upsertDevice(codexDevice))
  await Effect.runPromise(store.upsertDevice(claudeDevice))
  const first = await Effect.runPromise(
    store.createDelegation({ prompt: "Start", provider: "claude-code" }, claudeDevice.id, "owner"),
  )
  await Effect.runPromise(
    store.createDelegation(
      { prompt: "Check with Codex", provider: "codex", threadId: first.threadId },
      codexDevice.id,
      "owner",
    ),
  )
  const followUp = {
    prompt: "Continue",
    provider: "claude-code" as const,
    threadId: first.threadId,
  }
  expect(await runtime.runPromise(resolveDelegation(followUp))).toMatchObject({
    targetDeviceId: claudeDevice.id,
  })
  // The Codex device holds no Claude Code session, so its absence blocks nothing.
  await Effect.runPromise(store.upsertDevice({ ...codexDevice, status: "offline" }))
  expect(await runtime.runPromise(resolveDelegation(followUp))).toMatchObject({
    targetDeviceId: claudeDevice.id,
  })
})

it("routes child tasks away from their parent and inherits only that parent's thread", async () => {
  const { runtime, store } = openTestRelay()
  const source = device("a-source")
  const peer = device("b-peer")
  await Effect.runPromise(store.upsertDevice(source))
  await Effect.runPromise(store.upsertDevice(peer))
  const parent = await Effect.runPromise(
    store.createDelegation({ prompt: "Parent" }, source.id, "owner"),
  )
  await Effect.runPromise(store.assignTask(parent.id))
  await Effect.runPromise(store.acceptTask(parent.id, source.id))
  const input = { prompt: "Child", parentTaskId: parent.id }
  expect(await runtime.runPromise(resolveDelegation(input))).toEqual({
    input: { ...input, threadId: parent.threadId },
    targetDeviceId: peer.id,
  })
  await expect(
    runtime.runPromise(resolveDelegation({ ...input, targetDeviceId: source.id })),
  ).rejects.toMatchObject({ status: 409 })
  await expect(
    runtime.runPromise(resolveDelegation({ ...input, threadId: makeThreadId() })),
  ).rejects.toMatchObject({ status: 400 })
  await expect(
    runtime.runPromise(resolveDelegation({ ...input, parentTaskId: makeTaskId() })),
  ).rejects.toMatchObject({ status: 404 })
  await Effect.runPromise(store.finishTask(parent.id, source.id, "Done"))
  expect(
    await runtime.runPromise(resolveDelegation({ ...input, targetDeviceId: source.id })),
  ).toMatchObject({ targetDeviceId: source.id })
})

it("keeps completed ancestors for routing and cancellation until the last descendant stops", async () => {
  const runtime = ManagedRuntime.make(RelayStore.layer(":memory:", 1))
  try {
    const store = runtime.runSync(RelayStore.Service)
    const run = Effect.runSync
    const start = (name: string, parent?: Pick<Task, "id" | "threadId">) => {
      const target = device(name)
      run(store.upsertDevice(target))
      const task = run(
        store.createDelegation(
          {
            prompt: name,
            ...(parent && { threadId: parent.threadId, parentTaskId: parent.id }),
          },
          target.id,
          "owner",
        ),
      )
      const { work } = run(store.assignTask(task.id, { markDispatched: true }))
      return run(store.acceptTask(task.id, target.id, work.runId))
    }
    const root = start("root")
    const first = start("first", root)
    const second = start("second", first)
    const leaf = start("leaf", second)
    const sibling = start("sibling", root)
    for (const task of [first, second, sibling])
      run(store.finishTask(task.id, task.targetDeviceId, "Done", undefined, undefined, task.runId))

    const child = {
      prompt: "Follow up",
      parentTaskId: leaf.id,
      targetDeviceId: root.targetDeviceId,
    }
    expect(runtime.runSync(Effect.flip(resolveDelegation(child)))).toMatchObject({
      status: 409,
      message: expect.stringContaining("same worker slot"),
    })
    const followUp = { ...child, parentTaskId: second.id, targetDeviceId: first.targetDeviceId }
    expect(runtime.runSync(resolveDelegation(followUp)).targetDeviceId).toBe(first.targetDeviceId)
    run(store.requestCancellation(root.id))
    expect(run(store.getTask(leaf.id)).status).toBe("cancelling")
    expect(runtime.runSync(Effect.flip(resolveDelegation(followUp)))).toMatchObject({
      status: 409,
      message: expect.stringContaining("cancelled"),
    })
    run(store.acknowledgeCancellation(root.id, root.targetDeviceId, root.runId))
    expect(run(Effect.flip(store.getTask(sibling.id))).missingRecord).toBe("task")
    run(store.recover())
    expect(run(store.getTask(first.id)).status).toBe("completed")
    run(store.acknowledgeCancellation(leaf.id, leaf.targetDeviceId, leaf.runId))
    for (const task of [first, second])
      expect(run(Effect.flip(store.getTask(task.id))).missingRecord).toBe("task")
    expect(run(store.getTask(root.id)).status).toBe("cancelled")
    expect(run(store.getTask(leaf.id)).status).toBe("cancelled")
    const unrelated = start("unrelated")
    run(
      store.finishTask(
        unrelated.id,
        unrelated.targetDeviceId,
        "Done",
        undefined,
        undefined,
        unrelated.runId,
      ),
    )
    for (const task of [root, leaf])
      expect(run(Effect.flip(store.getTask(task.id))).missingRecord).toBe("task")
    expect(run(Effect.flip(store.threadContext(root.threadId))).message).toContain("Unknown thread")
  } finally {
    await runtime.dispose()
  }
})

const openRoutingHistory = (limit: number) => {
  const epoch = Date.parse("2030-01-01T00:00:00Z")
  vi.useFakeTimers({ toFake: ["Date"], now: epoch })
  const runtime = ManagedRuntime.make(RelayStore.layer(":memory:", limit))
  onTestFinished(async () => {
    vi.useRealTimers()
    await runtime.dispose()
  })
  const store = runtime.runSync(RelayStore.Service)
  const run = Effect.runSync
  const start = (input: Parameters<typeof store.createDelegation>[0], target: Device) => {
    const task = run(store.createDelegation(input, target.id, "owner"))
    const { work } = run(store.assignTask(task.id, { markDispatched: true }))
    return run(store.acceptTask(task.id, target.id, work.runId))
  }
  const finish = (task: ReturnType<typeof start>) => {
    vi.setSystemTime(Date.now() + 1_000)
    run(store.finishTask(task.id, task.targetDeviceId, "Done", undefined, undefined, task.runId))
  }

  return { store, runtime, run, start, finish }
}

it("routes by submission order when turns share a timestamp and finish in reverse order", () => {
  const { store, runtime, run, start, finish } = openRoutingHistory(2)
  const coderA = Device.make({ ...device("coder-a"), providers: ["codex"] })
  const claudeB = Device.make({ ...device("claude-b"), providers: ["claude-code"] })
  const coderC = Device.make({ ...device("coder-c"), providers: ["codex"] })
  const claudeD = Device.make({ ...device("claude-d"), providers: ["claude-code"] })
  for (const worker of [coderA, claudeB, coderC, claudeD]) run(store.upsertDevice(worker))
  const firstCodex = start({ prompt: "Old Codex", provider: "codex" }, coderA)
  const threadId = firstCodex.threadId
  const firstClaude = start({ prompt: "Old Claude", threadId, provider: "claude-code" }, claudeB)
  const latestCodex = start({ prompt: "New Codex", threadId, provider: "codex" }, coderC)
  const latestClaude = start({ prompt: "New Claude", threadId, provider: "claude-code" }, claudeD)
  finish(latestClaude)
  finish(latestCodex)
  finish(firstClaude)
  finish(firstCodex)
  finish(start({ prompt: "Unrelated 1", provider: "codex" }, coderA))

  expect(run(store.threadContext(threadId)).latestRootTask).toEqual({
    targetDeviceId: claudeD.id,
    provider: "claude-code",
  })
  expect(runtime.runSync(resolveDelegation({ prompt: "Follow up", threadId }))).toMatchObject({
    targetDeviceId: claudeD.id,
    input: { provider: "claude-code" },
  })
  expect(
    runtime.runSync(resolveDelegation({ prompt: "Use Codex", threadId, provider: "codex" })),
  ).toMatchObject({
    targetDeviceId: coderC.id,
    input: { provider: "codex" },
  })
  expect(run(Effect.flip(store.getTask(firstClaude.id))).missingRecord).toBe("task")

  finish(start({ prompt: "Unrelated 2", provider: "codex" }, coderA))
  for (const task of [firstCodex, latestCodex, latestClaude])
    expect(run(Effect.flip(store.getTask(task.id))).missingRecord).toBe("task")
  expect(run(Effect.flip(store.threadContext(threadId))).message).toContain("Unknown thread")
})

it("keeps newer follow-up destinations when an older root stays active", () => {
  const { store, runtime, run, start, finish } = openRoutingHistory(1)
  const bot = Device.make({ ...device("bot"), providers: ["grok-bot"] })
  const coder = Device.make({ ...device("coder"), providers: ["codex"] })
  for (const worker of [bot, coder]) run(store.upsertDevice(worker))
  const activeBot = start({ prompt: "Long bot turn", provider: "grok-bot", botId }, bot)
  const threadId = activeBot.threadId
  const newerCodex = start({ prompt: "Quick coding turn", threadId, provider: "codex" }, coder)
  finish(newerCodex)
  finish(start({ prompt: "Unrelated 1", provider: "codex" }, coder))

  expect(run(store.threadContext(threadId)).latestRootTask).toEqual({
    targetDeviceId: coder.id,
    provider: "codex",
  })
  expect(runtime.runSync(resolveDelegation({ prompt: "Follow up", threadId }))).toMatchObject({
    targetDeviceId: coder.id,
    input: { provider: "codex" },
  })

  finish(activeBot)
  expect(run(store.threadContext(threadId)).latestRootTask).toEqual({
    targetDeviceId: coder.id,
    provider: "codex",
  })

  finish(start({ prompt: "Unrelated 2", provider: "codex" }, coder))
  for (const task of [activeBot, newerCodex])
    expect(run(Effect.flip(store.getTask(task.id))).missingRecord).toBe("task")
  expect(run(Effect.flip(store.threadContext(threadId))).message).toContain("Unknown thread")
})

it("keeps a child's reply through unrelated completions until its parent finishes", () => {
  const { store, run, start, finish } = openRoutingHistory(1)
  const sender = device("sender")
  const worker = device("worker")
  for (const target of [sender, worker]) run(store.upsertDevice(target))
  const parent = start({ prompt: "Review the report" }, sender)
  const child = start(
    { prompt: "Check a claim", parentTaskId: parent.id, threadId: parent.threadId },
    worker,
  )
  finish(child)
  finish(start({ prompt: "Unrelated" }, worker))
  expect(run(store.getTask(child.id)).result).toBe("Done")
  finish(parent)
  expect(run(Effect.flip(store.getTask(child.id))).missingRecord).toBe("task")
})

it("keeps the top-level root while a completed child stays retained", () => {
  const { store, run, start, finish } = openRoutingHistory(1)
  const bot = Device.make({ ...device("bot"), providers: ["grok-bot"] })
  const coder = Device.make({ ...device("coder"), providers: ["codex"] })
  for (const worker of [bot, coder]) run(store.upsertDevice(worker))
  const root = start({ prompt: "Bot root", provider: "grok-bot", botId }, bot)
  const threadId = root.threadId
  const child = start(
    { prompt: "Nested coding", threadId, parentTaskId: root.id, provider: "codex" },
    coder,
  )
  finish(root)
  finish(start({ prompt: "Unrelated 1", provider: "codex" }, coder))
  finish(child)

  expect(run(store.threadContext(threadId)).latestRootTask).toEqual({
    targetDeviceId: bot.id,
    provider: "grok-bot",
    botId,
  })

  finish(start({ prompt: "Unrelated 2", provider: "codex" }, coder))
  for (const task of [root, child])
    expect(run(Effect.flip(store.getTask(task.id))).missingRecord).toBe("task")
  expect(run(Effect.flip(store.threadContext(threadId))).message).toContain("Unknown thread")
})

it("keeps follow-ups pointed at the newer worker when an older bot has an active child", async () => {
  const runtime = ManagedRuntime.make(RelayStore.layer(":memory:", 1))
  try {
    const store = runtime.runSync(RelayStore.Service)
    const run = Effect.runSync
    const bot = device("bot")
    const coder = device("code")
    for (const worker of [bot, coder]) run(store.upsertDevice(worker))
    const finish = (task: Task) => {
      const { work } = run(store.assignTask(task.id, { markDispatched: true }))
      run(store.acceptTask(task.id, task.targetDeviceId, work.runId))
      run(store.finishTask(task.id, task.targetDeviceId, "Done", undefined, undefined, work.runId))
    }
    const root = run(
      store.createDelegation({ prompt: "Plan", provider: "grok-bot", botId }, bot.id, "owner"),
    )
    const threadId = root.threadId
    run(
      store.createDelegation(
        { prompt: "Child", parentTaskId: root.id, threadId },
        coder.id,
        "owner",
      ),
    )
    finish(root)
    finish(run(store.createDelegation({ prompt: "Implement", threadId }, coder.id, "owner")))
    finish(run(store.createDelegation({ prompt: "Unrelated" }, coder.id, "owner")))
    expect(run(store.threadContext(threadId)).latestRootTask).toMatchObject({
      provider: "codex",
      targetDeviceId: coder.id,
    })
    expect(run(store.threadTurn(threadId))?.deviceId).toBe(coder.id)
  } finally {
    await runtime.dispose()
  }
})

it("bounds legacy ancestor walks when history has been pruned or contains a cycle", async () => {
  const database = new Database(":memory:")
  const runtime = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
  try {
    const store = await runtime.runPromise(RelayStore.Service)
    const source = device("source")
    await Effect.runPromise(store.upsertDevice(source))
    const parent = await Effect.runPromise(
      store.createDelegation(
        { prompt: "Retained parent", parentTaskId: makeTaskId() },
        source.id,
        "owner",
      ),
    )
    await Effect.runPromise(store.finishTask(parent.id, source.id, "Done"))
    const input = { prompt: "Follow up", parentTaskId: parent.id }
    expect(await runtime.runPromise(resolveDelegation(input))).toMatchObject({
      targetDeviceId: source.id,
    })
    database.query("UPDATE tasks SET parent_task_id = id WHERE id = ?").run(parent.id)
    expect(await runtime.runPromise(resolveDelegation(input))).toMatchObject({
      targetDeviceId: source.id,
    })
  } finally {
    await runtime.dispose()
    database.close()
  }
})

it("checks retained ancestors while allowing separate bot and CLI slots on one device", async () => {
  const { runtime, store } = openTestRelay()
  const source = device("source")
  await Effect.runPromise(store.upsertDevice(source))
  const parent = await Effect.runPromise(
    store.createDelegation({ prompt: "Bot parent", botId }, source.id, "owner"),
  )
  await Effect.runPromise(store.assignTask(parent.id))
  await Effect.runPromise(store.acceptTask(parent.id, source.id))
  const childInput = { prompt: "CLI child", parentTaskId: parent.id, targetDeviceId: source.id }
  const childRoute = await runtime.runPromise(resolveDelegation(childInput))
  const child = await Effect.runPromise(
    store.createDelegation(childRoute.input, childRoute.targetDeviceId, "owner"),
  )
  await Effect.runPromise(store.assignTask(child.id))
  await Effect.runPromise(store.acceptTask(child.id, source.id))
  await expect(
    runtime.runPromise(resolveDelegation({ prompt: "Grandchild", parentTaskId: child.id })),
  ).rejects.toMatchObject({ status: 409 })
  await expect(
    runtime.runPromise(
      resolveDelegation({ prompt: "Blocked bot grandchild", botId, parentTaskId: child.id }),
    ),
  ).rejects.toMatchObject({ status: 409 })
  expect(
    await runtime.runPromise(
      resolveDelegation({
        prompt: "Other bot grandchild",
        botId: otherBotId,
        parentTaskId: child.id,
      }),
    ),
  ).toMatchObject({ targetDeviceId: source.id })
  await Effect.runPromise(store.requeueTasksFor(source.id))
  await expect(
    runtime.runPromise(
      resolveDelegation({ prompt: "Requeued parent's child", parentTaskId: child.id }),
    ),
  ).rejects.toMatchObject({ status: 409 })
})

it("gives a bot request a deadline only on a worker that can stop waiting for the bot", () => {
  const { runtime, store } = openTestRelay()
  const run = Effect.runSync
  const deadlines = { id: "task-deadlines", label: "Deadlines" }
  const older = Device.make({ ...device("older-worker"), capabilities: [deadlines] })
  run(store.upsertDevice(older))
  const expiresAt = Timestamp.make(new Date(Date.now() + 60_000).toISOString())
  const request = { prompt: "Ask", botId, expiresAt }
  const missing = { ...request, botId: BotId.make("removed") }
  expect(runtime.runSync(Effect.flip(resolveDelegation(missing)))).toMatchObject({
    status: 409,
    message: expect.stringContaining("advertises bot removed"),
  })
  expect(
    runtime.runSync(Effect.flip(resolveDelegation({ ...missing, targetDeviceId: older.id }))),
  ).toMatchObject({ status: 404, message: expect.stringContaining("advertise bot removed") })
  for (const input of [request, { ...request, targetDeviceId: older.id }])
    expect(runtime.runSync(Effect.flip(resolveDelegation(input)))).toMatchObject({
      status: 409,
      message: expect.stringContaining("upgrade"),
    })
  run(
    store.upsertDevice(
      Device.make({
        ...older,
        capabilities: [deadlines, { id: "bot-cancellation", label: "Bot cancellation" }],
      }),
    ),
  )
  expect(runtime.runSync(resolveDelegation(request))).toMatchObject({
    targetDeviceId: older.id,
    input: { expiresAt },
  })
  const parent = run(
    store.createDelegation({ prompt: "Parent", provider: "codex", expiresAt }, older.id, "owner"),
  )
  expect(
    runtime.runSync(resolveDelegation({ prompt: "Child", botId, parentTaskId: parent.id })).input,
  ).toMatchObject({ expiresAt })
})

it("bounds a coding child by its parent's deadline", async () => {
  const { runtime, store } = openTestRelay()
  try {
    const capabilities = [{ id: "task-deadlines", label: "Deadlines" }]
    const source = Device.make({ ...device("a-source"), capabilities })
    const peer = Device.make({ ...device("b-peer"), capabilities })
    await Effect.runPromise(store.upsertDevice(source))
    await Effect.runPromise(store.upsertDevice(peer))
    const deadline = Timestamp.make(new Date(Date.now() + 60_000).toISOString())
    const parent = await Effect.runPromise(
      store.createDelegation({ prompt: "Parent", expiresAt: deadline }, source.id, "owner"),
    )
    const child = (expiresAt?: number) =>
      runtime.runSync(
        resolveDelegation({
          prompt: "Child",
          parentTaskId: parent.id,
          ...(expiresAt === undefined
            ? {}
            : { expiresAt: Timestamp.make(new Date(expiresAt).toISOString()) }),
        }),
      ).input.expiresAt
    const end = Date.parse(deadline)
    expect(child()).toBe(deadline)
    fc.assert(
      fc.property(fc.integer({ min: -30_000, max: 60_000 }), (delta) => {
        expect(child(end + delta)).toBe(new Date(Math.min(end, end + delta)).toISOString())
      }),
      { seed: 277, examples: [[0], [-1], [1]] },
    )
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(deadline) + 1 })
    expect(
      runtime.runSync(Effect.flip(resolveDelegation({ prompt: "Child", parentTaskId: parent.id }))),
    ).toMatchObject({
      status: 409,
      message: "The parent task's deadline has passed",
    })
  } finally {
    vi.useRealTimers()
  }
})
