/**
 * Session Composer 类型。
 *
 * Composer 是唯一回答「这一步模型看到什么」的组件：它把运行快照、canonical history
 * 快照与自己的派生状态组装成一次模型 Step 输入，并在上下文压力出现时推进派生状态。
 *
 * 关键点（中文）
 * - canonical history 与派生存储都由调用方传入，Composer 不主动访问 Session 存储。
 * - ContextManager 准备推进所需的快照与版本，Composer 可以委托摘要执行器或自行处理。
 * - Composer 不拥有 Message、Turn 或数据库连接生命周期，也不修改 canonical history。
 */

import type { SessionCallContext } from "@downcity/type";
import type { ModelClient, ModelMessage, AgentTool } from "@downcity/type";
import type { SessionSystemMessage } from "@downcity/type";
import type { AgentSessionSystemBlock } from "@/types/agent/SessionTypes.js";
import type { SessionHookContextBlock, SessionMessage } from "@downcity/type";
import type { ModelRequestFailureReporter } from "@/types/model/ModelRequest.js";
import type { CompactResult, ContextCompactionDiagnostic } from "./ContextCompaction.js";
import type { SessionDerivedStore } from "@/types/store/SessionStorage.js";

/** Composer 可读取的 Session 身份快照。 */
export interface SessionComposeIdentity extends SessionCallContext {
  /** 当前 Agent 的稳定标识。 */
  agent_id: string;
  /** 当前 Session 的稳定标识。 */
  session_id: string;
  /** 当前 Workspace 的绝对根目录。 */
  project_root: string;
  /** 当前 Session 的创建时间戳。 */
  created_at: number;
  /** 当前 Session 使用的参考时区。 */
  timezone: string;
}

/** Composer 可读取的当前 Step 生效状态。 */
export interface SessionComposeState {
  /** 当前 Step 使用的模型实例。 */
  model?: ModelClient;
  /** 普通请求的有效窗口，取模型容量与会话上限中较小的值。 */
  model_context_window?: number;
  /** 当前 Step 生效的 Workspace 环境变量。 */
  env: Readonly<Record<string, string>>;
  /** 当前 Step 生效的 Agent instruction 文本。 */
  systems: readonly string[];
  /** 当前 Step 可使用的工具集合。 */
  tools: Readonly<Record<string, AgentTool>>;
  /** 当前 Step 生效的 instruction system blocks。 */
  instruction_system_blocks: readonly AgentSessionSystemBlock[];
  /** 当前 Step 捕获的扩展 system blocks。 */
  block_system_fragments: readonly AgentSessionSystemBlock[];
  /** 当前 Step 请求前采集的 Block 动态上下文，重试保留原输入。 */
  block_context_fragments: readonly SessionHookContextBlock[];
}

/** Composer 可读取的当前 Turn 快照。 */
export interface SessionComposeTurn {
  /** 当前 Turn 标识；只读查询时允许为空。 */
  turn_id?: string;
  /** 当前执行已进行的上下文推进次数。 */
  advance_count: number;
}

/** Composer 初始化输入。 */
export interface SessionComposerInitializeInput {
  /** 当前 Composer 命名空间内的派生表事务。 */
  derived: SessionDerivedStore;
}

/** 单次模型输入组装参数。 */
export interface SessionComposeInput {
  /** 当前 Session 存储提供的附件根目录；缺省时只允许项目内媒体，不从消息路径推导授权。 */
  attachment_root?: string;
  /** 当前 Session 身份快照。 */
  session: SessionComposeIdentity;
  /** 当前 Step 已生效的运行状态。 */
  state: SessionComposeState;
  /** 当前组装用途；system 只消费基础 system，Composer 可跳过消息转换。 */
  purpose: "system" | "step";
  /** 按需读取 canonical 历史，省略参数取得完整历史；范围从指定 Message 起（包含边界），按 sequence 升序。 */
  read_history: (from_sequence?: number) => Promise<readonly SessionMessage[]>;
  /** 当前 Composer 命名空间内的派生表事务。 */
  derived: SessionDerivedStore;
  /** 当前 Turn 快照。 */
  turn: SessionComposeTurn;
}

/** 触发一次派生上下文推进的稳定领域原因。 */
export type SessionContextAdvanceTrigger =
  /** Provider 明确拒绝超出上下文窗口的请求。 */
  | "provider_context_limit"
  /** Provider usage 已达到主动推进阈值。 */
  | "usage_pressure"
  /** 最终请求估算超过包含输出和协议余量的输入预算。 */
  | "request_budget"
  /** 用户主动请求压缩当前 Session 的稳定历史。 */
  | "manual";

/** 上下文推进输入。 */
export interface SessionContextAdvanceInput {
  /** 普通请求的固定开销及动态参考快照；与摘要模型的输入窗口独立。 */
  request_snapshot?: import("./ContextCompaction.js").ContextRequestSnapshot;
  /** 同一代、模型和窗口内观察输入增长，返回连续被冷却阻止的次数；零表示可尝试。 */
  observe_cooldown?: (generation: string, model_id: string, window: number | undefined, tokens: number) => number;
  /** 读取本次历史之前捕获的存储版本，发布时必须仍有效。 */
  checkpoint_guard?: import("@/types/store/AgentSessionConfiguration.js").CheckpointGuard;
  /** 当前 Session 身份快照。 */
  session: SessionComposeIdentity;
  /** 调用方读取的 canonical history 只读快照，按 sequence 升序。 */
  history: readonly SessionMessage[];
  /** 当前 Composer 命名空间内的派生表事务。 */
  derived: SessionDerivedStore;
  /** 触发本次推进的稳定领域原因。 */
  trigger: SessionContextAdvanceTrigger;
  /** 用于生成派生摘要的当前模型。 */
  model?: ModelClient;
  /** 摘要使用模型声明的完整窗口，容量未知时才沿用普通请求的有效窗口。 */
  context_window?: number;
  /** 当前 Turn 的取消信号；取消后禁止提交 checkpoint。 */
  abort_signal?: AbortSignal;
  /** 确认存在有效推进区间后、开始耗时工作前调用并等待；空操作不调用，由调用方负责隔离观测失败。 */
  on_advance_start?: () => Promise<void>;
  /** 模型请求逐次失败的可选观测入口。 */
  on_model_request_failure?: ModelRequestFailureReporter;
  /** 摘要批次元信息观测入口；回调失败不影响压缩结果。 */
  on_compaction_diagnostic?: (diagnostic: ContextCompactionDiagnostic) => Promise<void>;
}

/** Composer 对本次模型上下文的只读诊断。 */
export interface SessionContextDiagnostics {
  /** 生成当前上下文的 Composer 名称。 */
  composer_name: string;
  /** 当前上下文覆盖到的最新 canonical Message sequence。 */
  through_sequence?: number;
  /** 当前派生边界在 Message 内覆盖到的 Part sequence。 */
  through_part_sequence?: number;
  /** 当前上下文是否使用了派生摘要。 */
  derived: boolean;
  /** 当前使用的可选派生记录标识。 */
  derivation_id?: string;
  /** 最后一条 user 消息是本步追加的临时 Block 参考，下一步允许移到新增历史之后。 */
  trailing_block_context?: boolean;
}

/** Composer 为一次模型 Step 生成的完整输入。 */
export interface SessionStepInput {
  /** 当前 Turn 的基础 system messages；同轮 Step 复用，必要更正在请求边界替换同源块。 */
  system: SessionSystemMessage[];
  /** 与基础 system messages 对应的可解释 blocks；不包含动态摘要。 */
  system_blocks?: AgentSessionSystemBlock[];
  /** 每次 compose 生成的动态 system 上下文，追加在 Turn 基线后；其派生状态由 Composer 独立持久化。 */
  context_system_blocks?: AgentSessionSystemBlock[];
  /** 当前 Step 已转换完成的标准模型消息。 */
  messages: ModelMessage[];
  /** 请求超预算时，以指定的历史引用额度重新投影 messages。零额度仅移除可选引用，始终保留未摘要的消息。 */
  fit_history?: (available_tokens: number) => ModelMessage[];
  /** 当前 Step 可调用的工具集合；执行前由 StepInput 绑定调用环境。 */
  tools: Record<string, AgentTool>;
  /** 本次上下文组装诊断。 */
  context_diagnostics?: SessionContextDiagnostics;
}

/** Session 级可替换 Composer。 */
export interface SessionComposer {
  /**
   * Composer 稳定名称。
   *
   * 关键点（中文）：该值同时作为派生表命名空间，派生表前缀固定为 `composer_<name>_`。
   */
  readonly name: string;
  /** 启用 Checkpoint 推进时，调用方会在读取历史前准备普通请求快照和写入版本。 */
  readonly uses_checkpoint?: boolean;
  /** 初始化当前 Composer 的派生 schema；没有派生状态时可以是空实现。 */
  initialize(input: SessionComposerInitializeInput): Promise<void>;
  /** 组装一次模型 Step 使用的最终输入。 */
  compose(input: SessionComposeInput): Promise<SessionStepInput>;
  /** 返回推进终态。无需 Checkpoint 的实现可直接用布尔值表示是否推进。 */
  advance_context(input: SessionContextAdvanceInput): Promise<CompactResult | boolean>;
}
