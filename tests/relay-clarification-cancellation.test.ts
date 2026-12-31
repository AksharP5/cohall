import { makeDeadlineDue, testDevice } from "../apps/relay/src/test-fixtures.ts"
import { startRelay, stop } from "../apps/relay/src/test-process.ts"
import { RelayClient } from "../packages/client/src/index.ts"
import {
  AnswerTaskInput,
  RequestTaskInput,
  SocketEvent,
  Timestamp,
  taskDeadlineError,
} from "../packages/protocol/src/index.ts"
import { Effect, Schema } from "effect"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { WebSocket } from "ws"

it("settles cancellation and deadlines for paused and queued clarification turns offline", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cohall-clarification-cancellation-"))
  const token = "clarification-cancellation-owner-token".padEnd(64, "0")
  const { relay, baseUrl } = await startRelay(directory, token)
  const client = RelayClient.make({ baseUrl, token })
  const device = testDevice({
    name: "clarification-worker",
    capabilities: [
      { id: "task-clarification", label: "Clarification" },
      { id: "task-deadlines", label: "Deadlines" },
    ],
  })
  let worker: WebSocket | undefined
  try {
    const socket = new WebSocket(`${baseUrl.replace("http", "ws")}/ws/device`)
    worker = socket
    const send = (event: SocketEvent) => socket.send(JSON.stringify(event))
    socket.on("message", (data) => {
      const event = Schema.decodeUnknownSync(SocketEvent)(JSON.parse(data.toString()))
      if (event._tag === "Connected") send({ _tag: "DeviceHello", device })
      if (event._tag === "TaskAssigned" && event.task.runId !== undefined) {
        send({ _tag: "TaskAccepted", taskId: event.task.id, runId: event.task.runId })
        send({
          _tag: "TaskInputRequested",
          taskId: event.task.id,
          runId: event.task.runId,
          question: RequestTaskInput.fields.question.make("Which branch?"),
        })
      }
    })
    await once(socket, "open")
    send({ _tag: "Authenticate", token })
    await vi.waitFor(async () => {
      expect((await Effect.runPromise(client.devices()))[0]?.status).toBe("online")
    })
    const expiresAt = Timestamp.make(new Date(Date.now() + 60_000).toISOString())
    const ask = (prompt: string, deadline?: Timestamp) =>
      client
        .createTask({
          targetDeviceId: device.id,
          prompt,
          ...(deadline ? { expiresAt: deadline } : {}),
        })
        .pipe(Effect.flatMap((task) => client.getTask(task.id, 10)))
    const [cancelAfterAnswer, expireAfterAnswer, cancelPaused, expirePaused] =
      await Effect.runPromise(
        Effect.all([
          ask("Cancel after answering"),
          ask("Expire after answering", expiresAt),
          ask("Cancel while paused"),
          ask("Expire while paused", expiresAt),
        ]),
      )
    for (const task of [cancelAfterAnswer, expireAfterAnswer, cancelPaused, expirePaused])
      expect(task.status).toBe("needs_input")
    socket.close()
    await vi.waitFor(async () => {
      expect((await Effect.runPromise(client.devices()))[0]?.status).toBe("offline")
    })
    for (const task of [cancelAfterAnswer, expireAfterAnswer]) {
      const question = task.clarifications?.at(-1)
      if (question === undefined) throw new Error("Expected a clarification question")
      const answered = await Effect.runPromise(
        client.answerTaskInput(task.id, {
          requestId: question.id,
          answer: AnswerTaskInput.fields.answer.make("main"),
        }),
      )
      expect(answered.status).toBe("queued")
      expect(answered.expiresAt).toBe(task.expiresAt)
    }

    for (const task of [cancelAfterAnswer, cancelPaused]) {
      expect(await Effect.runPromise(client.cancelTask(task.id))).toMatchObject({
        status: "cancelled",
        completedAt: expect.any(String),
      })
    }
    expect(makeDeadlineDue(directory, expiresAt)).toBe(2)
    // A paused task already counts as settled. Wait on the queued turn first.
    for (const task of [expireAfterAnswer, expirePaused]) {
      expect(await Effect.runPromise(client.getTask(task.id, 10))).toMatchObject({
        status: "failed",
        error: taskDeadlineError,
        completedAt: expect.any(String),
      })
    }
    expect((await Effect.runPromise(client.inbox())).items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: cancelAfterAnswer.id, status: "cancelled" }),
        expect.objectContaining({ id: cancelPaused.id, status: "cancelled" }),
        expect.objectContaining({ id: expireAfterAnswer.id, status: "failed" }),
        expect.objectContaining({ id: expirePaused.id, status: "failed" }),
      ]),
    )
  } finally {
    worker?.terminate()
    await stop(relay)
    await rm(directory, { recursive: true, force: true })
  }
})
