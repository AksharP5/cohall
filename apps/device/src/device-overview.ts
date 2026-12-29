import { noVisibleDevicesError, type DeviceHealth, type DeviceVersion } from "@cohall/protocol"
import { gatewayWarning } from "./delegation.ts"

export const deviceVersions = (devices: ReadonlyArray<DeviceVersion>, localVersion: string) => ({
  local_version: localVersion,
  current: devices.filter((device) => device.version === localVersion).length,
  different: devices.filter((device) => device.version !== localVersion).length,
  devices: devices.map((device) => ({
    id: device.id,
    name: device.name,
    status: device.status,
    version: device.version,
    current: device.version === localVersion,
  })),
})

export const allDeviceHealth = (devices: ReadonlyArray<DeviceHealth>, localVersion: string) => {
  const counts = { online: 0, busy: 0, offline: 0 }
  const issues = new Map<string, number>()
  const summaries = devices.map((device) => {
    counts[device.status]++
    const warnings: string[] = []
    const warn = (issue: string, detail: string) => {
      issues.set(issue, (issues.get(issue) ?? 0) + 1)
      warnings.push(detail)
    }
    if (device.status === "offline") warn("offline", "Device is offline")
    if (device.providers.length === 0)
      warn("without a provider executable", "No provider executable is available")
    const gateway = gatewayWarning(device)
    if (gateway) warn("with an unavailable Grok Bot gateway", gateway)
    if (device.version !== localVersion)
      warn(
        "running a different Cohall version",
        `Running Cohall ${device.version}; local CLI is ${localVersion}`,
      )
    return {
      id: device.id,
      name: device.name,
      ...(device.description === undefined ? {} : { description: device.description }),
      hostname: device.hostname,
      platform: device.platform,
      architecture: device.architecture,
      status: device.status,
      version: device.version,
      providers: device.providers,
      workspaces: device.workspaces.map((workspace) => workspace.path),
      last_seen_at: device.lastSeenAt,
      ...(device.queue === undefined ? {} : { queue: device.queue }),
      warnings,
    }
  })
  const warnings = Array.from(
    issues,
    ([issue, count]) => `${count} ${count === 1 ? "device" : "devices"} ${issue}`,
  )
  if (summaries.length === 0) warnings.push(noVisibleDevicesError)
  return {
    healthy: warnings.length === 0,
    total: devices.length,
    ...counts,
    warnings,
    devices: summaries,
  }
}
