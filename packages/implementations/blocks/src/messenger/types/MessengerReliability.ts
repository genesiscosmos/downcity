/** Messenger Conversation、Inbox、Outbox 与 Activity 的持久化类型。 */

import type { MessengerProvider } from "./MessengerAccount.js";

/** Conversation 当前是否接受新的消息执行。 */
export type MessengerConversationStatus = "active" | "paused";

/** 一个外部会话到 Agent Session 的稳定映射。 */
export interface MessengerConversationRecord {
  /** Messenger Block 内部稳定 Conversation ID。 */
  conversation_id: string;
  /** Conversation 所属 Bot Account。 */
  account_id: string;
  /** 平台原始会话 ID。 */
  external_chat_id: string;
  /** 平台会话类型。 */
  chat_type: string;
  /** 可选的平台 Thread/Topic ID。 */
  thread_id?: string;
  /** 最近观测到的会话标题。 */
  title?: string;
  /** 当前负责执行的 Agent。 */
  agent_id: string;
  /** 当前外部聊天独有的 Channel Session，归 agent_id 所指 Agent 所有。 */
  session_id: string;
  /** 当前 Conversation 状态。 */
  status: MessengerConversationStatus;
  /** 最近收到消息的 Unix 毫秒时间。 */
  last_message_at?: number;
  /** 创建时间。 */
  created_at: number;
  /** 最近更新时间。 */
  updated_at: number;
}

/** Connector 交给 Messenger Runtime 的标准化入站消息。 */
export interface MessengerInboundMessage {
  /** 此条消息入站时由 Bot 账号确认的本人身份；缺失时不能视为本人。 */
  is_owner?: boolean;
  /** 已授权提及携带的同群发言与引用快照；独立于当前发言者的身份和请求正文。 */
  group_context?: string;
  /** 可靠投递所需的附件快照键，不包含平台 URL 或文件正文。 */
  files?: import("../runtime/InboundFiles.js").InboundFile[];
  /** 收到该消息的 Bot Account。 */
  account_id: string;
  /** 当前消息的平台类型。 */
  provider: MessengerProvider;
  /** 平台消息稳定 ID，用于幂等去重。 */
  external_message_id: string;
  /** 平台原始会话 ID。 */
  external_chat_id: string;
  /** 平台会话类型。 */
  chat_type: string;
  /** 可选的平台 Thread/Topic ID。 */
  thread_id?: string;
  /** 外部发送者稳定 ID。 */
  sender_id: string;
  /** 外部发送者展示名称。 */
  sender_name?: string;
  /** 最近观测到的会话标题。 */
  title?: string;
  /** 标准化后的用户文本。 */
  text: string;
  /** 平台消息接收时间。 */
  received_at: number;
}

/** Inbox 消息处理状态。 */
export type MessengerInboxStatus =
  | "received"
  | "pending"
  | "processing"
  | "processed"
  | "retry_wait"
  | "failed";

/** Messenger Inbox 中的一条可靠入站记录。 */
export interface MessengerInboxRecord {
  /** Inbox 内部稳定 ID。 */
  inbound_id: string;
  /** 收到消息的 Bot Account。 */
  account_id: string;
  /** 平台消息稳定 ID。 */
  external_message_id: string;
  /** 解析完成后的 Conversation ID。 */
  conversation_id?: string;
  /** 完整标准化消息。 */
  message: MessengerInboundMessage;
  /** 当前处理状态。 */
  status: MessengerInboxStatus;
  /** 已经尝试执行的次数。 */
  attempt_count: number;
  /** 最早允许再次领取的时间。 */
  available_at: number;
  /** 当前处理 lease 的过期时间。 */
  lease_expires_at?: number;
  /** 最近一次处理错误。 */
  error?: string;
  /** 创建时间。 */
  created_at: number;
  /** 最近更新时间。 */
  updated_at: number;
}

/** Outbox 支持的平台操作。 */
export type MessengerDeliveryOperation = "message" | "reaction";

/** Outbox 投递状态。 */
export type MessengerOutboxStatus =
  | "pending"
  | "sending"
  | "retry_wait"
  | "delivered"
  | "failed";

/** Messenger Outbox 中的一条可靠外发记录。 */
export interface MessengerOutboxRecord {
  /** Outbox 内部稳定 ID。 */
  delivery_id: string;
  /** 负责发送的 Bot Account。 */
  account_id: string;
  /** 自动回复的来源 Conversation；主动发送没有此关联。 */
  conversation_id?: string;
  /** 需要执行的平台操作。 */
  operation: MessengerDeliveryOperation;
  /** 发送操作需要的 JSON 数据。 */
  payload: Record<string, unknown>;
  /** 当前投递状态。 */
  status: MessengerOutboxStatus;
  /** 已经尝试投递的次数。 */
  attempt_count: number;
  /** 最早允许投递的时间。 */
  available_at: number;
  /** 当前发送 lease 的过期时间。 */
  lease_expires_at?: number;
  /** 平台返回的消息 ID。 */
  external_message_id?: string;
  /** 最近一次投递错误。 */
  error?: string;
  /** 创建时间。 */
  created_at: number;
  /** 最近更新时间。 */
  updated_at: number;
}

/**
 * 可靠外发被受理后的回执。
 *
 * 关键点（中文）
 * - 这是“受理”回执，不是“送达”回执：`delivery_id` 已可靠入队，但尚未确认平台送达。
 * - 需要确认真实送达结果时，用 `delivery_id` 查询 Outbox 记录，不要把受理当送达。
 */
export interface MessengerDeliveryAcceptance {
  /** Outbox 内部稳定投递 ID，用于后续查询真实投递结果。 */
  delivery_id: string;
  /** 受理时 Outbox 记录的初始状态，取自真实记录而非硬编码。 */
  status: MessengerOutboxStatus;
}

/** Messenger Activity 事件类型。 */
export type MessengerActivityType =
  | "account_started"
  | "account_stopped"
  | "account_error"
  | "account_reconnecting"
  | "account_recovered"
  | "message_received"
  | "inbound_audit"
  | "access_blocked"
  | "turn_started"
  | "turn_completed"
  | "turn_failed"
  | "delivery_completed"
  | "delivery_failed";

/** Desktop 可展示的一条 Messenger Activity。 */
export interface MessengerActivityRecord {
  /** Activity 稳定 ID。 */
  activity_id: string;
  /** 相关 Bot Account。 */
  account_id: string;
  /** 相关 Conversation。 */
  conversation_id?: string;
  /** 事件类型。 */
  type: MessengerActivityType;
  /** 不包含密钥和完整消息正文的结构化详情。 */
  detail: Record<string, unknown>;
  /** 事件创建时间。 */
  created_at: number;
}
