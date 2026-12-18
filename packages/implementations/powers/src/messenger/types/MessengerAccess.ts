/** Bot Account 的聊天策略、平台身份与单次入站判定。Owner 只能由可信扫码或 Desktop 配对确定。 */
import type { MessengerDispatchChannel } from "@/messenger/types/MessengerDispatcher.js";

/** 群聊仅增加一道开关，使用和私聊相同的用户列表。 */
export type MessengerAccessScope = "direct" | "group";

/** Bot 账号的可编辑访问范围。 */
export interface MessengerAccessPolicy {
  /** owner 仅本人，selected 额外允许指定用户，everyone 允许所有已识别的用户。 */
  mode: "owner" | "selected" | "everyone";
  /** 平台用户 ID；切换模式不丢失列表，但仅 selected 模式读取。 */
  user_ids: string[];
  /** 用户满足访问范围后是否也允许从群聊进入。 */
  allow_groups: boolean;
}

/** QQ 群身份只对当前账号和该群生效，不能作为私聊凭证。 */
export interface QqOwnerGroup {
  /** QQ 群的完整平台聊天地址，包含 group: 前缀。 */
  chat_id: string;
  /** 此群中经 Desktop 确认的 member_openid。 */
  member_id: string;
  /** 关联时平台返回的群昵称，仅用于方便本人辨认。 */
  display_name?: string;
}

/** Desktop 读取的账号状态；配对码绝不通过快照返回。 */
export interface MessengerAccessSnapshot extends MessengerAccessPolicy {
  /** 平台返回或通过私聊验证的本人 ID，尚未配对时为空。 */
  owner_id: string | null;
  /** 仅 QQ 账号返回已确认的群身份，供 Desktop 解除关联。 */
  owner_groups?: QqOwnerGroup[];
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
  /** QQ 群内指向本次发言者的公开引用，只能由 Desktop 确认。 */
  group_reference?: string;
  /** 拒绝时向本人展示的用户 ID，便于加入指定用户列表。 */
  subject_id?: string;
  /** 是否为已验证的本人；远程审批仍需单独授权。 */
  is_owner?: boolean;
}

/** 准入服务的本机存储位置。 */
export interface MessengerAccessServiceOptions {
  /** Messenger Power 生命周期私有数据根目录。 */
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
