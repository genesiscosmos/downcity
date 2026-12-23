/**
 * Messenger block 交互类型定义。
 *
 * 关键点（中文）
 * - 统一描述 messenger block runtime 与 block 之间的扩展 payload。
 * - messenger block runtime 负责定义结构，block 只消费这些稳定字段。
 * - 字段全部保持 Json 兼容，避免把函数或运行时私有对象塞进 block 点。
 */

import type { MessengerDispatchChannel } from "@/messenger/types/MessengerDispatcher.js";

/**
 * messenger 入站附件类型。
 */
export type MessengerBlockAttachmentKind =
  | "document"
  | "photo"
  | "voice"
  | "audio"
  | "video"
  | "unknown";

/**
 * messenger block 可见的入站附件描述。
 */
export interface MessengerBlockAttachment {
  /**
   * 当前消息来源渠道。
   */
  channel: MessengerDispatchChannel;
  /**
   * 归一化后的附件类型。
   */
  kind: MessengerBlockAttachmentKind;
  /**
   * 附件本地绝对路径。
   *
   * 说明（中文）
   * - 若 messenger block runtime 尚未把附件落地，则该字段可为空。
   * - 依赖本地文件的 block 应在缺失时跳过处理。
   */
  path?: string;
  /**
   * 附件展示描述。
   */
  desc?: string;
  /**
   * 附件文件名。
   */
  fileName?: string;
  /**
   * MIME 类型。
   */
  contentType?: string;
  /**
   * 平台附件 ID。
   */
  attachmentId?: string;
}

/**
 * messenger 入站增强输入。
 */
export interface MessengerInboundAugmentInput {
  /**
   * 当前消息来源渠道。
   */
  channel: MessengerDispatchChannel;
  /**
   * 当前会话 ID。
   */
  chatId: string;
  /**
   * 当前消息所属会话类型。
   */
  chatType?: string;
  /**
   * 当前 lane / context 对应键。
   */
  chat_key?: string;
  /**
   * 当前消息 ID。
   */
  message_id?: string;
  /**
   * messenger block runtime 已生成的附件文本块。
   *
   * 说明（中文）
   * - 一般是 `<file ...>` 标签拼接后的结果。
   */
  attachmentText?: string;
  /**
   * messenger block runtime 已抽取的正文文本。
   */
  body_text?: string;
  /**
   * block 追加的中间文本块。
   *
   * 说明（中文）
   * - pipeline 默认在这里继续追加内容，例如语音转写。
   */
  blockSections?: string[];
  /**
   * 归一化后的附件列表。
   */
  attachments: MessengerBlockAttachment[];
}

/**
 * messenger 回复前文本管道输入。
 */
export interface MessengerReplyDispatchInput {
  /**
   * 当前消息来源渠道。
   */
  channel?: MessengerDispatchChannel;
  /**
   * 当前会话 key。
   */
  chat_key: string;
  /**
   * 目标会话 ID。
   */
  chatId?: string;
  /**
   * 目标消息 ID。
   */
  message_id?: string;
  /**
   * 当前回复文本。
   */
  text: string;
  /**
   * 当前回复阶段。
   */
  phase: "step" | "final" | "error";
  /**
   * 当前分发模式。
   */
  mode: "direct" | "fallback";
}

/**
 * messenger 回复后事件输入。
 */
export interface MessengerReplyEffectInput {
  /**
   * 当前消息来源渠道。
   */
  channel?: MessengerDispatchChannel;
  /**
   * 当前会话 key。
   */
  chat_key: string;
  /**
   * 目标会话 ID。
   */
  chatId?: string;
  /**
   * 目标消息 ID。
   */
  message_id?: string;
  /**
   * 最终尝试发送的文本。
   */
  text: string;
  /**
   * 当前回复阶段。
   */
  phase: "step" | "final" | "error";
  /**
   * 当前分发模式。
   */
  mode: "direct" | "fallback";
  /**
   * 本次发送是否成功。
   */
  success: boolean;
  /**
   * 错误信息。
   */
  error?: string;
}

/**
 * messenger 入队前管道输入。
 */
export interface MessengerEnqueuePipelineInput {
  /**
   * 入队类型。
   */
  kind: "exec" | "audit";
  /**
   * 当前消息来源渠道。
   */
  channel: MessengerDispatchChannel;
  /**
   * 当前 lane / context 键。
   */
  chat_key: string;
  /**
   * 目标会话 ID。
   */
  chatId: string;
  /**
   * 当前消息文本。
   */
  text: string;
  /**
   * 会话类型。
   */
  chatType?: string;
  /**
   * 线程 ID。
   */
  threadId?: number;
  /**
   * 消息 ID。
   */
  message_id?: string;
  /**
   * 发送者 ID。
   */
  actorId?: string;
  /**
   * 发送者名称。
   */
  actorName?: string;
  /**
   * 附加元信息。
   */
  extra?: Record<string, unknown>;
}

/**
 * messenger 入队后事件输入。
 */
export interface MessengerEnqueueEffectInput extends MessengerEnqueuePipelineInput {
  /**
   * 队列项 ID。
   */
  itemId: string;
  /**
   * 当前 lane 排队位置。
   */
  lanePosition: number;
}
