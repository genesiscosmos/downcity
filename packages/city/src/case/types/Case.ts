/**
 * Workspace Case 的本地应用契约。
 * Case 保存身份意图、参与、共享记录、版本 Place 和观察；执行仍归各 Agent 的普通 Work。
 * 这里的主体由可信宿主/PowerContext 绑定，不能从模型输入读取作者或授权。
 */
export interface CaseActor {
  /** 真实主体类别；runtime 仅供内核记录机械执行事实。 */
  kind: "human" | "agent" | "runtime";
  /** 真实主体 ID；首批本地用户使用 local。 */
  id: string;
  /** Agent 表达的真实来源 Work，不能指向其他 Agent 的历史。 */
  work_id?: string;
  /** 若来源是执行中的 Power 调用，保存真实 Turn。 */
  turn_id?: string;
}

/** 最小授权只由 Human 管理命令写入。 */
export interface CaseGrant {
  /** 允许查看共享空间和公开版本。 */
  read: boolean;
  /** 允许以自身身份公开发言。 */
  speak: boolean;
  /** 允许管理自己的机械观察。 */
  observe: boolean;
  /** 允许创建新的 Place。 */
  create_place: boolean;
  /** 允许发布/撤回的准确 Place ID；星号为 Human 明确授予的全范围。 */
  publish_places: string[];
  /** Case 管理权限；仅 Human 主体可使用。 */
  manage: boolean;
}

/** 只追加的参与修订，保留发生时授权和接收端代次。 */
export interface CaseParticipant {
  /** Case 内稳定主体键，如 agent:ada。 */
  participant_id: string;
  /** 主体类别。 */
  kind: "human" | "agent";
  /** 真实 Human/Agent ID。 */
  actor_id: string;
  /** 当前参与修订，从 1 开始。 */
  revision: number;
  /** 本修订生效的共享 sequence。 */
  sequence: number;
  /** 绑定状态；离开和待绑定均不允许唤醒。 */
  state: "binding_pending" | "active" | "left";
  /** 接收端代次，改绑时递增，旧收件不会改送。 */
  generation: number;
  /** 由 Agent ensure_session 返回的普通 Work。 */
  work_id?: string;
  /** 此修订的显式授权。 */
  grant: CaseGrant;
  /** 是否允许自动唤醒；关闭不会删除收件。 */
  auto_wake: boolean;
  /** 该接收端可自动开始的最大收件数，超限 held。 */
  max_wakes: number;
}

/** 历史引用只允许同 Case 内已提交事实和不可变版本。 */
export interface CaseReference {
  /** 引用种类。 */
  kind: "record" | "version";
  /** 已存在的稳定标识。 */
  id: string;
  /** 主体声明的关系，内核不从它推导质量或调度。 */
  relation: "used" | "reviewed" | "context" | "related";
}

/** 有序共同记录同时是持久通知来源。 */
export interface CaseRecord {
  /** 不变事实标识。 */
  record_id: string;
  /** 所属 Case 身份。 */
  session_id: string;
  /** Case 内递增提交顺序，不是执行调度顺序。 */
  sequence: number;
  /** 机械事实类别。 */
  kind: "intent" | "message" | "participant" | "place" | "version" | "withdrawal" | "observation" | "execution" | "metadata";
  /** 表达主体；宿主执行事实使用 runtime。 */
  author: CaseActor;
  /** 公开正文；私有 final text 不自动进入此处。 */
  text: string;
  /** 明确收件主体键，普通广播不自动唤醒全体。 */
  recipients: string[];
  /** 可选回复事实；回复作者按机械规则获得收件。 */
  reply_to?: string;
  /** 确定历史引用。 */
  refs: CaseReference[];
  /** Place 相关事实对应的稳定位置。 */
  place_id?: string;
  /** 发布事实对应的不可变版本。 */
  version_id?: string;
  /** 最小公开执行事实，不包含错误详情或私有输出。 */
  execution?: { /** 原收件标识。 */ delivery_id: string; /** 真实执行主体。 */ agent_id: string; /** 实际 Work。 */ work_id: string; /** 实际 Turn。 */ turn_id: string; /** 完成日志原始终态。 */ status: "completed" | "failed" | "stopped"; /** canonical 中断被宿主失败收口，仍须核对外部副作用。 */ recovery_required?: boolean };
  /** 提交时间，仅用于展示，不参与排序授权。 */
  created_at: number;
}

/** Case 的唯一身份与元数据。 */
export interface CaseIdentity {
  /** Workspace 所属的永久 Case ID。 */
  session_id: string;
  /** 应用对象类型，不进入 Agent SessionType。 */
  type: "case";
  /** 不可变 Workspace 归属。 */
  workspace_id: string;
  /** 标题。 */
  title: string;
  /** 最初 Human 意图记录。 */
  intent_record_id: string;
  /** 当前提交 sequence。 */
  sequence: number;
  /** 是否停止新的自动活动；不会声称停止已有工具。 */
  paused: boolean;
  /** 自动活动代次。 */
  generation: number;
  /** 归档后拒绝新发布及自动活动。 */
  archived: boolean;
}

/** 目录使用的轻量 Case 摘要；不读取共享历史或材料正文。 */
export interface CaseSummary extends CaseIdentity {
  /** 当前尚未结束参与的 Agent ID，包含等待绑定者；不含 Human 和已退出成员。 */
  agent_ids: string[];
}

/** 稳定共享材料位置。 */
export interface CasePlace {
  /** 稳定位置标识。 */
  place_id: string;
  /** Case 内唯一名称。 */
  name: string;
  /** 简短用途说明。 */
  description: string;
  /** 条件更新版本号。 */
  revision: number;
  /** 当前已发布版本；撤回时为 null，历史保留。 */
  current_version_id: string | null;
}

/** 数据库事务中保存的完整不可变文本版本。 */
export interface CasePlaceVersion {
  /** 稳定版本标识。 */
  version_id: string;
  /** 所属位置。 */
  place_id: string;
  /** 发布事实标识。 */
  record_id: string;
  /** 发布时提交位置。 */
  sequence: number;
  /** UTF-8 完整正文，每版最多 256 KiB。 */
  text: string;
  /** 首批仅支持文本与 Markdown。 */
  media_type: "text/plain" | "text/markdown";
  /** 正文字节 SHA-256。 */
  digest: string;
  /** 发布主体与真实来源 Work。 */
  author: CaseActor;
  /** 发布者明确声明的历史输入边。 */
  refs: CaseReference[];
}

/** 按历史 sequence 生效的机械观察修订。 */
export interface CaseObservation {
  /** 稳定观察标识。 */
  observation_id: string;
  /** 所属主体键；模型只能修改自己的观察。 */
  participant_id: string;
  /** 修订号。 */
  revision: number;
  /** 生效提交位置。 */
  sequence: number;
  /** 是否启用。 */
  enabled: boolean;
  /** 精确 Place 匹配；省略表示不限制。 */
  place_id?: string;
  /** 精确作者主体键；适用于真实执行失败来源。 */
  author_id?: string;
  /** 机械事实类别范围。 */
  kinds: CaseRecord["kind"][];
  /** 订阅时捕获的当前事实；未来扫描不再查询 mutable latest。 */
  current_record_ids: string[];
}

/** 单次幂等命令的稳定提交回执。 */
export interface CaseReceipt {
  /** 所属 Case。 */
  session_id: string;
  /** 此命令产生的事实。 */
  record_id: string;
  /** 提交 sequence。 */
  sequence: number;
  /** 可选新位置。 */
  place_id?: string;
  /** 可选不可变文本版本。 */
  version_id?: string;
  /** 可选观察标识。 */
  observation_id?: string;
}

/** 同一读事务捕获的共享状态与重连游标。 */
export interface CaseSnapshot {
  /** 唯一身份意图引用。 */
  identity: CaseIdentity;
  /** 当前参与与授权。 */
  participants: CaseParticipant[];
  /** 当前位置。 */
  places: CasePlace[];
  /** 当前观察。 */
  observations: CaseObservation[];
  /** 有序共享事实；首批完整返回，可通过 watch 分页续读。 */
  records: CaseRecord[];
  /** 所有后续事实必须从此 sequence 之后读取。 */
  cursor: number;
}

/** 发布表达和可选文本版本的同事务命令。 */
export interface CasePublishInput {
  /** 调用方稳定操作键，相同键不同正文明确冲突。 */
  operation_key: string;
  /** 公开正文，不得包含私有历史或秘密。 */
  text: string;
  /** 明确收件主体键。 */
  recipients?: string[];
  /** 回复已有共享记录。 */
  reply_to?: string;
  /** 确定历史引用。 */
  refs?: CaseReference[];
  /** 可选同事务发布的完整文本版本。 */
  version?: {
    /** 已有位置。 */
    place_id: string;
    /** 已读取的位置修订，冲突时不生成事实。 */
    expected_revision: number;
    /** 完整 UTF-8 正文。 */
    text: string;
    /** 文本格式。 */
    media_type: "text/plain" | "text/markdown";
  };
}
