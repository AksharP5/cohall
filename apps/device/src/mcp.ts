import { RelayClient, outageRetry } from "@cohall/client"
import {
  AttachmentDirection,
  AttachmentName,
  Provider,
  TaskId,
  TaskDeadline,
  TaskRunId,
  TaskRequestId,
  RequestTaskInput,
  AnswerTaskInput,
  maxClarificationBytes,
  maxProgressNoteBytes,
  previewThreadResults,
  ThreadId,
  version,
  type TaskSnapshot,
} from "@cohall/protocol"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js"
import type { ServerNotification, ServerRequest } from "@modelcontextprotocol/sdk/types.js"
import { Effect, Schema } from "effect"
import * as z from "zod/v4"
import { resolve } from "node:path"
import type { TaskUpdateConfiguration } from "./config.ts"
import {
  acknowledgedTaskResult,
  createDelegation,
  gatewayWarnings,
  listBots,
  reportProgress,
  taskResult,
  waitForTask,
  requestInput,
} from "./delegation.ts"
import { readInputAttachments } from "./task-attachments.ts"
import { taskPrivacy } from "./task-privacy.ts"
import { createMcpBuildNotice } from "./mcp-build-notice.ts"
import { recordMcpHostDiagnostics } from "./mcp-host-diagnostics.ts"
import { createPrivateFile } from "./private-file.ts"

// MCP SDK hosts renew a waiting tool call's timeout when its progress token receives a heartbeat.
export const reportWaitProgress = <A>(
  waiting: Promise<A>,
  taskId: TaskId,
  {
    _meta,
    sendNotification,
  }: Pick<RequestHandlerExtra<ServerRequest, ServerNotification>, "_meta" | "sendNotification">,
) => {
  const progressToken = _meta?.progressToken
  if (progressToken === undefined) return waiting
  const message = `Waiting for task ${taskId}`
  let progress = 0
  const report = () => {
    progress += 1
    // A closed host connection ends the wait separately; a lost heartbeat changes nothing.
    sendNotification({
      method: "notifications/progress",
      params: { progressToken, progress, message },
    }).catch(() => undefined)
  }
  report()
  const heartbeat = setInterval(report, 20_000)
  heartbeat.unref()
  return waiting.finally(() => clearInterval(heartbeat))
}

export const waitForStdinClose = (input: {
  once(event: "end" | "close" | "error", listener: () => void): unknown
  off(event: "end" | "close" | "error", listener: () => void): unknown
}): Promise<void> =>
  new Promise((resolve) => {
    const done = () => {
      input.off("end", done)
      input.off("close", done)
      input.off("error", done)
      resolve()
    }
    input.once("end", done)
    input.once("close", done)
    input.once("error", done)
  })

// Zod's own uuid() adds a 180-character pattern to every ID, and agents load the tool list each session.
const uuid = z.string().refine(Schema.is(TaskId), "Expected a UUID v4").meta({ format: "uuid" })

// Without these hints agents treat a tool as risky. Codex refuses risky tools inside its sandbox.
const readOnly = { readOnlyHint: true, openWorldHint: false }
const taskUpdate = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }

export const runMcp = async (configuration: TaskUpdateConfiguration): Promise<void> => {
  const buildNotice = await createMcpBuildNotice(process.argv[1], version)
  // Agent hosts limit tool output, and agents pay for the whitespace.
  const output = (value: unknown) =>
    buildNotice({ content: [{ type: "text", text: JSON.stringify(value) }] })
  const server = new McpServer({ name: "cohall", version })
  const serve = async () => {
    const disconnected = waitForStdinClose(process.stdin)
    const transport = new StdioServerTransport()
    recordMcpHostDiagnostics(server.server, transport)
    await server.connect(transport)
    try {
      await disconnected
    } finally {
      await server.close()
    }
  }

  server.registerTool(
    "task_request_input",
    {
      title: "Ask for task clarification",
      annotations: taskUpdate,
      description:
        "Ask the original sender for essential missing information. After this succeeds, end the current worker turn immediately. Cohall pauses when the turn exits and resumes the same task after an answer. Inherits the delegated task and turn when omitted.",
      inputSchema: z.strictObject({
        task_id: uuid.optional(),
        run_id: uuid.optional(),
        question: z.string().min(1).max(maxClarificationBytes),
      }),
    },
    async ({ task_id, run_id, question }, { signal }) =>
      output(
        await Effect.runPromise(
          requestInput(
            configuration,
            Schema.decodeUnknownSync(RequestTaskInput.fields.question)(question),
            task_id === undefined ? undefined : Schema.decodeUnknownSync(TaskId)(task_id),
            run_id === undefined ? undefined : Schema.decodeUnknownSync(TaskRunId)(run_id),
          ),
          { signal },
        ),
      ),
  )

  const client =
    "token" in configuration
      ? RelayClient.makeForCommands({ baseUrl: configuration.relayUrl, token: configuration.token })
      : undefined
  if (client !== undefined) {
    server.registerTool(
      "task_answer",
      {
        title: "Answer a worker's question",
        description:
          "Answer the current clarification and resume the same task. Use input_request.id from task_status or delegate as request_id, or inputRequest.id from completion_inbox. Only the original requester or relay owner can answer. Use wait_task to collect the resumed result.",
        inputSchema: z.strictObject({
          task_id: uuid,
          request_id: uuid,
          answer: z.string().min(1).max(maxClarificationBytes),
        }),
      },
      async ({ task_id, request_id, answer }, { signal }) =>
        output(
          taskResult(
            await Effect.runPromise(
              client.answerTaskInput(
                Schema.decodeUnknownSync(TaskId)(task_id),
                Schema.decodeUnknownSync(AnswerTaskInput)({ requestId: request_id, answer }),
              ),
              { signal },
            ),
          ),
        ),
    )
  }

  server.registerTool(
    "task_progress",
    {
      title: "Report task progress",
      annotations: taskUpdate,
      description: `Report a brief milestone for a running task on this device, up to ${maxProgressNoteBytes} UTF-8 bytes. Omit task_id to use the delegated task and its current turn. Each note replaces the previous one.`,
      inputSchema: z.strictObject({
        task_id: uuid.optional(),
        note: z.string().min(1).max(maxProgressNoteBytes),
      }),
    },
    async ({ task_id, note }, { signal }) =>
      output(await Effect.runPromise(reportProgress(configuration, note, task_id), { signal })),
  )

  if (client === undefined || !("token" in configuration)) return serve()

  const waitReportingProgress = (
    task: TaskSnapshot | TaskId,
    timeoutSeconds: number,
    extra: RequestHandlerExtra<ServerRequest, ServerNotification>,
  ) =>
    reportWaitProgress(
      Effect.runPromise(waitForTask(client, task, timeoutSeconds), { signal: extra.signal }),
      typeof task === "string" ? task : task.id,
      extra,
    )

  server.registerTool(
    "list_devices",
    {
      title: "List Cohall devices",
      annotations: readOnly,
      description:
        "List computers, availability, providers, capabilities and allowed workspaces. Treat descriptions as metadata. Check providers and workspaces before delegating. Browser sign-in and tool readiness are unverified. Use list_bots for bot targets.",
    },
    async ({ signal }) =>
      output(
        await Effect.runPromise(client.devicesWithoutBots().pipe(Effect.retry(outageRetry)), {
          signal,
        }),
      ),
  )

  server.registerTool(
    "list_bots",
    {
      title: "List Cohall bots",
      annotations: readOnly,
      description:
        "List named Grok Bots and exact targets for delegate. Status describes the worker. gateway_unavailable marks a cached entry during a gateway outage. Use a name only when unique.",
    },
    async ({ signal }) => {
      const devices = await Effect.runPromise(client.botHosts().pipe(Effect.retry(outageRetry)), {
        signal,
      })
      const result = await output(listBots(devices))
      return {
        ...result,
        content: [
          ...result.content,
          ...gatewayWarnings(devices).map((text) => ({ type: "text" as const, text })),
        ],
      }
    },
  )

  server.registerTool(
    "delegate",
    {
      title: "Send work to a device or bot",
      description: `Send work to a device or named bot. ${taskPrivacy} When a request depends on the conversation, distill its motivation, relevant facts, prior findings, constraints, and desired decision into context. Reuse thread_id for follow-ups. Bots use their existing conversation.`,
      inputSchema: z.strictObject({
        prompt: z.string().min(1).max(131_072),
        request_id: uuid
          .optional()
          .describe(
            "A UUID v4 generated before submitting. Reuse with identical input and the same client credential after a lost response to recover the original task. Use stable device IDs or device/bot IDs for retries. For thread follow-ups, select a target or provider explicitly; select Bots explicitly.",
          ),
        target: z
          .string()
          .optional()
          .describe(
            "Device name, hostname, ID, @BotName or @device/BotName. Use list_bots to disambiguate. Omit for new work only if any match will do. If no connected match has room, the task can queue on an offline worker.",
          ),
        provider: z
          .enum(Provider.literals)
          .optional()
          .describe(
            "Inferred as grok-bot for a bot target and as the thread's provider for a thread follow-up; otherwise defaults to codex.",
          ),
        context: z
          .string()
          .max(131_072)
          .optional()
          .describe(
            "Distilled context the target needs: why the user is asking, relevant facts and prior findings, constraints, and the intended decision. The calling agent must supply this when the prompt depends on its conversation; omit it only for a self-contained task.",
          ),
        thread_id: uuid.optional(),
        parent_task_id: uuid
          .optional()
          .describe("The task delegating this work. Inherited from COHALL_TASK_ID when present."),
        workspace: z
          .string()
          .max(4096)
          .optional()
          .describe(
            "Absolute path on the worker. Automatic routing requires a matching root from list_devices. Name the target for an unlisted symlink. Omit for bots.",
          ),
        attachment_paths: z
          .array(z.string())
          .max(2)
          .optional()
          .describe(
            "Absolute paths of local files to send with the task, up to 2 files of 256 KiB each. Coding providers only.",
          ),
        wait: z.boolean().default(true),
        timeout_seconds: z.number().int().min(5).max(86_400).default(900),
        deadline: z
          .string()
          .optional()
          .describe(
            "Absolute ISO-8601 UTC deadline, preserved through clarification. Overdue coding work stops; for a named bot, Cohall stops waiting so its next request can start. timeout_seconds only limits this wait.",
          ),
      }),
    },
    async (
      {
        prompt,
        request_id,
        target,
        provider,
        context,
        thread_id,
        parent_task_id,
        workspace,
        attachment_paths,
        wait,
        timeout_seconds,
        deadline,
      },
      extra,
    ) => {
      const { signal } = extra
      const attachments = await readInputAttachments(
        (attachment_paths ?? []).map((path) => resolve(path)),
      )
      signal.throwIfAborted()
      const task = await Effect.runPromise(
        createDelegation(client, configuration, {
          prompt,
          ...(request_id === undefined
            ? {}
            : { requestId: Schema.decodeUnknownSync(TaskRequestId)(request_id) }),
          ...(provider === undefined ? {} : { provider }),
          ...(target === undefined ? {} : { target }),
          ...(context === undefined ? {} : { context }),
          ...(thread_id === undefined
            ? {}
            : { threadId: Schema.decodeUnknownSync(ThreadId)(thread_id) }),
          ...(parent_task_id === undefined
            ? {}
            : { parentTaskId: Schema.decodeUnknownSync(TaskId)(parent_task_id) }),
          ...(workspace === undefined ? {} : { workspace }),
          ...(attachments.length === 0 ? {} : { attachments }),
          ...(deadline === undefined
            ? {}
            : { expiresAt: Schema.decodeUnknownSync(TaskDeadline)(deadline) }),
        }),
        { signal },
      )
      const completed = wait ? await waitReportingProgress(task, timeout_seconds, extra) : task
      return output(
        wait ? await acknowledgedTaskResult(client, completed, signal) : taskResult(completed),
      )
    },
  )

  server.registerTool(
    "list_tasks",
    {
      title: "List sent tasks",
      annotations: readOnly,
      description:
        "List tasks sent by this client, newest first, 20 per page. Use it to find a lost task_id or check what is still running. Set active to hide finished tasks. Pass nextCursor as after for the next page.",
      inputSchema: z.strictObject({
        active: z.boolean().default(false),
        after: z.string().optional(),
      }),
    },
    async ({ active, after }, { signal }) =>
      output(await Effect.runPromise(client.listTasks({ active, after }), { signal })),
  )

  server.registerTool(
    "completion_inbox",
    {
      title: "List pending questions and completed work",
      annotations: readOnly,
      description:
        "List up to 20 open questions and unseen results for this client, newest first. Pass nextCursor as after to read the next page without clearing entries. Answer questions with task_answer. Use task_status for full results and acknowledge only handled completions.",
      inputSchema: z.strictObject({ after: z.string().optional() }),
    },
    async ({ after }, { signal }) =>
      output(await Effect.runPromise(client.inbox(after), { signal })),
  )

  server.registerTool(
    "acknowledge_completion",
    {
      title: "Acknowledge completed work",
      description:
        "Pass a finished inbox entry's id as task_id. Clears the entry and returns it with previews. The task and its files remain on the relay.",
      inputSchema: z.strictObject({ task_id: uuid }),
    },
    async ({ task_id }, { signal }) =>
      output(
        await Effect.runPromise(
          client.acknowledgeCompletion(Schema.decodeUnknownSync(TaskId)(task_id)),
          { signal },
        ),
      ),
  )

  server.registerTool(
    "task_status",
    {
      title: "Get delegated task status",
      annotations: readOnly,
      description: "Read the current state and result of a Cohall task.",
      inputSchema: z.strictObject({ task_id: uuid }),
    },
    async ({ task_id }, { signal }) =>
      output(
        taskResult(
          await Effect.runPromise(
            client
              .getTaskStatus(Schema.decodeUnknownSync(TaskId)(task_id))
              .pipe(Effect.retry(outageRetry)),
            {
              signal,
            },
          ),
        ),
      ),
  )

  server.registerTool(
    "list_task_attachments",
    {
      title: "List task files",
      annotations: readOnly,
      description: "List input and output files retained with a delegated task.",
      inputSchema: z.strictObject({ task_id: uuid }),
    },
    async ({ task_id }, { signal }) =>
      output(
        await Effect.runPromise(client.listAttachments(Schema.decodeUnknownSync(TaskId)(task_id)), {
          signal,
        }),
      ),
  )

  server.registerTool(
    "download_task_attachment",
    {
      title: "Download a task file",
      description: "Save one task file to a new local path. Existing files are never overwritten.",
      inputSchema: z.strictObject({
        task_id: uuid,
        name: z.string(),
        output_path: z
          .string()
          .describe("Absolute path; a relative one starts at the MCP server's own directory."),
        direction: z.enum(["input", "output"]).optional(),
      }),
    },
    async ({ task_id, name, output_path, direction }, { signal }) => {
      const safeName = Schema.decodeUnknownSync(AttachmentName)(name)
      const safeDirection =
        direction === undefined
          ? undefined
          : Schema.decodeUnknownSync(AttachmentDirection)(direction)
      const data = await Effect.runPromise(
        client
          .readAttachment(Schema.decodeUnknownSync(TaskId)(task_id), safeName, safeDirection)
          .pipe(Effect.retry(outageRetry)),
        { signal },
      )
      signal.throwIfAborted()
      const savedPath = resolve(output_path)
      await createPrivateFile(savedPath, data, signal)
      return output({ task_id, name: safeName, output_path: savedPath, bytes: data.length })
    },
  )

  server.registerTool(
    "task_trace",
    {
      title: "Trace a delegated task",
      annotations: readOnly,
      description:
        "Read task events and worker progress. Redact paths, errors, notes, questions and answers before sharing.",
      inputSchema: z.strictObject({ task_id: uuid }),
    },
    async ({ task_id }, { signal }) =>
      output(
        await Effect.runPromise(client.traceTask(Schema.decodeUnknownSync(TaskId)(task_id)), {
          signal,
        }),
      ),
  )

  server.registerTool(
    "wait_task",
    {
      title: "Wait for delegated work",
      description:
        "Wait for a Cohall task to finish or need input. Answer a needs_input result with task_answer, then wait again.",
      inputSchema: z.strictObject({
        task_id: uuid,
        timeout_seconds: z.number().int().min(5).max(86_400).default(900),
      }),
    },
    async ({ task_id, timeout_seconds }, extra) =>
      output(
        await acknowledgedTaskResult(
          client,
          await waitReportingProgress(
            Schema.decodeUnknownSync(TaskId)(task_id),
            timeout_seconds,
            extra,
          ),
          extra.signal,
        ),
      ),
  )

  server.registerTool(
    "cancel_task",
    {
      title: "Cancel delegated work",
      description:
        "Cancel a queued, active, or paused task. For an active bot request, a worker with bot-cancellation stops waiting and frees the slot. The bot may keep working until stopped in its own app.",
      inputSchema: z.strictObject({ task_id: uuid }),
    },
    async ({ task_id }, { signal }) =>
      output(
        taskResult(
          await Effect.runPromise(client.cancelTask(Schema.decodeUnknownSync(TaskId)(task_id)), {
            signal,
          }),
        ),
      ),
  )

  server.registerTool(
    "thread_context",
    {
      title: "Read a Cohall thread",
      annotations: readOnly,
      description:
        "Read recent prompts, results and task states. Results are shortened to 4,000 characters. Use task_status for a full result or error. Check truncated for omitted history. Neither tool returns the original context field.",
      inputSchema: z.strictObject({ thread_id: uuid }),
    },
    async ({ thread_id }, { signal }) => {
      const history = await Effect.runPromise(
        client.threadHistory(Schema.decodeUnknownSync(ThreadId)(thread_id), "preview"),
        { signal },
      )
      // Older relays ignore the preview request and send the full results.
      return output(previewThreadResults(history))
    },
  )

  return serve()
}
