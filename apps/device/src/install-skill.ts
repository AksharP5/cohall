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

export const installSkill = async (target: string, mode: "init" | "install" | "replace") => {
  const selected = Object.entries(skillRoots).filter(
    ([name]) => target === "all" || name === target,
  )
  if (selected.length === 0) {
    throw new Error("Skill target must be agents, claude, opencode, or all")
  }
  const installed: string[] = []
  const skipped: Array<{ path: string; reason: string }> = []
  const home = homedir()
  for (const [name, root] of selected) {
    const parts = [...root, "skills", "cohall"]
    const directory = join(home, ...parts)
    const path = join(directory, "SKILL.md")
    try {
      // A whole skill directory can be a link into a shared dotfiles repository.
      const linked = parts.some((_, index) =>
        lstatSync(join(home, ...parts.slice(0, index + 1)), {
          throwIfNoEntry: false,
        })?.isSymbolicLink(),
      )
      const file = linked ? undefined : lstatSync(path, { throwIfNoEntry: false })
      if (linked || (file !== undefined && (!file.isFile() || file.nlink !== 1))) {
        skipped.push({
          path,
          reason: "Linked or non-regular skill. Merge changes from `cohall skill` manually.",
        })
        continue
      }
      if (file === undefined) {
        await mkdir(directory, { recursive: true })
        await writeFile(path, skill, { flag: "wx", mode: 0o600 })
      } else if (
        file.size !== Buffer.byteLength(skill) ||
        (await readFile(path, "utf8")) !== skill
      ) {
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
