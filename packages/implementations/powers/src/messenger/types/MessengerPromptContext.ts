/**
 * MessengerPromptContext：messenger prompt 注入相关类型。
 *
 * 关键点（中文）
 * - 统一描述「当前 messenger 环境」与「入站用户信息」两类运行时事实。
 * - 两类事实都以 user message context part 进入 Session，不再写入 system prompt。
 * - 所有字段均保持可序列化，便于 context part 组装与诊断链路复用。
 */

import type { MessengerDispatchChannel } from "@/messenger/types/MessengerDispatcher.js";

/**
 * 当前 messenger 环境输入。
 *
 * 说明（中文）
 * - 描述「这条入站消息来自哪个平台会话」，只承载路由事实。
 * - 不承载用户身份字段；用户身份属于 `InboundUserInfoInput`。
 */
export interface MessengerEnvironmentPromptInput {
  /**
   * 当前会话对应的 session_id。
   *
   * 说明（中文）
   * - 对外统一使用 `session_id` 语义。
   * - 同时也是 Agent 侧 messenger action 定位本会话的稳定键。
   */
  session_id: string;

  /**
   * 当前消息来源渠道。
   *
   * 说明（中文）
   * - 例如 `telegram`、`feishu`。
   */
  channel: MessengerDispatchChannel;

  /**
   * 平台原始 chatId。
   *
   * 说明（中文）
   * - 该值仅用于路由，不应被模型当作用户身份字段理解。
   */
  chat_id: string;

  /**
   * 平台侧会话类型。
   *
   * 说明（中文）
   * - 例如 `private`、`group`、`channel`、`topic`、`c2c`。
   */
  chat_type?: string;

  /**
   * 平台 thread/topic 标识。
   *
   * 说明（中文）
   * - 仅在支持 topic/thread 的平台中提供。
   */
  thread_id?: number;

  /**
   * 当前会话展示名。
   *
   * 说明（中文）
   * - 例如群名、频道名、私聊对象名。
   * - 仅用于帮助模型理解上下文，不参与路由匹配。
   */
  chat_title?: string;
}

/**
 * 入站用户与请求元信息输入。
 */
export interface InboundUserInfoInput {
  /** 此条消息入站时由 Bot 账号确认的本人身份；缺失时不能视为本人。 */
  is_owner?: boolean;
  /**
   * 当前消息 ID。
   *
   * 说明（中文）
   * - 这是本次入站事件对应的平台消息标识。
   * - 保留在 user/request info 中，便于 reply/react 等操作定位本轮输入。
   */
  message_id?: string;

  /**
   * 当前发言用户 ID。
   *
   * 说明（中文）
   * - 来自平台侧用户标识，可能为空或不可得。
   */
  user_id?: string;

  /**
   * 当前发言用户名或昵称。
   *
   * 说明（中文）
   * - 渠道适配器按 best-effort 提供。
   */
  username?: string;

  /**
   * 当前消息接收时间。
   *
   * 说明（中文）
   * - 推荐传入 ISO8601 字符串。
   * - 为空时由构造器回退到当前系统时间。
   */
  receivedAt?: string;

  /**
   * 当前用户时区。
   *
   * 说明（中文）
   * - 仅在上游网关或客户端显式提供时传入。
   * - Telegram / Feishu 等 bot 入站通常不会直接提供该字段。
   */
  userTimezone?: string;
}
