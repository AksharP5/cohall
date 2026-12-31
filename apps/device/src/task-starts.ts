import { TaskId, TaskRunId, type Task } from "@cohall/protocol"
import { Schema } from "effect"
import { readFile } from "node:fs/promises"
import { configurationPath } from "./config.ts"
import { writePrivateFile } from "./private-file.ts"

const maxStarts = 3
const LastTurn = Schema.fromJsonString(
  Schema.Struct({ turn: Schema.Union([TaskRunId, TaskId]), starts: Schema.Int }),
)

// A restored relay can reassign a completed turn. Remember the attempt so the
// agent checks its earlier work, but count only interrupted starts toward the limit.
export const recordTaskStart = async (task: Task) => {
  const path = `${configurationPath()}.last-turn`
  const turn = task.runId ?? task.id
  const previous = await readFile(path, "utf8")
    .then(Schema.decodeUnknownSync(LastTurn))
    .catch(() => undefined)
  const repeated = previous?.turn === turn
  const starts = repeated ? previous.starts : 0
  if (starts >= maxStarts)
    throw new Error(
      `The worker stopped ${starts} times while running this task, so it won't start it again. The task may be using up the computer's memory or restarting Cohall. Check the worker before sending it again.`,
    )
  // A full disk must not keep the worker from running tasks.
  const save = (starts: number) =>
    writePrivateFile(path, Schema.encodeSync(LastTurn)({ turn, starts })).catch(() => undefined)
  await save(starts + 1)
  return { repeated, finish: () => save(0) }
}
