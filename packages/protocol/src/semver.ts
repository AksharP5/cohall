const semanticVersion =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

export const parseVersion = (value: string) => {
  const [, major, minor, patch, prerelease] = semanticVersion.exec(value) ?? []
  if (major === undefined || minor === undefined || patch === undefined) return undefined
  const identifiers = prerelease?.split(".") ?? []
  if (identifiers.some((part) => /^0\d+$/.test(part))) return undefined
  return {
    core: [major, minor, patch] as const,
    prerelease: identifiers,
  }
}

type Version = NonNullable<ReturnType<typeof parseVersion>>

// Numeric identifiers have no leading zeroes, so digit count decides before lexical order.
const compareDigits = (a: string, b: string): number =>
  a.length !== b.length ? Math.sign(a.length - b.length) : a === b ? 0 : a > b ? 1 : -1

export const compareParsedVersions = (a: Version, b: Version): number => {
  for (const [index, part] of a.core.entries()) {
    const other = b.core[index]
    if (other !== undefined && part !== other) return compareDigits(part, other)
  }
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    return Number(b.prerelease.length > 0) - Number(a.prerelease.length > 0)
  }
  for (let index = 0; index < Math.max(a.prerelease.length, b.prerelease.length); index += 1) {
    const part = a.prerelease[index]
    const other = b.prerelease[index]
    if (part === undefined) return -1
    if (other === undefined) return 1
    if (part === other) continue
    const numeric = /^\d+$/.test(part)
    const otherNumeric = /^\d+$/.test(other)
    if (numeric !== otherNumeric) return numeric ? -1 : 1
    return numeric ? compareDigits(part, other) : part > other ? 1 : -1
  }
  return 0
}

export const compareVersions = (left: string, right: string): number => {
  const a = parseVersion(left)
  const b = parseVersion(right)
  if (!a || !b) throw new Error(`Could not safely compare Cohall versions ${left} and ${right}`)
  return compareParsedVersions(a, b)
}
