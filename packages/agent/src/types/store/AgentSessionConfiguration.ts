/**
 * Agent DB 中拆分配置及 Composer checkpoint 的可序列化写协议。
 * 明确 null 与省略语义，避免 JSON IPC 将 undefined 误当作清空设置。
 */
import type { SessionExecutionProfileReference } from "../agent/SessionExecutionProfile.js";

/** 宿主绑定只随具体选择一起保存。继承配置从所属 Agent 动态取得授权。 */
export interface StoredSessionModel {
  /** 会话的独立窗口策略，auto 跳过上级限制。 */
  context_window?: import("@downcity/type").ContextWindowPolicy;
  /** 非聊天用途的显式覆盖，保留关闭标记及各自的绑定，不写入继承结果。 */
  models?: import("../agent/SessionState.js").AgentSessionSettings["models"];
  /** Session 自己选择的聊天地址与参数。 */
  config: import("@downcity/type").ModelConfig;
  /** 明确选择时捕获的非秘密授权身份，未绑定的独立客户端为 null。 */
  binding_id: string | null;
}

/** 一次 configured 值提交，身份、计数和来源不允许由调用方覆盖。 */
export interface AgentSessionConfigurationUpdate {
  /** 幂等事务 UUID。 */
  operation_id: string;
  /** 精确目标记录身份，只允许活动记录写入。 */
  session_id: string;
  /** 可选目录乐观 revision，省略不执行目录 CAS。 */
  expected_revision?: number;
  /** 同事务保存选择和授权，缺省维持当前选择。 */
  model_selection?: StoredSessionModel;
  /** 省略保留，null 清除用户标题。 */
  title?: string | null;
  /** 省略保留，null 清除模型展示标签。 */
  model_label?: string | null;
  /** 省略保留的 configured 时区。 */
  timezone?: string;
  /** 省略保留，已有非空引用仅接受语义同值重入。 */
  execution_profile?: SessionExecutionProfileReference;
}

/** 读取历史之前捕获的 Session 版本；仅允许本次压缩新增一次 running Action。 */
export interface CheckpointGuard {
  /** 永久会话标识，避免不同会话的相同版本混用。 */
  readonly session_id: string;
  /** 包含消息增删改的单调目录版本。 */
  readonly revision: number;
  /** 采样时尚未落库、本次压缩专属的 Action ID；省略则要求版本完全一致。 */
  readonly action_id?: string;
}

/** Composer 私有命名空间内的累计摘要插入。 */
export interface AgentSessionCheckpointInsert {
  /** 历史快照的提交前置条件。 */
  guard: CheckpointGuard;
  /** 本摘要实际依赖的上一条 checkpoint；首次提交必须传 null。 */
  previous_checkpoint_id: string | null;
  /** 幂等事务 UUID。 */
  operation_id: string;
  /** 精确目标 Session 记录身份。 */
  session_id: string;
  /** Composer 稳定命名空间，不能访问其他 namespace。 */
  namespace: string;
  /** 累计摘要的稳定 ID。 */
  checkpoint_id: string;
  /** 来源 Message ID，与 sequence 指向同一条记录。 */
  through_message_id: string;
  /** 来源消息序号。 */
  through_message_sequence: number;
  /** 已稳定且不切割完整 Step 的 Part 终止序号。 */
  through_part_sequence: number;
  /** 不截断的累计摘要。 */
  summary: string;
  /** Composer checkpoint 自身的结构版本。 */
  schema_version: number;
  /** 累计摘要创建时间戳毫秒。 */
  created_at: number;
}
