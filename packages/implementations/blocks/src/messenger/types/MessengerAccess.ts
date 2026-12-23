/** Bot Account 的聊天策略、平台身份与单次入站判定。Owner 只能由可信扫码或 Desktop 配对确定。 */
import type { ModelReference } from "@downcity/type";
import type { MessengerDispatchChannel } from "@/messenger/types/MessengerDispatcher.js";

/** 按平台消息的真实会话类型选择私聊或群聊策略。 */
export type MessengerAccessScope = "direct" | "group";

/** 两种会话共用的用户范围。selected 在本人之外允许名单中的用户。 */
export type MessengerAccessMode = "owner" | "selected" | "everyone";

/** 宿主、设置界面和服务使用相同的用户范围校验。 */
export function is_messenger_access_mode(value: unknown): value is MessengerAccessMode {
  return value === "owner" || value === "selected" || value === "everyone";
}

/** 群聊参与由模型引用和原账号绑定共同确定，缺失时只观察。 */
export interface GroupDecisionModel {
  /** Town 中明确选中的模型和来源，不按显示名称路由。 */
  model: ModelReference;
  /** 选择时的来源身份；重新登录后不能静默切换计费账号。 */
  binding_id: string;
}

/** 设置页下拉项；只向渲染层提供非敏感路由和展示名称。 */
export interface GroupDecisionOption extends GroupDecisionModel {
  /** 来源与模型名称组合，便于区分同名模型。 */
  label: string;
}

/** 决策前可在内存中筛选发言者，不为每条群聊写入身份记录；实际唤起仍需正式准入。 */
export function can_message(policy: MessengerAccessSnapshot, scope: MessengerAccessScope, subject_id: string): boolean {
  const mode = scope === "direct" ? policy.direct_mode : policy.group_mode;
  return mode !== "disabled" && (policy.owner_id === subject_id || mode === "everyone"
    || (mode === "selected" && policy.user_ids.includes(subject_id)));
}

/** 每个 Bot 独立配置私聊和群聊；切换模式不清空名单。 */
export interface MessengerAccessPolicy {
  /** 私聊权限，默认只允许绑定的本人。 */
  direct_mode: MessengerAccessMode;
  /** 群聊权限，默认关闭；关闭时本人也不能在群里使用 Bot。 */
  group_mode: "disabled" | MessengerAccessMode;
  /** 开启智能参与时选定的决策模型；省略即保持观察模式。 */
  group_decision?: GroupDecisionModel;
  /** 账号下唯一的指定用户名单；只有选为 selected 的会话类型才读取它。 */
  user_ids: string[];
}

/** Desktop 读取的账号状态；配对码绝不通过快照返回。 */
export interface MessengerAccessSnapshot extends MessengerAccessPolicy {
  /** 平台返回或通过私聊验证的本人 ID，尚未配对时为空。 */
  owner_id: string | null;
}

/** 仅取自宿主账号配置，不接受渲染层提供的所有者。 */
export interface MessengerAccessAccount {
  /** 账号对应的消息平台。 */
  provider: MessengerDispatchChannel;
  /** 当前 Bot 的稳定账号 ID。 */
  account_id: string;
  /** 微信扫码返回的用户 ID，其他平台忽略。 */
  user_id?: string;
}

/** 配对与拒绝均由平台直接回复，不产生模型输入。 */
export type MessengerAccessDecisionReason = "allowed" | "restricted" | "groups_disabled" | "identity_missing" | "pairing";
/**
 * Messenger 平台提供的原始身份与消息来源。
 */
export interface MessengerAccessIdentityInput {
  /** 当前消息来源渠道。 */
  channel: MessengerDispatchChannel;
  /** 当前 Bot/App 的稳定账号标识，不得包含密钥。 */
  issuer: string;
  /** 平台用户稳定 ID。 */
  subject_id: string;
  /** 用户展示名称。 */
  display_name?: string;
  /** 当前平台会话 ID。 */
  chat_id: string;
  /** 当前平台会话类型。 */
  chat_type?: string;
  /** 当前会话展示名称。 */
  chat_title?: string;
}

/**
 * Messenger Access 内部规范化主体。
 */
export interface MessengerAccessPrincipal {
  /** 内部稳定主体 ID。 */
  principal_id: string;
  /** 当前主体来源渠道。 */
  channel: MessengerDispatchChannel;
  /** 当前主体所在 Bot/App 账号边界。 */
  issuer: string;
  /** 平台用户稳定 ID。 */
  subject_id: string;
  /** 最近观测到的展示名称。 */
  display_name?: string;
  /** 首次观测时间。 */
  first_seen_at: string;
  /** 最近观测时间。 */
  last_seen_at: string;
  /** 最近发言会话 ID。 */
  last_chat_id?: string;
  /** 最近发言会话类型。 */
  last_chat_type?: string;
}

/** 连接器对当前消息的处理依据。 */
export interface MessengerAccessDecision {
  /** 是否允许进入 Agent。 */
  allowed: boolean;
  /** 归一化主体 ID；身份缺失时为空字符串。 */
  principal_id: string;
  /** 当前消息对应范围。 */
  scope: MessengerAccessScope;
  /** 稳定判定原因。 */
  reason: MessengerAccessDecisionReason;
  /** 仅在原始私聊返回的短期配对码。 */
  pairing_code?: string;
  /** 拒绝时向本人展示的用户 ID，便于加入指定用户列表。 */
  subject_id?: string;
  /** 是否为已验证的本人；远程审批仍需单独授权。 */
  is_owner?: boolean;
}

/** 准入服务的本机存储位置。 */
export interface MessengerAccessServiceOptions {
  /** Messenger Block 生命周期私有数据根目录。 */
  data_path: string;
}

/** 连接器观测到的身份信息。 */
export interface UpsertMessengerAccessPrincipalInput {
  /** Principal 来源渠道。 */
  channel: MessengerDispatchChannel;
  /** 当前 Bot/App 的稳定账号边界。 */
  issuer: string;
  /** 平台用户稳定 ID。 */
  subject_id: string;
  /** 最近观测到的展示名称。 */
  display_name?: string;
  /** 最近发言会话 ID。 */
  chat_id?: string;
  /** 最近发言会话类型。 */
  chat_type?: string;
  /** 迁移时提供的首次观测时间。 */
  first_seen_at?: string;
  /** 迁移时提供的最近观测时间。 */
  last_seen_at?: string;
}
