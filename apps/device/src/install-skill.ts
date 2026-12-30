import { lstatSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import skill from "../../../skills/cohall/SKILL.md" with { type: "text" }

const skillRoots = {
  agents: [".agents"],
  claude: [".claude"],
  opencode: [".config", "opencode"],
}

const inspectSkill = async (root: ReadonlyArray<string>) => {
  const home = homedir()
  const parts = [...root, "skills", "cohall"]
  const directory = join(home, ...parts)
  const path = join(directory, "SKILL.md")
  // A whole skill directory can be a link into a shared dotfiles repository.
  const linked = parts.some((_, index) =>
    lstatSync(join(home, ...parts.slice(0, index + 1)), {
      throwIfNoEntry: false,
    })?.isSymbolicLink(),
  )
  const file = linked ? undefined : lstatSync(path, { throwIfNoEntry: false })
  if (linked || (file !== undefined && (!file.isFile() || file.nlink !== 1))) {
    return { directory, state: "linked" } as const
  }
  if (file === undefined) return { directory, state: "missing" } as const
  const standard =
    file.size === Buffer.byteLength(skill) && (await readFile(path, "utf8")) === skill
  return { directory, state: standard ? "standard" : "different" } as const
}

/** Copies this version installed that nobody has edited or linked since. */
export const standardSkills = async (): Promise<ReadonlyArray<string>> => {
  const names: string[] = []
  for (const [name, root] of Object.entries(skillRoots)) {
    const { state } = await inspectSkill(root).catch(() => ({ state: "unreadable" }))
    if (state === "standard") names.push(name)
  }
  return names
}

export const installSkill = async (target: string, mode: "init" | "install" | "replace") => {
  const selected = Object.entries(skillRoots).filter(
    ([name]) => target === "all" || name === target,
  )
  if (selected.length === 0) {
    throw new Error("Skill target must be agents, claude, opencode, or all")
  }
  const installed: string[] = []
  const skipped: Array<{ path: string; reason: string }> = []
  for (const [name, root] of selected) {
    const path = join(homedir(), ...root, "skills", "cohall", "SKILL.md")
    try {
      const { directory, state } = await inspectSkill(root)
      if (state === "linked") {
        skipped.push({
          path,
          reason: "Linked or non-regular skill. Merge changes from `cohall skill` manually.",
        })
        continue
      }
      if (state === "missing") {
        await mkdir(directory, { recursive: true })
        await writeFile(path, skill, { flag: "wx", mode: 0o600 })
      }
      if (state === "different") {
        if (mode !== "replace") {
          skipped.push({
            path,
            reason: `Existing skill differs. Compare with \`cohall skill\` before running \`cohall skill install ${name} --replace\`.`,
          })
          continue
        }
        const { writePrivateFile } = await import("./private-file.ts")
        await writePrivateFile(path, skill)
      }
      installed.push(path)
    } catch (cause) {
      // Pairing already succeeded. A read-only agent directory must not prevent service setup.
      if (mode !== "init" || !(cause instanceof Error)) throw cause
      skipped.push({ path, reason: cause.message })
    }
  }
  return { installed, ...(skipped.length > 0 ? { skipped_skills: skipped } : {}) }
}
