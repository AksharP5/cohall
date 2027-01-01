import { readFile } from "node:fs/promises"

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

export const ownsPrivateGroup = async (uid: number, gid: number): Promise<boolean> => {
  const files = await Promise.all([
    readFile("/etc/passwd", "utf8"),
    readFile("/etc/group", "utf8"),
  ]).catch(() => undefined)
  return files !== undefined && isPrivateGroup(uid, gid, ...files)
}
