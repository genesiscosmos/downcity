/**
 * 普通请求和 Compact 候选共用唯一历史投影。摘要追加到冻结的基础系统块之后，
 * 旧输入引用由 Checkpoint 决定，运行时参考只附在本步末尾。测量不调用模型或执行工具。
 */
import type { SessionMessage, SessionHookContextBlock } from "@downcity/type";
import type { AdaptiveContextCheckpoint } from "@/types/session/ContextCheckpoint.js";
import type { AgentSessionSystemBlock } from "@/types/agent/SessionTypes.js";
import { session_messages_to_model_messages } from "@/model/messages/SessionModelMessages.js";
import { slice_messages_after_checkpoint } from "./HistorySlice.js";
import { retained_context_messages } from "./ContextRetention.js";
import { inject_block_context } from "@/session/context/projection/ModelProjection.js";

/** 候选尚未取得存储 ID；只用边界及实际持久化的正文参与投影。 */
export type ContextProjection = Pick<AdaptiveContextCheckpoint,
  "through_message_sequence" | "through_part_sequence" | "summary" | "retained">;

/** 重放边界之后的原始消息，保持工具输入、首次披露结果与原始顺序。 */
export async function project_context(
  history: readonly SessionMessage[], checkpoint: ContextProjection | null,
  project_root: string | undefined, attachment_root: string | undefined,
  fragments: readonly SessionHookContextBlock[],
) {
  const tail = checkpoint ? slice_messages_after_checkpoint(history, checkpoint) : history;
  const messages = await session_messages_to_model_messages(tail, project_root, attachment_root);
  const context_system_blocks: AgentSessionSystemBlock[] = checkpoint?.summary.trim() ? [{
    source: "session", name: "context-summary",
    content: `<session-context-summary>\n${checkpoint.summary}\n</session-context-summary>`,
  }] : [];
  const projected = inject_block_context(messages, fragments);
  return {
    context_system_blocks,
    trailing_block_context: projected.length > messages.length,
    messages: [...retained_context_messages(checkpoint?.retained ?? []), ...projected],
  };
}
