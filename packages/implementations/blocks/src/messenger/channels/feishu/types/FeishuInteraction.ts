/** 飞书交互卡片的最小事件与响应类型，身份字段仅来自平台事件。 */

/** 飞书 card.action.trigger 经 EventDispatcher 解包后的事件。 */
export interface FeishuCardActionEvent {
  /** 飞书提供的消息与聊天上下文，不从按钮值读取身份。 */
  context?: {
    /** 被操作的卡片消息 ID。 */
    open_message_id?: string;
    /** 卡片所在聊天 ID。 */
    open_chat_id?: string;
  };
  /** 飞书认证的实际点击用户。 */
  operator?: {
    /** 应用范围用户 ID，和普通入站消息使用相同身份空间。 */
    open_id?: string;
  };
  /** 用户点击的卡片组件信息。 */
  action?: {
    /** 渲染时写入的不透明按钮数据；不允许包含或覆盖认证身份。 */
    value?: {
      /** Runtime 提供的短回调值。 */
      value?: string;
    };
  };
}

/** 直接返回给飞书 WS 回调的提示信息。 */
export interface FeishuCardActionResponse {
  /** 点击者可见的轻提示；卡片的最终状态由 Runtime 单独更新。 */
  toast: {
    /** 提示级别。 */
    type: "info" | "error";
    /** 提示正文。 */
    content: string;
  };
}

/** SDK 创建、更新消息的最小响应。 */
export interface FeishuInteractionMessageResult {
  /** 平台业务状态，0 表示成功。 */
  code?: number;
  /** 平台错误说明。 */
  msg?: string;
  /** 创建消息后返回的定位信息。 */
  data?: {
    /** 真实平台消息 ID。 */
    message_id?: string;
  };
}

/** SDK 查询聊天信息的最小响应。 */
export interface FeishuInteractionChatResult {
  /** 平台业务状态，0 表示成功。 */
  code?: number;
  /** 聊天类型数据，不使用 chat_type 的公开/私有可见性字段判断私聊。 */
  data?: {
    /** p2p 为私聊，group/topic 为群聊。 */
    chat_mode?: string;
  };
}
