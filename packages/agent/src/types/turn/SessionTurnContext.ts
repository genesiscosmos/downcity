/**
 * SessionTurnContext：一次 Session Turn 的统一执行上下文契约。
 *
 * 关键点（中文）
 * - 根对象统一承载一个 Turn 的身份、生命周期、Step、输入和输出协作能力。
 * - 分区用于表达领域职责，不引入多套彼此独立的 Context。
 * - 可变状态只能通过行为方法更新，消费者不能直接操作内部数组、lease 或 callback。
 */

import type { ModelClient, ToolEffect, SessionInputContent, SessionUserMessage, SessionAgentContent, SessionInteractionPort, SessionDescriptor, SessionHookContextBlock, ModelRequestFailureNotice, SessionCallContext } from "@downcity/type";
import type { SessionAssistantOutput, SessionAssistantResultBatch } from "@/types/turn/SessionAssistantOutput.js";
import type { AgentSessionActionCallback, AgentSessionActionEvent } from "@/types/sdk/AgentSessionAction.js";

/** 内部输入可显式提供幂等键；省略时由 Turn FIFO 在暂存时生成一次。 */
export type SessionTurnInputInput = Omit<SessionInputContent, "input_id"> & {
  /** 稳定接收标识；用于跨重试去重，省略时仅在当前暂存命令内保持稳定。 */
  input_id?: string;
};

/**
 * 创建一个 Session Turn 上下文所需的稳定输入。
 *
 * 该类型只服务 SDK 内部装配，不代表另一种运行上下文。
 */
export interface SessionTurnContextInit extends SessionCallContext {
  /** Turn 开始时从所属 Agent 读取的模型；后续 Agent 重配不改变本次执行依赖。 */
  model?: ModelClient;
  /** Turn 启动时捕获的会话窗口上限，省略时自动。 */
  context_window?: number;
  /** 当前执行所属的 Session 标识。 */
  session_id: string;

  /** 当前执行所属的非空 Turn 标识。 */
  turn_id: string;

  /** 当前执行代次；显式重试使用新身份，恢复沿用持久化身份。 */
  execution_id?: string;

  /** 当前 Agent 绑定的项目根目录。 */
  project_root?: string;

  /** 上游取消信号；上下文会把它转发到自身拥有的运行生命周期。 */
  abort_signal?: AbortSignal;

  /** 在 Step 检查点提交 Session 输入队列；持久化消息由 Composer 重新读取。 */
  commit_step_input?: () => Promise<void>;

  /** 暂存运行时 input；完整 Step 检查点通过当前 Assistant writer 持久化。 */
  append_input?: (input: SessionTurnInputInput) => Promise<void>;

  /** 判断是否仍有等待下一个 Step 消费的 User prompt。 */
  has_pending_step_input?: () => boolean;

  /** Executor 写入 canonical Assistant Message 使用的唯一输出端口。 */
  assistant_output?: SessionAssistantOutput;

  /** 当前 Session 执行面创建用户异步交互的端口。 */
  interactions?: SessionInteractionPort;

  /** 当前 Turn effects 追加后触发的实时观测回调，宿主可据此广播文件改动摘要。 */
  on_effects_changed?: (effects: readonly ToolEffect[]) => void;

  /** 把辅助 Action 持久化并发布为 Session 事件的回调。 */
  publish_action?: AgentSessionActionCallback;

  /** 把内部模型请求失败交给 Session 边界投影。 */
  report_model_request_failure?: (notice: ModelRequestFailureNotice) => void;
}

/**
 * 一个 Session Turn 的执行上下文中台。
 */
export interface SessionTurnContext {
  /** 本轮唯一的模型执行依赖，整个 Turn 和本轮压缩共用；没有模型的恢复收口可以为空。 */
  readonly model: ModelClient | undefined;
  /** 整轮固定的会话窗口上限，模型解析完成后再按真实容量收紧。 */
  readonly context_window?: number;
  /** 当前运行的稳定身份与项目归属。 */
  readonly session: SessionDescriptor & {
    /** 当前执行所属的 Session 标识。 */
    readonly session_id: string;

    /** 当前执行所属的 Turn 标识。 */
    readonly turn_id: string;

    /** 当前执行代次，取消及子工作只作用于这一代。 */
    readonly execution_id: string;

    /** 当前 Agent 绑定的项目根目录。 */
    readonly project_root?: string;
  };

  /** 当前运行的取消与清理生命周期。 */
  readonly lifecycle: {
    /** 模型、Tool 与长耗时任务共同监听的取消信号。 */
    readonly abort_signal: AbortSignal;

    /** 请求停止当前运行；重复调用保持幂等。 */
    abort(reason?: unknown): void;

    /** 释放上游信号监听与当前 Step 资源；重复调用保持幂等。 */
    dispose(): Promise<void>;
  };

  /** 在明确 Step 检查点提交和读取的有效运行快照。 */
  readonly step: {
    /** 当前 Step 已提交生效的 Workspace env 快照。 */
    readonly workspace_env?: Readonly<Record<string, string>>;

    /** 当前 Step 已提交生效的 Agent instruction 快照。 */
    readonly agent_systems: readonly string[];

    /** 当前 Step 已提交的扩展动态上下文，重试保留原请求副本。 */
    readonly block_context_fragments: readonly SessionHookContextBlock[];

    /** 原子提交当前 Step 使用的 env 与 instruction 快照。 */
    commit(input: {
      /** 即将在当前 Step 生效的 Workspace env。 */
      workspace_env: Readonly<Record<string, string>>;

      /** 即将在当前 Step 生效的 Agent instruction。 */
      agent_systems: readonly string[];
    }): void;

    /** 在请求边界解析并提交动态上下文；重试由原输入直接恢复，不重新采集。 */
    resolve_block_context_fragments(
      resolver: () => Promise<readonly SessionHookContextBlock[]>,
    ): Promise<readonly SessionHookContextBlock[]>;
  };

  /** 当前运行的动态 User 输入。 */
  readonly input: {
    /** 登记已经持久化、属于本 Turn 的 canonical User Message。 */
    observe_user_message(message: SessionUserMessage): void;

    /** 返回本 Turn 已登记 User Message 的不可变快照。 */
    user_messages(): readonly SessionUserMessage[];

    /** 提交输入队列；下一 Step 由 Composer 重新读取 canonical history。 */
    checkpoint(): Promise<void>;

    /** 判断是否有等待下一个 Step 消费的 Session prompt。 */
    has_pending(): boolean;

    /** 暂存只供模型消费的内部输入；下次 compose 前由完整 Step 检查点落盘，返回不代表已持久化。 */
    append_input(input: SessionTurnInputInput): Promise<void>;

  };

  /** 当前运行的 Assistant Message 与辅助 Action 输出能力。 */
  readonly output: {
    /** canonical Assistant Message 的唯一写入端口。 */
    readonly assistant?: SessionAssistantOutput;

    /** 把 Action 产生的 Assistant Parts 加入当前 Step 收口队列。 */
    enqueue_assistant_parts(parts: readonly SessionAgentContent[], publication?: Omit<SessionAssistantResultBatch, "parts">): void;

    /** 消费当前 Step 中等待写入 canonical Assistant Message 的 Parts。 */
    take_assistant_parts(): SessionAssistantResultBatch[];

    /** 发布一条不进入 LLM 输入的 Session Action。 */
    publish_action(event: AgentSessionActionEvent): Promise<void>;

    /** 把当前 Turn 的内部模型请求失败交给 Session 边界。 */
    report_model_request_failure(
      notice: ModelRequestFailureNotice,
    ): void;
  };

  /** 当前 Turn 已经发生、等待在收口检查点投影的 Tool 副作用。 */
  readonly effects: {
    /** 按实际发生顺序追加 Tool 副作用。 */
    append(effects: readonly ToolEffect[]): void;

    /** 返回当前 Turn 已收集副作用的不可变快照。 */
    snapshot(): readonly ToolEffect[];
  };

  /** 当前 Session 执行面创建用户异步交互的端口。 */
  readonly interactions?: SessionInteractionPort;
}

export type {
  AgentSessionActionCallback,
  AgentSessionActionEvent,
};
