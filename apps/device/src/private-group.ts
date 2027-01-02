import { readFile, stat } from "node:fs/promises"

// Ubuntu, Debian, and Fedora give each user a group of their own, and Ubuntu makes new files writable by it.
export const isPrivateGroup = (
  uid: number,
  gid: number,
  passwd: string,
  group: string,
): boolean => {
  const users = passwd.split("\n").map((line) => line.split(":"))
  const groups = group
    .split("\n")
    .map((line) => line.split(":"))
    .filter(([, , id]) => id === String(gid))
  const members = users.filter(([, , , primary]) => primary === String(gid))
  const [name] = members[0] ?? []
  return (
    groups.length > 0 &&
    members.length > 0 &&
    members.every(([, , id]) => id === String(uid)) &&
    groups.every(([, , , extra = ""]) => extra === "" || extra === name)
  )
}

interface CachedPrivateGroups {
  readonly stamp: string
  readonly passwd: string
  readonly group: string
  readonly results: Map<string, boolean>
}

let cached: CachedPrivateGroups | undefined

export const ownsPrivateGroup = async (uid: number, gid: number): Promise<boolean> => {
  const stats = await Promise.all([stat("/etc/passwd"), stat("/etc/group")]).catch(() => undefined)
  if (stats === undefined) return false
  const stamp = `${stats[0].mtimeMs}:${stats[0].size}:${stats[1].mtimeMs}:${stats[1].size}`
  if (cached === undefined || cached.stamp !== stamp) {
    const files = await Promise.all([
      readFile("/etc/passwd", "utf8"),
      readFile("/etc/group", "utf8"),
    ]).catch(() => undefined)
    if (files === undefined) return false
    cached = { stamp, passwd: files[0], group: files[1], results: new Map() }
  }
  const key = `${uid}:${gid}`
  const existing = cached.results.get(key)
  if (existing !== undefined) return existing
  const result = isPrivateGroup(uid, gid, cached.passwd, cached.group)
  cached.results.set(key, result)
  return result
}
