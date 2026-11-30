import { Device, makeDeviceId, now, version } from "@cohall/protocol"
import { ManagedRuntime } from "effect"
import { onTestFinished } from "vitest"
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
