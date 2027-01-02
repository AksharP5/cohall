import { testDevice } from "./test-fixtures.ts"
import { BotId, Device, Timestamp } from "@cohall/protocol"
import { Effect, ManagedRuntime } from "effect"
import { expect, it } from "vitest"
import { Database } from "./database.ts"
import { resolveDelegation } from "./main.ts"
import { RelayStore } from "./store.ts"

const reacher = { id: BotId.make("bot-reacher"), name: "Reacher" }
const scout = { id: BotId.make("bot-scout"), name: "X Scout" }
const grokComputer = () =>
  testDevice({
    name: "grok-computer",
    hostname: "grok.local",
    providers: ["codex", "claude-code", "grok-bot"],
    bots: [reacher, scout],
  })

const withStore = async (test: (store: RelayStore.Interface) => Promise<void>) => {
  const runtime = ManagedRuntime.make(RelayStore.layer(":memory:"))
  try {
    await test(await runtime.runPromise(RelayStore.Service))
  } finally {
    await runtime.dispose()
  }
}

it("routes only advertised bots and refreshes a roster without reconnecting the device", async () => {
  await withStore(async (store) => {
    const connectedAt = Timestamp.make("2026-01-01T00:00:00.000Z")
    const device = Device.make({ ...grokComputer(), connectedAt })
    await Effect.runPromise(store.upsertDevice(device))
    await expect(
      Effect.runPromise(
        resolveDelegation({
          prompt: "Hello",
          botId: reacher.id,
          targetDeviceId: device.id,
        }).pipe(Effect.provideService(RelayStore.Service, store)),
      ),
    ).resolves.toMatchObject({ targetDeviceId: device.id })
    await expect(
      Effect.runPromise(
        resolveDelegation({
          prompt: "Hello",
          botId: BotId.make("missing-bot"),
          targetDeviceId: device.id,
        }).pipe(Effect.provideService(RelayStore.Service, store)),
      ),
    ).rejects.toMatchObject({ status: 404 })

    await Effect.runPromise(store.markDeviceOffline(device.id))
    await expect(
      Effect.runPromise(
        resolveDelegation({
          prompt: "Queue this",
          botId: scout.id,
        }).pipe(Effect.provideService(RelayStore.Service, store)),
      ),
    ).resolves.toMatchObject({ targetDeviceId: device.id })
    const run = Effect.runSync
    const saved = () => run(store.listDevices()).find((worker) => worker.id === device.id)
    const hosts = () => run(store.listDevicePage(undefined, "bots", { bots: "only" })).devices
    const bots = [{ ...scout, name: "Renamed Scout" }]
    run(store.heartbeat(device.id, "busy", bots))
    expect(saved()).toMatchObject({ status: "busy", bots, connectedAt })
    expect(hosts()).toMatchObject([{ id: device.id, bots }])
    run(store.heartbeat(device.id, "online"))
    expect(saved()).toMatchObject({ status: "online", bots })
    run(store.heartbeat(device.id, "online", []))
    expect(saved()?.bots).toEqual([])
    expect(hosts()).toEqual([])
    run(store.heartbeat(device.id, "online", [], true))
    expect(saved()).toMatchObject({ bots: [], botsUnavailable: true })
    expect(hosts()).toMatchObject([{ id: device.id, botsUnavailable: true }])
    run(store.heartbeat(device.id, "online"))
    expect(saved()?.botsUnavailable).toBe(true)
    run(store.heartbeat(device.id, "online", []))
    expect(saved()?.botsUnavailable).toBeUndefined()
    // Gateway unavailability updates must also work when bots is omitted on heartbeat or upsert.
    run(store.heartbeat(device.id, "online", undefined, true))
    expect(saved()?.botsUnavailable).toBe(true)
    expect(hosts()).toMatchObject([{ id: device.id, botsUnavailable: true }])
    run(store.heartbeat(device.id, "online", undefined, false))
    expect(saved()?.botsUnavailable).toBeUndefined()
    const { bots: _omitted, ...withoutBots } = device
    run(store.upsertDevice({ ...withoutBots, botsUnavailable: true }))
    expect(saved()?.botsUnavailable).toBe(true)
    run(store.upsertDevice({ ...withoutBots, botsUnavailable: false }))
    expect(saved()?.botsUnavailable).toBeUndefined()
    await expect(
      Effect.runPromise(
        resolveDelegation({
          prompt: "Hello again",
          botId: scout.id,
        }).pipe(Effect.provideService(RelayStore.Service, store)),
      ),
    ).rejects.toMatchObject({ status: 409 })
  })
})

it("runs bot and local CLI tasks in separate slots while upgrades wait for every slot", async () => {
  await withStore(async (store) => {
    const device = grokComputer()
    await Effect.runPromise(store.upsertDevice(device))
    const botTask = await Effect.runPromise(
      store.createDelegation({ prompt: "Delegate work", botId: reacher.id }, device.id, "owner"),
    )
    const botFollowup = await Effect.runPromise(
      store.createDelegation(
        { prompt: "Follow up", botId: reacher.id, threadId: botTask.threadId },
        device.id,
        "owner",
      ),
    )
    const scoutTask = await Effect.runPromise(
      store.createDelegation(
        { prompt: "Research", botId: scout.id, threadId: botTask.threadId },
        device.id,
        "owner",
      ),
    )
    expect((await Effect.runPromise(store.assignTask(botTask.id))).work.status).toBe("assigned")
    await Effect.runPromise(store.acceptTask(botTask.id, device.id))
    expect(await Effect.runPromise(store.pendingTasksFor(device.id))).toMatchObject([
      { id: scoutTask.id },
    ])
    expect((await Effect.runPromise(store.assignTask(botFollowup.id))).work.status).toBe("queued")
    expect((await Effect.runPromise(store.assignTask(scoutTask.id))).work.status).toBe("assigned")

    const [operation] = await Effect.runPromise(
      store.createUpgradeOperations({ target: "latest", restart: true }),
    )
    if (operation === undefined) throw new Error("Expected device upgrade")
    expect((await Effect.runPromise(store.assignOperation(operation.id))).work.status).toBe(
      "queued",
    )
    const child = await Effect.runPromise(
      store.createDelegation(
        {
          prompt: "Build the project",
          threadId: botTask.threadId,
          parentTaskId: botTask.id,
          provider: "codex",
        },
        device.id,
        "owner",
      ),
    )
    expect((await Effect.runPromise(store.assignTask(child.id))).work.status).toBe("assigned")
    expect(child.parentTaskId).toBe(botTask.id)
    const otherCli = await Effect.runPromise(
      store.createDelegation(
        { prompt: "More CLI work", provider: "claude-code" },
        device.id,
        "owner",
      ),
    )
    expect((await Effect.runPromise(store.assignTask(otherCli.id))).work.status).toBe("queued")
    expect(await Effect.runPromise(store.pendingTasksFor(device.id))).toEqual([])
    await Effect.runPromise(
      store.finishTask(botTask.id, device.id, "Bot answer", "reacher-session"),
    )
    expect((await Effect.runPromise(store.assignTask(botFollowup.id))).work.status).toBe("queued")
    await Effect.runPromise(
      store.finishTask(scoutTask.id, device.id, "Scout answer", "scout-session"),
    )
    expect((await Effect.runPromise(store.assignOperation(operation.id))).work.status).toBe(
      "queued",
    )
    await Effect.runPromise(store.finishTask(child.id, device.id, "Built", "codex-session"))
    expect((await Effect.runPromise(store.assignOperation(operation.id))).work.status).toBe(
      "assigned",
    )
    expect((await Effect.runPromise(store.assignTask(botFollowup.id))).work.status).toBe("queued")
    expect((await Effect.runPromise(store.assignTask(otherCli.id))).work.status).toBe("queued")
    await Effect.runPromise(store.finishOperation(operation.id, device.id, "Upgraded"))
    expect(await Effect.runPromise(store.pendingTasksFor(device.id))).toMatchObject([
      { id: botFollowup.id },
      { id: otherCli.id },
    ])
    expect((await Effect.runPromise(store.assignTask(botFollowup.id))).work.status).toBe("assigned")
    expect((await Effect.runPromise(store.assignTask(otherCli.id))).work.status).toBe("assigned")
    expect((await Effect.runPromise(store.getTask(botTask.id))).providerSessionId).toBeUndefined()
    expect(
      await Effect.runPromise(store.sessionFor(botTask.threadId, device.id, "grok-bot")),
    ).toBeUndefined()
    expect(await Effect.runPromise(store.sessionFor(botTask.threadId, device.id, "codex"))).toBe(
      "codex-session",
    )
    expect((await Effect.runPromise(store.traceTask(scoutTask.id))).botId).toBe(scout.id)
  })
})

it("cancels only queued bot work when the worker cannot give up on a running bot", async () => {
  await withStore(async (store) => {
    const device = grokComputer()
    await Effect.runPromise(store.upsertDevice(device))
    const queued = await Effect.runPromise(
      store.createDelegation({ prompt: "Queued", botId: reacher.id }, device.id, "owner"),
    )
    expect((await Effect.runPromise(store.requestCancellation(queued.id))).status).toBe("cancelled")
    const active = await Effect.runPromise(
      store.createDelegation({ prompt: "Active", botId: reacher.id }, device.id, "owner"),
    )
    await Effect.runPromise(store.assignTask(active.id))
    await expect(Effect.runPromise(store.requestCancellation(active.id))).rejects.toMatchObject({
      message:
        "The worker on this bot's computer is too old to cancel a request the bot may have received; upgrade it first",
    })
    expect((await Effect.runPromise(store.getTask(active.id))).status).toBe("assigned")
    await Effect.runPromise(store.acceptTask(active.id, device.id))
    await expect(Effect.runPromise(store.requestCancellation(active.id))).rejects.toBeDefined()
    await Effect.runPromise(store.requeueTasksFor(device.id))
    expect((await Effect.runPromise(store.getTask(active.id))).status).toBe("queued")
    await expect(Effect.runPromise(store.requestCancellation(active.id))).rejects.toMatchObject({
      message:
        "The worker on this bot's computer is too old to cancel a request the bot may have received; upgrade it first",
    })
    await Effect.runPromise(store.assignTask(active.id))
    await Effect.runPromise(store.recover())
    await expect(Effect.runPromise(store.requestCancellation(active.id))).rejects.toBeDefined()
    await Effect.runPromise(store.finishTask(active.id, device.id, "Answer"))
    expect((await Effect.runPromise(store.requestCancellation(active.id))).status).toBe("completed")
  })
})

it("frees a bot once a capable worker gives up on its request, even across a disconnect", async () => {
  await withStore(async (store) => {
    const computer = grokComputer()
    const device = Device.make({
      ...computer,
      capabilities: [
        ...computer.capabilities,
        { id: "bot-cancellation", label: "Bot cancellation" },
      ],
    })
    await Effect.runPromise(store.upsertDevice(device))
    const [stuck, next] = await Promise.all(
      ["Never answered", "Next"].map((prompt) =>
        Effect.runPromise(
          store.createDelegation({ prompt, botId: reacher.id }, device.id, "owner"),
        ),
      ),
    )
    if (stuck === undefined || next === undefined) throw new Error("Missing bot tasks")
    await Effect.runPromise(store.assignTask(stuck.id))
    await Effect.runPromise(store.acceptTask(stuck.id, device.id))
    expect((await Effect.runPromise(store.requestCancellation(stuck.id))).status).toBe("cancelling")
    await Effect.runPromise(store.requeueTasksFor(device.id))
    expect((await Effect.runPromise(store.assignTask(next.id))).work.status).toBe("queued")
    await Effect.runPromise(store.acknowledgeCancellation(stuck.id, device.id))
    expect((await Effect.runPromise(store.getTask(stuck.id))).status).toBe("cancelled")
    expect((await Effect.runPromise(store.assignTask(next.id))).work.status).toBe("assigned")
  })
})

it("adds bot discovery and task columns without changing CLI sessions or history", async () => {
  const database = new Database(":memory:")
  const original = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
  const device = grokComputer()
  let migrated:
    | ManagedRuntime.ManagedRuntime<RelayStore.Service, RelayStore.PersistenceError>
    | undefined
  try {
    const store = await original.runPromise(RelayStore.Service)
    await Effect.runPromise(store.upsertDevice({ ...device, providers: ["codex"] }))
    const task = await Effect.runPromise(
      store.createDelegation({ prompt: "Legacy work" }, device.id, "owner"),
    )
    await Effect.runPromise(store.assignTask(task.id))
    await Effect.runPromise(store.finishTask(task.id, device.id, "Legacy result", "legacy-session"))
    await original.dispose()
    database.exec(`
      DROP INDEX tasks_unseen_inbox;
      DROP INDEX tasks_requester_recent;
      DROP INDEX tasks_requester_active;
      DROP INDEX tasks_requester_updated;
      DROP INDEX tasks_requester_usage;
      DROP INDEX tasks_requester_session;
      DROP INDEX tasks_requester_created;
      DROP INDEX tasks_requester_root_provider;
      DROP INDEX tasks_requester_membership;
      DROP INDEX tasks_occupied_by_status;
      DROP INDEX tasks_pending_dispatch;
      DROP INDEX devices_bot_hosts;
      DROP INDEX devices_unavailable;
      DROP TRIGGER device_bots_insert;
      DROP TRIGGER device_bots_update;
      ALTER TABLE devices DROP COLUMN bots_json;
      ALTER TABLE devices DROP COLUMN bots_unavailable;
      ALTER TABLE tasks DROP COLUMN bot_id;
      ALTER TABLE tasks DROP COLUMN requester_id;
      ALTER TABLE tasks DROP COLUMN completion_seen_at;
    `)
    migrated = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
    const restored = await migrated.runPromise(RelayStore.Service)
    expect((await Effect.runPromise(restored.listDevices()))[0]?.bots).toBeUndefined()
    expect((await Effect.runPromise(restored.getTask(task.id))).result).toBe("Legacy result")
    expect((await Effect.runPromise(restored.inboxFor("owner"))).items).toEqual([])
    expect(await Effect.runPromise(restored.sessionFor(task.threadId, device.id, "codex"))).toBe(
      "legacy-session",
    )
    await Effect.runPromise(restored.upsertDevice(device))
    const botTask = await Effect.runPromise(
      restored.createDelegation(
        { prompt: "Bot work", botId: reacher.id, threadId: task.threadId },
        device.id,
        "owner",
      ),
    )
    await Effect.runPromise(restored.assignTask(botTask.id))
    await Effect.runPromise(restored.finishTask(botTask.id, device.id, "Bot result", "bot-session"))
    expect((await Effect.runPromise(restored.inboxFor("owner"))).items[0]).toMatchObject({
      id: botTask.id,
      botId: reacher.id,
    })
    expect((await Effect.runPromise(restored.getTask(botTask.id))).botId).toBe(reacher.id)
    expect(
      (await Effect.runPromise(restored.getTask(botTask.id))).providerSessionId,
    ).toBeUndefined()
    expect(await Effect.runPromise(restored.sessionFor(task.threadId, device.id, "codex"))).toBe(
      "legacy-session",
    )
  } finally {
    await original.dispose()
    await migrated?.dispose()
    database.close()
  }
})

it("preserves uncertain dispatch across restarts and migrates outstanding bot tasks conservatively", async () => {
  const database = new Database(":memory:")
  const original = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
  let migrated: typeof original | undefined
  let restarted: typeof original | undefined
  try {
    const store = await original.runPromise(RelayStore.Service)
    const device = grokComputer()
    await Effect.runPromise(store.upsertDevice(device))
    const legacy = await Effect.runPromise(
      store.createDelegation(
        { prompt: "Legacy queued work", botId: reacher.id },
        device.id,
        "owner",
      ),
    )
    await original.dispose()
    database.exec("DROP INDEX tasks_pending_dispatch")
    database.exec("ALTER TABLE tasks DROP COLUMN dispatched_at")
    database.exec("ALTER TABLE tasks DROP COLUMN run_id")
    database.exec("ALTER TABLE tasks DROP COLUMN clarifications_json")

    migrated = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
    const restored = await migrated.runPromise(RelayStore.Service)
    await expect(Effect.runPromise(restored.requestCancellation(legacy.id))).rejects.toBeDefined()
    const oldDispatch = (await Effect.runPromise(restored.assignTask(legacy.id))).work
    expect(oldDispatch.runId).toBeUndefined()
    await Effect.runPromise(restored.requeueTasksFor(device.id))
    expect((await Effect.runPromise(restored.assignTask(legacy.id))).work.runId).toBeUndefined()
    await Effect.runPromise(restored.finishTask(legacy.id, device.id, "Original callback"))
    const fresh = await Effect.runPromise(
      restored.createDelegation({ prompt: "New queued work", botId: scout.id }, device.id, "owner"),
    )
    expect((await Effect.runPromise(restored.requestCancellation(fresh.id))).status).toBe(
      "cancelled",
    )

    const dispatched = await Effect.runPromise(
      restored.createDelegation({ prompt: "Lost acceptance", botId: scout.id }, device.id, "owner"),
    )
    expect((await Effect.runPromise(restored.assignTask(dispatched.id))).work.runId).toBeUndefined()
    Effect.runSync(restored.markTaskDispatched(dispatched.id))
    await migrated.dispose()
    restarted = ManagedRuntime.make(RelayStore.layerFromDatabase(database))
    const recovered = await restarted.runPromise(RelayStore.Service)
    await Effect.runPromise(recovered.recover())
    expect((await Effect.runPromise(recovered.getTask(dispatched.id))).status).toBe("queued")
    await expect(
      Effect.runPromise(recovered.requestCancellation(dispatched.id)),
    ).rejects.toBeDefined()
    await Effect.runPromise(
      recovered.upsertDevice(
        Device.make({
          ...device,
          capabilities: [{ id: "task-clarification", label: "Clarification" }],
        }),
      ),
    )
    expect(
      (await Effect.runPromise(recovered.assignTask(dispatched.id))).work.runId,
    ).toBeUndefined()
    const modern = await Effect.runPromise(
      recovered.createDelegation(
        { prompt: "New turn-aware work", botId: reacher.id },
        device.id,
        "owner",
      ),
    )
    expect((await Effect.runPromise(recovered.assignTask(modern.id))).work.runId).toBeDefined()
  } finally {
    await original.dispose()
    await migrated?.dispose()
    await restarted?.dispose()
    database.close()
  }
})
