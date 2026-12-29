import { Device, DeviceId, Timestamp } from "@cohall/protocol"
import { describe, expect, it } from "vitest"
import { allDeviceHealth, deviceVersions } from "./device-overview.ts"

const device = Device.make({
  id: DeviceId.make("11111111-1111-4111-8111-111111111111"),
  name: "server",
  hostname: "server.local",
  platform: "linux",
  architecture: "x64",
  status: "online",
  providers: ["codex"],
  capabilities: [],
  workspaces: [{ path: "/srv/project", label: "project" }],
  version: "1.2.3",
  lastSeenAt: Timestamp.make("2026-08-09T12:00:00.000Z"),
})

describe("all-device summaries", () => {
  it("shows version drift without hiding device state", () => {
    expect(
      deviceVersions([device, Device.make({ ...device, name: "mac", version: "1.2.2" })], "1.2.3"),
    ).toMatchObject({ current: 1, different: 1 })
  })

  it("counts each problem once per affected device and keeps the details", () => {
    const result = allDeviceHealth(
      [
        Device.make({ ...device, status: "offline", providers: [], version: "1.2.2" }),
        Device.make({
          ...device,
          id: DeviceId.make("22222222-2222-4222-8222-222222222222"),
          name: "mac",
          version: "1.2.1",
          status: "busy",
        }),
      ],
      "1.2.3",
    )

    expect(result).toMatchObject({ healthy: false, total: 2, online: 0, offline: 1, busy: 1 })
    expect(result.warnings).toEqual([
      "1 device offline",
      "1 device without a provider executable",
      "2 devices running a different Cohall version",
    ])
    expect(result.devices[0]?.warnings).toEqual([
      "Device is offline",
      "No provider executable is available",
      "Running Cohall 1.2.2; local CLI is 1.2.3",
    ])
  })

  it("flags an unavailable gateway even when the worker can still run coding tasks", () => {
    const result = allDeviceHealth(
      [Device.make({ ...device, providers: ["codex", "grok-bot"], botsUnavailable: true })],
      "1.2.3",
    )
    expect(result.healthy).toBe(false)
    expect(result.warnings).toEqual(["1 device with an unavailable Grok Bot gateway"])
    expect(result.devices[0]?.warnings).toEqual([expect.stringContaining("gateway unavailable")])
  })

  it("does not assume an empty client view means the relay has no devices", () => {
    expect(allDeviceHealth([], "1.2.3")).toMatchObject({
      healthy: false,
      warnings: ["No Cohall devices are visible to this client"],
    })
  })

  it("includes current queue health without inventing counts for older relays", () => {
    const queue = { queued: 2, oldestQueuedAt: device.lastSeenAt }
    const summaries = allDeviceHealth([Device.make({ ...device, queue }), device], "1.2.3")

    expect(summaries).toMatchObject({ healthy: true, online: 2, warnings: [] })
    expect(summaries.devices[0]).toHaveProperty("queue", queue)
    expect(summaries.devices[1]).not.toHaveProperty("queue")
  })
})
