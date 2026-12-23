/**
 * Session Block 的动作输入 Schema；由 City 统一注册和校验。
 *
 * 职责说明（中文）
 * - 单一 session 工具通过 action 选择开始、继续、查看、代答或停止准确定位且有权访问的工作会话。
 * - Schema 在模型输入边界完成校验，非法输入不会变成待处理状态。
 */
import { z } from "zod";

/** 只定位执行 Agent；省略为当前 Agent，准确 ID 不授予额外权限。 */
const target_agent = z.string().trim().min(1).optional().describe(
  "Target Agent ID from agent.list; omit for the current Agent. All sessions in this City are readable; only directly created Work Sessions can be managed.",
);

/** `session.messages` 读取有界 canonical 历史预览；原文由 Part 动作分段读取。 */
export const session_messages_input = z.strictObject({
  agent_id: target_agent,
  session_id: z.string().trim().min(1).describe("Session ID whose original messages should be read, including archived history."),
  session_type: z.enum(["chat", "work"]).describe("Category returned by check; together with session_id identifies the target."),
  archived: z.boolean().optional().describe("Expected archive state; omit or false for active history. The same permanent Session UUID is required."),
  limit: z.number().int().min(1).max(100).optional().describe("Maximum messages per page; defaults to 20. The 64 KiB result budget may return fewer."),
  before_sequence: z.number().int().min(1).optional().describe("Exclusive sequence boundary from next_before_sequence. Omit for the latest page; compact does not remove history."),
});

/** 单条消息内的 Part 列表及选定字段的原文片段，复用 canonical 消息定位。 */
export const session_part_input = z.strictObject({
  agent_id: target_agent,
  session_id: z.string().trim().min(1).describe("Target Session; use check to obtain its type."),
  session_type: z.enum(["chat", "work"]),
  archived: z.boolean().optional().describe("Expected archive state; omit or false for active history. The same permanent Session UUID is required."),
  message_id: z.string().min(1).describe("Stable canonical message ID returned by messages or a source reference."),
  message_sequence: z.number().int().min(1).describe("Stable message sequence from the source reference."),
  part_id: z.string().min(1).optional().describe("Omit to list Parts; provide with field to read one original field."),
  after_part_sequence: z.number().int().min(0).optional().describe("Exclusive Part sequence cursor for the next Part page."),
  limit: z.number().int().min(1).max(40).optional().describe("Maximum Parts per page; defaults to 20 and is also byte bounded."),
  field: z.string().min(1).optional().describe("Exact top-level Part field, such as text, input, output, error or data. JSON fields are serialized as text."),
  offset: z.number().int().min(0).optional().describe("UTF-16 code-unit offset into the original field text; defaults to 0."),
  length: z.number().int().min(1).max(4096).optional().describe("Maximum UTF-16 code units; defaults to 2048. Follow next_offset to continue."),
}).refine(input => Boolean(input.part_id) === Boolean(input.field), {
  message: "part_id and field must be provided together",
});

/** `session.archive` 归档空闲 Work 会话，不永久删除消息。 */
export const session_archive_input = z.strictObject({
  operation_id: z.string().uuid().optional().describe("Original archive operation UUID for resuming its fixed persisted subtree plan after a partial failure."),
  root_session_id: z.string().uuid().optional().describe("Expected original root record UUID; does not grant control permission."),
  agent_id: target_agent,
  session_id: z.string().trim().min(1).describe("Idle Work Session to archive. Running or queued Sessions must finish or stop first."),
});

/** `session.input` 输入：仅补充已有会话原任务范围内的工作，执行结果自动回传。 */
export const session_input_schema = z.strictObject({
  agent_id: target_agent,
  session_type: z.enum(["chat", "work"]).optional().describe("Partition from check; defaults to work."),
  session_id: z.string().trim().min(1).describe("Existing non-archived session other than the caller. Use check to find its ID and type."),
  query: z.string().trim().min(1).describe("Question for that session or continuation of its assigned work. The host identifies the sender."),
});

/** `session.start` 输入：开一条会话并交给它任务。 */
export const session_start_input = z
  .object({
    agent_id: target_agent,
    workspace_id: z.string().trim().min(1).describe(
      "Target project Workspace ID. Obtain it from context.workspaces.list; do not use the main session's private Workspace.",
    ),
    query: z.string().trim().min(1).describe(
      "Self-contained assignment with a specific goal, necessary context, scope, expected output, and completion criteria; the new session does not inherit the caller's conversation. When a Work Main delegates, describe one bounded work thread after understanding the complete task and dependencies. Do not forward the entire Main assignment unchanged. Create a new Child for a different objective instead of sending unrelated work to an existing Child with input.",
    ),
    title: z.string().trim().min(1).optional().describe(
      "Optional short title for this piece of work, used when listing sessions.",
    ),
  })
  .strict();

/** `session.check` 输入：列出全部会话，或读取其中一条。 */
export const session_check_input = z
  .object({
    agent_id: target_agent,
    session_id: z.string().trim().min(1).optional().describe(
      "Read one session in detail. Omit to list every session of this agent and their current state.",
    ),
    cursor: z.string().trim().min(1).optional().describe("List only: next_cursor returned for this Agent by check."),
    session_type: z.enum(["chat", "work"]).optional().describe("Required when session_id is supplied; omit both to list this agent's sessions."),
    archived: z.boolean().optional().describe("Expected archive state; omit or false for active history. The same permanent Session UUID is required."),
    limit: z.number().int().min(1).max(100).optional().describe(
      "Maximum sessions or messages to return. Defaults to 20.",
    ),
  })
  .strict()
  .refine(input => !input.cursor || !input.session_id, { message: "cursor is for lists only" })
  .refine((input) => Boolean(input.session_id) === Boolean(input.session_type), {
    message: "session_id and session_type must be provided together",
  }).refine(input => !input.archived || Boolean(input.session_id && input.session_type), {
    message: "archived requires session_id and session_type",
  });

/** `session.reply` 输入：代答某条会话正在等待的用户响应。 */
export const session_reply_input = z
  .object({
    agent_id: target_agent,
    session_id: z.string().trim().min(1).describe(
      "The session that raised the pending interaction.",
    ),
    interaction_id: z.string().trim().min(1).describe(
      "Pending interaction id, as returned by session({ action: 'check' }).",
    ),
    outcome: z.enum(["resolved", "denied"]).describe(
      "Resolve or deny a question using the user's actual answer. Approval operations must use the user's approval interface.",
    ),
    payload: z.record(z.string(), z.unknown()).optional().describe(
      "Public question response body with answers from the user. Approval and private-input interactions must use the original Session's trusted interface.",
    ),
    note: z.string().trim().min(1).optional().describe(
      "Optional human-readable explanation passed along with the response.",
    ),
  })
  .strict();

/** `session.stop` 输入：收回某条会话。 */
export const session_stop_input = z
  .object({
    agent_id: target_agent,
    session_id: z.string().trim().min(1).describe("The session to stop."),
  })
  .strict();
