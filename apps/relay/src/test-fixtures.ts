import { Device, makeDeviceId, now, type Timestamp, version } from "@cohall/protocol"
import { ManagedRuntime } from "effect"
import { join } from "node:path"
import { onTestFinished } from "vitest"
import { Database } from "./database.ts"
import { RelayStore } from "./store.ts"

export const testDevice = (fields: Partial<Device> = {}): Device =>
  Device.make({
    id: makeDeviceId(),
    name: "worker",
    hostname: "localhost",
    platform: "linux",
    architecture: "x64",
    status: "online",
    providers: ["codex"],
    capabilities: [],
    workspaces: [],
    version,
    lastSeenAt: now(),
    ...fields,
  })

export const openTestRelay = () => {
  const runtime = ManagedRuntime.make(RelayStore.layer(":memory:"))
  onTestFinished(() => runtime.dispose())
  return { runtime, store: runtime.runSync(RelayStore.Service) }
}

// Set up an overdue task without racing the relay's clock while arranging its state.
export const makeDeadlineDue = (directory: string, expiresAt: Timestamp) => {
  const database = new Database(join(directory, "cohall.db"))
  try {
    return database
      .query("UPDATE tasks SET expires_at = ? WHERE expires_at = ?")
      .run(now(), expiresAt).changes
  } finally {
    database.close()
  }
}
