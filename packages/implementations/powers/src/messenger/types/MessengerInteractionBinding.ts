/**
 * Messenger 原交互与外部回答的持久化绑定。
 * 保存精确来源、题目消息、预期回答身份与实际回答审计，不创建独立的审批事实。
 */
import type { PowerInteractionReference } from "@downcity/city/power";
import type { SessionInteractionAnswer } from "@downcity/type";

/** 平台交互投影的本地记录；原 Session 是终态的唯一事实源。 */
export interface MessengerInteractionBinding {
  /** 不可猜测的按钮绑定标识。 */
  binding_id: string;
  /** 原请求所属 Agent。 */
  agent_id: string;
  /** 原 Session、Turn 与 Interaction 的完整引用。 */
  reference: PowerInteractionReference;
  /** 产生外部请求的原始 Agent。 */
  source_agent_id: string;
  /** 原始外部请求的 Session，不随子会话或 Conversation reset 漂移。 */
  source_session_id: string;
  /** 原始外部请求的精确 Turn。 */
  source_turn_id: string;
  /** 外部路由所属账号。 */
  account_id: string;
  /** 固定路由所属 Conversation。 */
  conversation_id: string;
  /** 关联的全部原始 Inbox 请求。 */
  inbound_ids: string[];
  /** 唯一允许回答的原始发送者身份。 */
  user_id: string;
  /** 外部聊天标识，不作为用户身份。 */
  chat_id: string;
  /** Access 使用的原聊天类型。 */
  chat_type: string;
  /** 可选平台话题。 */
  thread_id?: string;
  /** 原始来源消息，供题目挂回复。 */
  reply_to_message_id: string;
  /** 已确认发送的全部题目消息，含前序问题。 */
  message_ids: string[];
  /** 当前题号；一次只展示一题。 */
  question_index: number;
  /** 尚未提交到原 Session 的完整回答草稿。 */
  answers: SessionInteractionAnswer[];
  /** 当前多选的选项值集合。 */
  selected: string[];
  /** 本地状态；closed 表示按钮不再接受动作。 */
  state: "pending" | "host" | "closed";
  /** 展示阶段；sending 在崩溃后不能自动重复创建消息。 */
  delivery_state: "ready" | "sending" | "sent" | "uncertain";
  /** 最近一次需要渲染的内容签名。 */
  rendered_text?: string;
  /** 当前实际处理过的回答者；不能由按钮载荷提供。 */
  answered_by?: string;
  /** 最近回答的宿主接收时间。 */
  answered_at?: number;
  /** 本题已消费的平台事件，重投不会反向修改选择。 */
  processed_events: string[];
  /** 原请求终态或本地不可响应原因。 */
  closed_reason?: string;
}

