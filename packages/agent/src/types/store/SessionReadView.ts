/**
 * Session 的只读持久化视图，供跨会话观察使用。
 * 不暴露写入、执行恢复或生命周期变更能力。
 */
import type { ListSessionMessagesInput, SessionInteractionRequest, SessionMessagePage } from "@downcity/type";
import type { SessionHistoryMeta } from "./SessionHistoryMeta.js";

/** 只读历史页的展示级别，执行恢复不消费摘要页。 */
export interface SessionReadMessagesInput extends ListSessionMessagesInput {
  /** full 提供完整消息；summary 精简所有工具。 */
  detail?: "summary" | "full";
}

/** 当前 Agent 已有会话的历史读取能力。 */
export interface SessionReadView {
  /** 此视图精确引用的不可变记录 UUID，与同逻辑 ID 的新活动记录不混用。 */
  session_id: string;
  /** 已校验 Agent、分类和 Session 身份的元信息快照。 */
  metadata: SessionHistoryMeta;
  /** 目标是否位于归档区，读取不会恢复为活动会话。 */
  archived: boolean;
  /** 独立读取该记录的持久化配置，不恢复执行器。 */
  configuration(): Promise<import("./SessionReadConfiguration.js").SessionReadConfiguration>;
  /** 定向读取此精确记录的实际计量及持久版本，不创建执行器。 */
  read_context_usage(): Promise<import("@downcity/type").SessionContextUsageState>;
  /** 按 sequence 分页；默认完整读取。summary 精简所有工具，保留交互。 */
  messages(input?: SessionReadMessagesInput): Promise<SessionMessagePage>;
  /** 按会话内唯一标识读取完整 Part；可同时限制所属消息，未命中明确拒绝。 */
  part(part_id: string, message_id?: string): Promise<import("@downcity/type").SessionMessage["parts"][number]>;
  /** 读取尚未处理的持久化交互，仅提供信息，不授予答复权限。 */
  interactions(): Promise<SessionInteractionRequest[]>;
}
