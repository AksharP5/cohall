import { makeTaskId } from "@cohall/protocol"
import { EventEmitter } from "node:events"
import * as FastCheck from "fast-check"
import { expect, it, vi } from "vitest"
import { reportWaitProgress, waitForStdinClose } from "./mcp.ts"

it("renews only active waits throughout the host timeout and stops on either settlement", async () => {
  vi.useFakeTimers()
  try {
    await FastCheck.assert(
      FastCheck.asyncProperty(
        FastCheck.integer({ min: 0, max: 240_000 }),
        FastCheck.uuid(),
        FastCheck.boolean(),
        FastCheck.boolean(),
        async (elapsed, token, subscribed, failed) => {
          const task = makeTaskId()
          const turn = Promise.withResolvers<string>()
          const notifications: number[] = []
          const waiting = reportWaitProgress(turn.promise, task, {
            ...(subscribed && { _meta: { progressToken: token } }),
            sendNotification: async (note) => {
              expect(note).toMatchObject({
                method: "notifications/progress",
                params: {
                  message: `Waiting for task ${task}`,
                  progressToken: token,
                  progress: notifications.length + 1,
                },
              })
              notifications.push(Date.now())
            },
          })
          const start = Date.now()
          await vi.advanceTimersByTimeAsync(elapsed)
          if (failed) {
            turn.reject(new Error("Caller cancelled"))
            await expect(waiting).rejects.toThrow("Caller cancelled")
          } else {
            turn.resolve("Finished")
            await expect(waiting).resolves.toBe("Finished")
          }
          const count = subscribed ? 1 + Math.floor(elapsed / 20_000) : 0
          await vi.advanceTimersByTimeAsync(90_000)
          expect(notifications).toEqual(Array.from({ length: count }, (_, i) => start + 20_000 * i))
        },
      ),
      { seed: 296 },
    )
  } finally {
    vi.useRealTimers()
  }
})

it.each(["end", "close", "error"] as const)(
  "resolves MCP disconnect on stdin %s and removes all listeners",
  async (event) => {
    const stdin = new EventEmitter()
    const closed = waitForStdinClose(stdin)
    stdin.emit(event, event === "error" ? new Error("EPIPE") : undefined)
    await expect(closed).resolves.toBeUndefined()
    expect(stdin.listenerCount("end")).toBe(0)
    expect(stdin.listenerCount("close")).toBe(0)
    expect(stdin.listenerCount("error")).toBe(0)
  },
)
