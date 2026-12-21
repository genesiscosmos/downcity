/**
 * Composer 上下文 checkpoint 派生类型。
 *
 * checkpoint 记录「累计摘要已经覆盖到哪个 canonical Part」，属于 Composer 自己的派生
 * 数据：可以随时删除并从 canonical history 重新累积，不参与 Session Message 语义。
 */

import type {
  SessionAgentMessagePart,
  SessionMessage,
  SessionUserMessagePart,
} from "@downcity/type";

/** Part 级累计摘要 checkpoint。 */
export interface ContextCheckpointRow {
  /** checkpoint 稳定标识。 */
  checkpoint_id: string;
  /** 边界所属 Message 标识。 */
  through_message_id: string;
  /** 边界所属 Message sequence。 */
  through_message_sequence: number;
  /** 边界 Part sequence；边界可以落在单个 Message 内部。 */
  through_part_sequence: number;
  /** Composer 按 schema_version 编解码的摘要载荷。 */
  summary: string;
  /** 生成派生结果时的 schema 版本；读取仅采用匹配当前派生版本的记录。 */
  schema_version: number;
  /** 派生记录创建时间。 */
  created_at: number;
}

/** 可参与摘要的稳定 Part 及其 canonical 位置。 */
export interface StableContextPart {
  /** Part 所属完整 Message。 */
  message: SessionMessage;
  /** 具体 canonical Part。 */
  part: SessionUserMessagePart | SessionAgentMessagePart;
}

/** 不可拆分的摘要源单元；part 始终指向 parts 的最后一项，复用 checkpoint 位置协议。 */
export interface StableContextUnit extends StableContextPart {
  /** 完整 User Message、完整模型 Step 或独立 input 的连续 Parts；不可按预算拆开。 */
  parts: readonly (SessionUserMessagePart | SessionAgentMessagePart)[];
}

/** 随摘要原子保存的历史原文。仅包含模型可见的文本，不复制附件、回调或其他宿主元数据。 */
export interface RetainedContextInput {
  /** 真人消息及显式选择的运行时事件分别计费，事件不能挤掉用户原话。 */
  kind: "user" | "runtime";
  /** 真人消息的 message_id 或运行时事件的 input_id，用于精确定位来源。 */
  id: string;
  /** 对应 canonical Turn；供恢复时区分当轮输入与跨轮历史。 */
  turn_id?: string;
  /** 用户原文或包含来源标记的 runtime_input 投影。 */
  text: string;
}

/** 默认 Composer 在存储边界解码后的 checkpoint。 */
export interface AdaptiveContextCheckpoint extends ContextCheckpointRow {
  /** 按时间升序的已覆盖输入；与边界后的消息集合不相交。 */
  retained: RetainedContextInput[];
}
