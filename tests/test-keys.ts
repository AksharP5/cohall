import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

export default async function setup() {
  // Keep fixture keys out of the user's key directory, including for subprocesses.
  const directory = await mkdtemp(join(tmpdir(), "cohall-test-keys-"))
  delete process.env.COHALL_RELAY_KEY_FILE
  process.env.COHALL_RELAY_KEY_DIR = directory
  return async () => {
    await rm(directory, { recursive: true, force: true })
  }
}
