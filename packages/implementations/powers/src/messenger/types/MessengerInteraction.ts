/**
 * Messenger 交互展示与平台回调协议。
 * 平台只携带不可猜测的绑定令牌和外部回答身份；原 Session 引用与权限校验由 Runtime 持有。
 * 私密问题不进入此协议，审批按钮仅在宿主能验证外部审批主体时才可启用。
 */
import type { PowerInteractionReference } from "@downcity/city/power";
import type { SessionAgentInteraction } from "@downcity/type";

/** 订阅投影的原始交互快照。 */
export interface MessengerAgentInteraction {
  /** 原请求的完整定位引用。 */
  reference: PowerInteractionReference;
  /** 原 Session 当前保存的请求与状态。 */
  interaction: SessionAgentInteraction;
  /** 原 Session 是否仍持有等待该请求的执行器。 */
  can_respond: boolean;
}

/** 平台可渲染的按钮。 */
export interface MessengerInteractionButton {
  /** 对用户展示的按钮标签。 */
  label: string;
  /** Runtime 生成的短回调值，不包含原请求或审批权限。 */
  value: string;
}

/** 发送或更新一条问题消息。 */
export interface MessengerInteractionMessage {
  /** 目标平台聊天标识。 */
  chat_id: string;
  /** 可选平台话题标识。 */
  thread_id?: string;
  /** 更新时指定之前发送的消息标识；为空时创建消息。 */
  message_id?: string;
  /** 应被回复的原始入站消息标识。 */
  reply_to_message_id?: string;
  /** 完整问题、操作详情或终态提示。 */
  text: string;
  /** 当前有效按钮；空数组表示移除全部按钮。 */
  buttons: MessengerInteractionButton[][];
}

/** 经平台 SDK 解析的真实用户动作。 */
export interface MessengerInteractionInput {
  /** 动作所在聊天标识。 */
  chat_id: string;
  /** 被回复或包含按钮的平台消息标识。 */
  message_id: string;
  /** 平台认证事件内的真实发送者标识。 */
  user_id: string;
  /** 认证事件的话题；必须与持久投递位置一致。 */
  thread_id?: string;
  /** 当前聊天类型，供 Access 按 direct/group 重新检查。 */
  chat_type?: string;
  /** 真实平台回调或入站消息的唯一事件 ID，用于防止重投导致多选反向切换。 */
  event_id?: string;
  /** 按钮原始数据；和 text 二者仅提供一个。 */
  value?: string;
  /** 用户回复原问题消息的文本。 */
  text?: string;
}
