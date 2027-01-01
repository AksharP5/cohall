import { Effect } from "effect"
import { afterEach, expect, it, vi } from "vitest"
import { openTestRelay, testDevice } from "./test-fixtures.ts"

afterEach(() => vi.useRealTimers())

const day = 24 * 60 * 60 * 1_000
const lifetime = 90 * day
const pair = (store: ReturnType<typeof openTestRelay>["store"]) => {
  const invite = Effect.runSync(
    store.createPairing({ label: "Worker", roles: ["client", "device"] }),
  )
  const result = Effect.runSync(store.exchangePairing(invite.token, "worker"))
  const client = result.credentials.find(({ session }) => session.role === "client")
  const device = result.credentials.find(({ session }) => session.role === "device")
  if (client === undefined || device === undefined) throw new Error("Expected paired credentials")
  return { client, device }
}

it.each(["client", "device"] as const)(
  "allows a mismatched %s token to be retried in the right mode exactly once",
  async (role) => {
    const { store } = openTestRelay()
    const { token } = Effect.runSync(store.createPairing({ label: "Laptop", roles: [role] }))
    const wrong = role === "client" ? "worker" : "client-only"
    const correct = role === "client" ? "client-only" : "worker"
    await expect(Effect.runPromise(store.exchangePairing(token, wrong))).rejects.toThrow(
      role === "client" ? "with --client-only" : "without --client-only",
    )
    expect(Effect.runSync(store.listAuthSessions())).toEqual([])
    const joined = Effect.runSync(store.exchangePairing(token, correct))
    expect(joined.credentials.map(({ session }) => session.role)).toEqual([role])
    await expect(Effect.runPromise(store.exchangePairing(token, correct))).rejects.toThrow(
      "already used",
    )
  },
)

it.each(["2030-01-01T00:00:00.000Z", "2032-02-29T23:59:59.999Z"])(
  "renews only the active credential at each expiry boundary for sessions issued on %s",
  (issuedAt) => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const { store } = openTestRelay()
    const expiry = Date.parse(issuedAt) + lifetime
    const iso = (millis: number) => new Date(millis).toISOString()
    for (const offset of [-day, -1, 0, 1]) {
      for (const method of ["authenticate", "renew"] as const) {
        for (const role of ["client", "device"] as const) {
          vi.setSystemTime(issuedAt)
          const credentials = pair(store)
          const { session, token } = credentials[role]
          expect(session.expiresAt).toBe(iso(expiry))
          const time = expiry + offset
          vi.setSystemTime(time)
          const renewed = Effect.runSync(
            method === "authenticate"
              ? store.authenticateSession(token, role)
              : store.renewAuthSession(session.id),
          )
          const expected = { ...session, lastSeenAt: iso(time), expiresAt: iso(time + lifetime) }
          expect(renewed, `${role} ${method} at expiry ${offset}ms`).toEqual(
            offset < 0 ? expected : undefined,
          )
          const sessions = Effect.runSync(store.listAuthSessions())
          expect(sessions).toContainEqual(offset < 0 ? expected : session)
          vi.setSystemTime(expiry + day)
          expect(Effect.runSync(store.authenticateSession(token, role))).toEqual(
            offset < 0
              ? {
                  ...session,
                  lastSeenAt: iso(expiry + day),
                  expiresAt: iso(expiry + day + lifetime),
                }
              : undefined,
          )
          const idle = role === "client" ? credentials.device : credentials.client
          expect(
            Effect.runSync(store.authenticateSession(idle.token, idle.session.role)),
          ).toBeUndefined()
        }
      }
    }
  },
)

it.each(["client", "device"] as const)(
  "coalesces %s renewals within a minute without delaying clock corrections",
  (role) => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime("2030-01-01T00:00:00.000Z")
    const { store } = openTestRelay()
    const { session, token } = pair(store)[role]
    const authenticate = () =>
      Effect.runSync(
        role === "client"
          ? store.authenticateSession(token, role)
          : store.renewAuthSession(session.id),
      )
    vi.setSystemTime("2030-01-01T00:00:59.999Z")
    expect(authenticate()).toEqual(session)
    expect(Effect.runSync(store.listAuthSessions())).toContainEqual(session)
    vi.setSystemTime("2030-01-01T00:01:00.000Z")
    expect(authenticate()).toEqual({
      ...session,
      lastSeenAt: "2030-01-01T00:01:00.000Z",
      expiresAt: new Date(Date.parse("2030-01-01T00:01:00.000Z") + lifetime).toISOString(),
    })
    // A clock that runs behind updates the last-seen time but never shortens access.
    vi.setSystemTime("2029-06-01T00:00:00.000Z")
    expect(authenticate()).toEqual({
      ...session,
      lastSeenAt: "2029-06-01T00:00:00.000Z",
      expiresAt: new Date(Date.parse("2030-01-01T00:01:00.000Z") + lifetime).toISOString(),
    })
    vi.setSystemTime("2030-01-01T00:02:00.000Z")
    expect(authenticate()).toMatchObject({ lastSeenAt: "2030-01-01T00:02:00.000Z" })
  },
)

it("keeps a watch current across heartbeats until the worker changes status", () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime("2030-01-01T00:00:00.000Z")
  const { store } = openTestRelay()
  const run = Effect.runSync
  const { session } = pair(store).device
  if (!session.deviceId) throw new Error("Expected a paired worker")
  run(store.upsertDevice(testDevice({ id: session.deviceId })))
  const online = run(store.overviewRevisions)

  vi.setSystemTime("2030-01-01T00:00:15.000Z")
  run(store.renewAuthSession(session.id))
  run(store.heartbeat(session.deviceId, "online"))
  const heartbeat = run(store.overviewRevisions)
  expect(heartbeat?.watch).toBe(online?.watch)
  expect(heartbeat?.page).not.toBe(online?.page)
  expect(run(store.deviceOverview())).toMatchObject([{ lastSeenAt: "2030-01-01T00:00:15.000Z" }])

  vi.setSystemTime("2030-01-01T00:01:00.000Z")
  expect(run(store.renewAuthSession(session.id))?.lastSeenAt).toBe("2030-01-01T00:01:00.000Z")
  expect(run(store.overviewRevisions)?.watch).toBe(online?.watch)

  run(store.heartbeat(session.deviceId, "busy"))
  expect(run(store.overviewRevisions)?.watch).not.toBe(online?.watch)
  expect(run(store.deviceOverview())).toMatchObject([{ status: "busy" }])

  run(store.revokeAuthSession(session.id))
  const revoked = run(store.overviewRevisions)?.watch
  expect(run(store.renewAuthSession(session.id))).toBeUndefined()
  run(store.markDeviceOffline(session.deviceId))
  expect(run(store.overviewRevisions)?.watch).not.toBe(revoked)
})

it("ends a paired client's wait for another worker when its own device is forgotten", async () => {
  const { store } = openTestRelay()
  const run = Effect.runSync
  const { session } = pair(store).client
  if (!session.deviceId) throw new Error("Expected a paired client")
  const worker = testDevice()
  run(store.upsertDevice(worker))
  run(store.upsertDevice(testDevice({ id: session.deviceId, status: "offline" })))
  const task = run(store.createDelegation({ prompt: "Build" }, worker.id, session))
  const waiting = Effect.runPromise(
    store.awaitTaskChange(task.id, 20, new AbortController().signal, undefined, session),
  )
  run(store.forgetDevice(session.deviceId))
  expect((await waiting)._tag).toBe("Some")
  expect(run(store.getTask(task.id)).status).toBe("queued")
}, 5_000)

it("leaves last-seen and expiry intact for wrong-role and revoked credentials of either role", () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime("2030-01-01T00:00:00.000Z")
  const { store } = openTestRelay()
  const { client, device } = pair(store)
  vi.setSystemTime("2030-03-31T00:00:00.000Z")
  for (const { session, token } of [client, device]) {
    const wrongRole = session.role === "client" ? "device" : "client"
    expect(Effect.runSync(store.authenticateSession(token, wrongRole))).toBeUndefined()
    expect(Effect.runSync(store.listAuthSessions())).toContainEqual(session)
    Effect.runSync(store.revokeAuthSession(session.id))
    expect(Effect.runSync(store.authenticateSession(token, session.role))).toBeUndefined()
    expect(Effect.runSync(store.renewAuthSession(session.id))).toBeUndefined()
    expect(Effect.runSync(store.listAuthSessions())).toContainEqual({
      ...session,
      revokedAt: "2030-03-31T00:00:00.000Z",
    })
  }
})

it("lists current sessions first, then revoked and expired sessions in creation order", () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  const { store } = openTestRelay()
  const start = Date.parse("2030-01-01T00:00:00.000Z")
  vi.setSystemTime(start)
  const expired = pair(store)
  vi.setSystemTime(start + day)
  const { client, device } = pair(store)
  vi.setSystemTime(start + 2 * day)
  const latest = pair(store)
  Effect.runSync(store.revokeAuthSession(latest.device.session.id))
  vi.setSystemTime(start + lifetime)
  const sessions = Effect.runSync(store.listAuthSessions())
  expect(sessions.map(({ id }) => id)).toEqual([
    latest.client.session.id,
    ...[client.session.id, device.session.id].sort(),
    latest.device.session.id,
    ...[expired.client.session.id, expired.device.session.id].sort(),
  ])
})

it("lists an old working credential after 1,000 newer ones were revoked", () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime("2030-01-01T00:00:00.000Z")
  const { store } = openTestRelay()
  const laptop = pair(store).client.session
  vi.setSystemTime("2030-01-02T00:00:00.000Z")
  for (let index = 0; index < 500; index += 1) {
    const { client, device } = pair(store)
    Effect.runSync(store.revokeAuthSession(client.session.id))
    Effect.runSync(store.revokeAuthSession(device.session.id))
  }
  const sessions = Effect.runSync(store.listAuthSessions())
  expect(sessions).toHaveLength(1000)
  expect(sessions).toContainEqual(laptop)
})
