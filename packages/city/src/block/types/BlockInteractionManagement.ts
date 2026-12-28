/** Messenger 的受信外部交互入口协议；只由 Connector 生命周期持有，不进入模型 Action。 */
import type { BlockInteractionReference } from "./BlockInteraction.js";

/** 平台认证事件中的稳定主体与路由事实。 */
export interface BlockInteractionIdentity {
  /** 平台渠道；首版仅 Telegram 可取得管理授权。 */
  channel: "telegram" | "feishu" | "wechat";
  /** Bot Account 的稳定账号边界，不包含凭据。 */
  issuer: string;
  /** 平台认证事件中的用户 ID，不使用显示名。 */
  subject_id: string;
  /** 认证事件所在聊天，仅作为投递位置。 */
  chat_id: string;
  /** 平台原始聊天类型；Telegram 管理仅接受 private。 */
  chat_type: string;
  /** 认证事件所在话题；响应必须匹配投递话题。 */
  thread_id?: string;
}

/** Connector 经 City 认证后由 Messenger 记录的 Telegram Bot 私聊。 */
export interface BlockInteractionRecipient extends BlockInteractionIdentity {
  /** 复用 Messenger Access 已观测的稳定主体 ID。 */
  principal_id: string;
}

/** 宿主明确授予的 Agent Interaction 管理范围。 */
export interface BlockInteractionManagementGrant extends BlockInteractionRecipient {
  /** 宿主生成的授权 ID；撤权后旧 ID 永不重新使用。 */
  grant_id: string;
  /** 本次明确允许管理的 Agent 稳定 ID 列表。 */
  agent_ids: string[];
  /** 实际执行授权的宿主入口，不从模型输入读取。 */
  created_by: string;
  /** 授权提交时间，ISO 8601。 */
  created_at: string;
}

/** 宿主设置和受信投递器使用的管理事实快照。 */
export interface BlockInteractionManagementSnapshot {
  /** 已验证可选择的 Telegram 私聊接收位置。 */
  recipients: BlockInteractionRecipient[];
  /** 当前生效的显式管理授权。 */
  grants: BlockInteractionManagementGrant[];
}

/** 仅在同一生命周期内有效的宿主对象能力；复制字段不能伪造此身份。 */
export interface BlockInteractionActor {
  /** 不透明随机标识，仅用于诊断关联；City 还校验对象本身。 */
  token: string;
}

/** 审批展示的完整原请求快照，由 City 生成并在原 Session 提交时再次比较。 */
export interface BlockInteractionPresentation {
  /** 可安全完整展示的审批正文或宿主提示。 */
  text: string;
  /** 原请求的精确序列化快照；不包含私密问题正文。 */
  request_snapshot?: string;
  /** 当前接收人是否可对完整展示的操作作出单次审批。 */
  can_approve: boolean;
}

/** Messenger 持有的通道管理事实源；City 在同一授权链内做最终校验。 */
export interface BlockInteractionManagementAuthority {
  /** 等待已接纳写入后读取当前授权与验证位置。 */
  snapshot(): Promise<BlockInteractionManagementSnapshot>;
  /** 原子排序撤权与响应；回调中不能递归读取 snapshot。 */
  with_management<T>(operation: (snapshot: BlockInteractionManagementSnapshot) => Promise<T>): Promise<T>;
  /** 接收 City 已认证的私聊位置；不会隐式授予管理权限。 */
  observe_recipient(recipient: BlockInteractionRecipient): Promise<void>;
  /** 追加不含回答正文的响应审计，失败必须传播给提交方。 */
  audit_response(record: import("./Json.js").BlockJsonValue): Promise<void>;
}

/** 受信 Messenger 生命周期使用的宿主入口；没有授权写入能力。 */
export interface BlockInteractionManagementHost {
  /** 登记 Messenger 事实源和幂等的交互停止回调。City 释放 Agent 前等待回调，Block 最终释放时撤销登记。 */
  register_management(authority: BlockInteractionManagementAuthority, drain: () => Promise<void>): () => void;
  /** 记录平台认证身份并签发短生命周期对象能力；来源问答只允许精确绑定的公开问题。 */
  create_actor(input: {
    /** 复用 Messenger Access 已观测的稳定 Principal ID。 */
    principal_id: string;
    /** 来自平台认证事件的身份，由 Connector 提取。 */
    identity: BlockInteractionIdentity;
    /** 已经由可信桥接校验唯一来源发送者的原请求，仅用于普通公开问答。 */
    source?: { /** 原请求所属 Agent。 */ agent_id: string; /** 原请求完整引用。 */ reference: BlockInteractionReference };
  }): Promise<BlockInteractionActor>;
  /** 读取 Messenger 持有的当前管理授权，读取不会创建管理权限。 */
  management_snapshot(): Promise<BlockInteractionManagementSnapshot>;
  /** 检查当前管理范围与 canonical 请求，生成完整审批展示；无接收人时仅提供宿主提示。 */
  present(input: {
    /** 原请求所属 Agent。 */
    agent_id: string;
    /** 完整原请求引用。 */
    reference: BlockInteractionReference;
    /** 跨来源接收人；必须仍有当前授权。 */
    recipient?: BlockInteractionRecipient;
  }): Promise<BlockInteractionPresentation>;
}
