import { basename } from "node:path"
import { defineConfig } from "vitest/config"
import { BaseSequencer, type TestSpecification } from "vitest/node"

const linuxRunner = process.platform === "linux" && process.env.GITHUB_ACTIONS === "true"

// Cold runs sort by file size. Start the small relay tests with real timers
// while other workers still have work to do.
class RelayFirst extends BaseSequencer {
  override async sort(files: TestSpecification[]) {
    const ordered = await super.sort(files)
    if (!linuxRunner && !this.ctx.config.shard) return ordered
    const priority = (test: TestSpecification) =>
      Number(basename(test.moduleId).startsWith("relay-"))
    return ordered.sort((a, b) => priority(b) - priority(a))
  }
}

export default defineConfig({
  test: {
    globalSetup: ["./tests/test-keys.ts"],
    // Both PR shards and the full release suite wait on real relay deadlines.
    ...(linuxRunner ? { maxWorkers: 6 } : {}),
    sequence: { sequencer: RelayFirst },
    hookTimeout: 15_000,
    testTimeout: 30_000,
  },
})
