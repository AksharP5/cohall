import { TaskId, TaskRunId, type Task } from "@cohall/protocol"
import { Schema } from "effect"
import { readFile } from "node:fs/promises"
import { configurationPath } from "./config.ts"
import { writePrivateFile } from "./private-file.ts"

const maxStarts = 3
const LastTurn = Schema.fromJsonString(
  Schema.Struct({ turn: Schema.Union([TaskRunId, TaskId]), starts: Schema.Int }),
)

/**
 * Returns how many earlier starts of this turn were interrupted.
 *
 * A worker runs each turn once, so being handed the last turn again means the worker stopped
 * during it. Work that keeps stopping its own worker would otherwise repeat forever.
 */
export const recordTaskStart = async (task: Task): Promise<number> => {
  const path = `${configurationPath()}.last-turn`
  const turn = task.runId ?? task.id
  const previous = await readFile(path, "utf8")
    .then(Schema.decodeUnknownSync(LastTurn))
    .catch(() => undefined)
  const starts = previous?.turn === turn ? previous.starts : 0
  if (starts >= maxStarts)
    throw new Error(
      `The worker stopped ${starts} times while running this task, so it won't start it again. The task may be using up the computer's memory or restarting Cohall. Check the worker before sending it again.`,
    )
  // A full disk must not keep the worker from running tasks.
  await writePrivateFile(path, Schema.encodeSync(LastTurn)({ turn, starts: starts + 1 })).catch(
    () => undefined,
  )
  return starts
}
