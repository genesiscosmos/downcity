/**
 * Inbox Renderer 的只读输入与受信宿主表单端口。
 * 普通响应由 Interaction Block 代理，私密值只交给宿主专用入口。
 */
import type { BlockNotificationTarget, BlockNotificationKind, BlockNotificationAvailability, BlockNotificationScope, BlockNotificationOutcome } from "@/block/index.js";
import type { AgentInteraction } from "@downcity/agent";
import type { NotificationItem } from "./Notification.js";

/** 一个 Agent 原交互及其展示身份。 */
export interface NotificationInteractionItem {
  /** 原交互所属 Agent 的稳定标识。 */
  agent_id: string;
  /** 当前 Agent 的用户可见名称。 */
  agent_name: string;
  /** 原 Session canonical 快照、完整来源引用与 can_respond；为 false 时仅展示中断提示，禁止挂载可提交表单。 */
  interaction: AgentInteraction;
  /** 当前用户可打开的来源目标；Group 成员映射到群聊。 */
  target?: BlockNotificationTarget;
  /** 来源 Session 的当前标题；仅作通知外层展示，不修改原 Interaction 请求标题。 */
  session_title?: string;
  /** 原主体未提供来源或读取失败时为 unknown；不会丢弃原请求。 */
  availability: BlockNotificationAvailability;
}

/** 一个仍需用户注意的稳定引用；这是快照投影，不是另一份通知存储。 */
export interface NotificationAttention {
  /** 普通更新标识或原 Interaction 的完整稳定引用键。 */
  notification_id: string;
  /** 产生此提示的稳定主题键。 */
  topic_key: string;
  /** 统一注意力类别。 */
  kind: BlockNotificationKind;
  /** 来源业务对象的稳定目标。 */
  target?: BlockNotificationTarget;
  /** 事实来源类别，未知原请求来源保留 unknown。 */
  source_kind: "session" | "group" | "block" | "unknown";
  /** Inbox 与会话未读的统一投影范围。 */
  scope: BlockNotificationScope;
  /** 明确的业务结果。 */
  outcome: BlockNotificationOutcome;
  /** 可达性不改变原记录或请求状态。 */
  availability: BlockNotificationAvailability;
  /** 用户可见标题；Session/Group 来源优先使用来源标题，业务 Block 使用发布端标题。 */
  title: string;
  /** 安全摘要，不包含私密答案。 */
  body?: string;
  /** 来源创建时间，毫秒。 */
  created_at: number;
}

/** interaction.list 返回的完整 Inbox 快照。 */
export interface NotificationListResult {
  /** Block 生命周期内单调递增版本；所有消费者共享此版本。 */
  revision: number;
  /** 尚有在线等待者的独立 Block 确认。 */
  confirmations: InboxConfirmation[];
  /** 可响应的原 Interaction 数量；已中断或暂不可响应的请求不计入。 */
  pending_request_count: number;
  /** scope=inbox 的全部普通未读更新数，包括 success、info 和 failure。 */
  unread_update_count: number;
  /** scope=inbox 的普通未读失败事项数，是 unread_update_count 的子集。 */
  unread_failure_count: number;
  /** 应用与 Inbox 导航的最终数字：pending_request_count + unread_failure_count。 */
  badge_count: number;
  /** 全部未读与可响应请求投影；消费方按 scope 区分会话和 Inbox。 */
  notifications: NotificationAttention[];
  /** 暂时无法读取被引用来源的 Group，不能据此清理其状态。 */
  unavailable_groups: string[];
  /** 当前主体目录的显示名称；更新来源独立于是否存在待处理请求。 */
  agent_names: Record<string, string>;
  /** 普通更新；已读状态由 Interaction Block 持久化。 */
  items: NotificationItem[];
  /** 当前所有 Agent 尚待处理的原交互。 */
  interactions: NotificationInteractionItem[];
  /** 暂时无法查询的 Agent；界面必须提示部分结果不可用。 */
  unavailable_agents: string[];
}

/** 普通更新动作提交后的权威快照，列表和计数整体更新。 */
export interface NotificationUpdateResult {
  /** 已完成的操作类别；版本失配时动作安全跳过，快照反映实际保留内容。 */
  status: "read" | "cleared";
  /** 操作提交后读取的完整 Block 快照，消费方按 revision 拒绝迟到结果。 */
  snapshot: NotificationListResult;
}

/** 无需创建 Session 的独立确认。 */
export interface InboxConfirmation {
  /** 私密请求的公开问题；缺省时只需确认。 */
  question?: string;
  /** 用于提交决定的 City 请求标识。 */
  interaction_id: string;
  /** 由运行时绑定的来源 Block。 */
  block_id: string;
  /** 用户看到的确认问题。 */
  title: string;
  /** 创建时间，Unix 毫秒。 */
  created_at: number;
}
