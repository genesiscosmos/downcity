/** Inbox 的渲染扩展复用 City 的只读快照契约。 */
import type { ReactNode } from "react";
import type { BlockNotificationOutcome } from "@downcity/city/block";
import type { RespondSessionInteractionInput } from "@downcity/type";
import type { NotificationItem, NotificationInteractionItem } from "@downcity/city";
export type { NotificationInteractionItem, NotificationAttention, NotificationListResult, NotificationUpdateResult } from "@downcity/city";

/** 交互详情的可访问标题与展示文本。 */
export interface NotificationInteractionDisplay {
  /** 详情标题元素的 DOM 标识；省略相同表单标题时用于可访问名称。 */
  title_id: string;
  /** 详情已经展示的完整标题；多问题仍保留不同的当前问题提示。 */
  title: string;
}

/** 宿主用同一套导航注意力规则展示 Inbox 状态，不接收业务修改权限。 */
export interface NotificationAttentionDisplay {
  /** 可响应请求为 request，普通通知为 update；已中断请求不会调用此端口。 */
  kind: "request" | "update";
  /** 原始业务结果；阅读操作不改变此值。 */
  outcome: BlockNotificationOutcome;
  /** dot 表示仍需注意，status 表示业务状态文字。 */
  presentation: "dot" | "status";
  /** 由 Inbox 提供的可读状态，同时作为圆点的辅助技术名称。 */
  label: string;
}

/** 来源按钮的展示状态；宿主复用自身控件，导航不会清除详情标签中的草稿。 */
export interface NotificationSourceAction {
  /** 打开来源正在进行时为 true；按钮保留稳定文案并展示加载图标。 */
  opening: boolean;
  /** 打开来源或提交响应时禁用按钮，阻止重复操作。 */
  disabled: boolean;
  /** 在保留当前标签的情况下查看来源；不向宿主授予独立业务权限。 */
  on_click: () => void;
}

/** 宿主可选注入现有 Interaction 控件、Agent 头像及专用私密传输。 */
export interface NotificationRendererOptions {
  /** 私密字段只使用宿主专用提交链路；普通操作网关仅传递拒绝决定。 */
  render_private_field?: (id: string, question: string, disabled: boolean, submitted: () => void) => ReactNode;
  /** 身份行右侧的来源操作；宿主可复用状态面板按钮，未提供时使用标准图文按钮。 */
  render_source_action?: (action: NotificationSourceAction) => ReactNode;
  /** 用户明确查看时打开原Session；只传引用，不提供新执行权限。 */
  open_interaction?: (item: NotificationInteractionItem) => Promise<void>;
  /** 用户明确查看时打开通知关联的结果或业务页面。 */
  open_notification?: (item: NotificationItem) => Promise<void>;
  /** 仅为 can_respond 为 true 的原请求挂载表单；控件提交时须标明是否包含私密问题。 */
  render_interaction?: (item: NotificationInteractionItem, respond: (input: RespondSessionInteractionInput, private_question?: boolean) => Promise<void>, display: NotificationInteractionDisplay) => ReactNode;
  /** 由受信宿主解析真实 Agent 头像；list 为 32px 列表头像，detail 为 18px 来源行；不暴露本地路径或加载策略。 */
  render_agent_avatar?: (agent_id: string, size: "list" | "detail") => ReactNode;
  /** 审批标题旁的真实 Agent 身份标签；宿主复用头像与标签组件，未提供时显示标准紧凑来源。 */
  render_agent_tag?: (agent_id: string, name: string) => ReactNode;
  /** 复用宿主 Rail 的状态映射与语义配色；未提供时使用中性展示。 */
  render_attention?: (display: NotificationAttentionDisplay) => ReactNode;
  /** 受信宿主直接提交到原 Session，禁止转发到普通 Block action。 */
  submit_private?: (item: NotificationInteractionItem, input: RespondSessionInteractionInput) => Promise<void>;
}
