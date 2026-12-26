/**
 * City BlockDefinition Action、Hook、生命周期与观察协议。
 *
 * 本模块不依赖 Agent 内核；City 通过受限上下文把领域对象投影给 BlockDefinition。
 */

import type { Command } from "commander";
import type { Hono } from "hono";
import type { Context as HonoContext } from "hono";
import type { z } from "zod";
import type {
  AuthRoutePolicy,
  SessionAgentContent,
  SessionModelUserContent,
} from "@downcity/type";
import type { BlockContext } from "./BlockContext.js";
import type { BlockJsonObject, BlockJsonValue } from "./Json.js";
import type { BlockLifecycleContext } from "./BlockHost.js";
import type { StepSnapshot } from "./StepSnapshot.js";

/** Action 可以追加到 Session 的一条消息。 */
export type BlockActionMessage =
  | {
      /** User 内容在下一 Step 生效。 */
      readonly role: "user";
      /** User 消息内容。 */
      readonly parts: SessionModelUserContent[];
    }
  | {
      /** Agent 内容写入当前回复。 */
      readonly role: "agent";
      /** Agent 消息内容。 */
      readonly parts: SessionAgentContent[];
    };

/** BlockDefinition Action 执行结果。 */
export interface BlockActionResult<TResult extends BlockJsonValue = BlockJsonValue> {
  /** Action 是否成功。 */
  readonly success: boolean;
  /** 可序列化结果数据。 */
  readonly data?: TResult;
  /** 失败时的稳定错误文本。 */
  readonly error?: string;
  /** 面向人类的结果摘要。 */
  readonly message?: string;
  /** 显式请求交接业务数据；仅宿主已绑定固定指令的 Action 可在 Hook 中触发模型。 */
  readonly handoff?: "ask";
  /** Action 执行后写入 Session 的消息。 */
  readonly messages?: BlockActionMessage[];
}

/** 当前调用所属的 Session 执行身份。 */
export interface BlockSessionExecutionScope {
  /** Session 稳定标识。 */
  readonly session_id: string;
  /** Session 来源。 */
  readonly type: import("@downcity/type").SessionType;
  /** 当前会话的业务用途。 */
  readonly kind: string;
  /** Turn 稳定标识。 */
  readonly turn_id: string;
}

/** BlockDefinition Action 命令输入。 */
export interface BlockActionCommandInput {
  /** 位置参数。 */
  readonly args: string[];
  /** Commander 解析后的选项。 */
  readonly opts: Record<string, BlockJsonValue>;
}

/** BlockDefinition Action 的 CLI 适配声明。 */
export interface BlockActionCommand<TInput extends BlockJsonValue = BlockJsonValue> {
  /** 命令用途说明。 */
  readonly description: string;
  /** 配置 Commander 子命令。 */
  readonly configure?: (command: Command) => void;
  /** 把 CLI 输入映射为 Action payload。 */
  readonly map_input: (input: BlockActionCommandInput) => TInput | Promise<TInput>;
}

/** BlockDefinition Action 的 HTTP 适配声明。 */
export interface BlockActionApi<TInput extends BlockJsonValue = BlockJsonValue> {
  /** HTTP 方法。 */
  readonly method?: "GET" | "POST" | "PUT" | "DELETE";
  /** 相对 BlockDefinition HTTP 根的路径。 */
  readonly path?: string;
  /** 把 HTTP 请求映射为 Action payload。 */
  readonly map_input?: (context: HonoContext) => TInput | Promise<TInput>;
}

/** BlockDefinition Action 调用示例。 */
export interface BlockActionExample<TInput extends BlockJsonValue = BlockJsonValue> {
  /** 示例标题。 */
  readonly title: string;
  /** 示例补充说明。 */
  readonly description?: string;
  /** 示例 payload。 */
  readonly payload: TInput;
}

/** BlockDefinition Action 输入校验与展示 schema。 */
export interface BlockActionInputSchema<TInput extends BlockJsonValue = BlockJsonValue> {
  /** 运行时 Zod 校验器。 */
  readonly zod?: z.ZodTypeAny;
  /** 面向模型与 UI 的 JSON Schema。 */
  readonly json_schema?: BlockJsonObject;
}

/** 仅供类型检查，阻止 SDK 调用方手工构造执行参数；授权由 City 调度器完成。 */
declare const action_invocation: unique symbol;

/** 单个 BlockDefinition Action。 */
export interface BlockAction<TInput extends BlockJsonValue = BlockJsonValue, TResult extends BlockJsonValue = BlockJsonValue> {
  /** Action 用途说明；进入模型侧动作索引。 */
  readonly description?: string;
  /**
   * 返回结构说明；进入模型侧动作索引，让模型在调用前知道拿到什么。
   *
   * 关键点（中文）
   * - 未声明时索引只给出动作摘要，不描述返回结构。
   */
  readonly returns?: string;
  /**
   * 读写性质。
   *
   * 关键点（中文）
   * - `read` 只读事实；`write` 会消耗额度、写文件或改变外部状态。
   * - 这是准确的元数据，供模型在调用前判断代价，**不**直接触发审批；
   *   是否停下来问由 `approval` 决定。
   */
  readonly access?: "read" | "write";
  /**
   * 是否在执行前请求用户审批；always 强制逐次用户决定，不能被会话自动审批模式放行。
   *
   * 关键点（中文）
   * - 由统一执行流水线在参数校验之后、执行之前处理；动作实现不自己读取审批模式。
   * - 审批归属到真实模型工具调用：无 Session 入口或缺失 `tool_call_id` 时明确失败，
   *   不静默放行，也不生成无人响应的 pending Interaction。
   */
  readonly approval?: boolean | "always";
  /** Action 输入 schema。 */
  readonly input_schema?: BlockActionInputSchema<TInput>;
  /** 成功回执 data 的 JSON Schema，供调用方生成类型；执行器负责保证结果符合声明。 */
  readonly output_schema?: BlockJsonObject;
  /** Action 示例。 */
  readonly examples?: BlockActionExample<TInput>[];
  /** Action 协作式超时上限。 */
  readonly timeout_ms?: number;
  /** 可选 CLI 适配。 */
  readonly command?: BlockActionCommand<TInput>;
  /** 可选 HTTP 适配。 */
  readonly api?: BlockActionApi<TInput>;
  /** City 内部回调。外部调用使用 context.city.blocks.run_action，内部包装只能转发当前调用。 */
  readonly execute: (input: {
    /** 仅 City 在参数解析和审批通过后建立此调用类型。 */
    readonly [action_invocation]: true;
    /** City 创建的动态 BlockDefinition 上下文。 */
    readonly context: BlockContext;
    /** 已校验的 Action payload。 */
    readonly input: TInput;
    /** 当前 BlockDefinition ID。 */
    readonly block_name: string;
    /** 当前 Action ID。 */
    readonly action_name: string;
  }) => BlockActionResult<TResult> | Promise<BlockActionResult<TResult>>;
}

/** BlockDefinition Action 集合。 */
export type BlockActions = Record<string, BlockAction | SchemaAction>;

/** 异构目录保留元数据，但隐藏具体输入类型。只有校验当前动作的 schema 后才能调用。 */
type SchemaAction = Omit<BlockAction, "execute" | "input_schema"> & {
  /** 窄输入动作必须提供运行时校验器。 */
  readonly input_schema: BlockActionInputSchema & Required<Pick<BlockActionInputSchema, "zod">>;
  /** 目录本身无法证明输入属于哪个动作。 */
  readonly execute: BlockAction<never>["execute"];
};

/** BlockDefinition pipeline 处理器。 */
export type BlockPipelineHook<TValue extends BlockJsonValue = BlockJsonValue> = (input: {
  /** 动态 BlockDefinition 上下文。 */ readonly context: BlockContext;
  /** 当前管线值。 */ readonly value: TValue;
  /** 当前 BlockDefinition ID。 */ readonly block: string;
}) => TValue | Promise<TValue>;

/** BlockDefinition guard 处理器。 */
export type BlockGuardHook<TValue extends BlockJsonValue = BlockJsonValue> = (input: {
  /** 动态 BlockDefinition 上下文。 */ readonly context: BlockContext;
  /** 当前校验值。 */ readonly value: TValue;
  /** 当前 BlockDefinition ID。 */ readonly block: string;
}) => void | Promise<void>;

/** BlockDefinition effect 处理器。 */
export type BlockEffectHook<TValue extends BlockJsonValue = BlockJsonValue> = ((input: {
  /** 动态 BlockDefinition 上下文。 */ readonly context: BlockContext;
  /** 当前事件值。 */ readonly value: TValue;
  /** 当前 BlockDefinition ID。 */ readonly block: string;
}) => void | Promise<void>) & {
  /** Block 内稳定的回调名；完成 Hook 必填，不能使用数组位置代替身份。 */
  readonly handler_id?: string;
};

/** BlockDefinition resolve 处理器。 */
export type BlockResolveHook<TInput extends BlockJsonValue = BlockJsonValue, TResult extends BlockJsonValue = BlockJsonValue> = (input: {
  /** 动态 BlockDefinition 上下文。 */ readonly context: BlockContext;
  /** 当前解析输入。 */ readonly value: TInput;
  /** 当前 BlockDefinition ID。 */ readonly block: string;
}) => TResult | Promise<TResult>;

/** BlockDefinition Hook 集合。 */
export interface BlockSessionHooks {
  /** Pipeline 点映射。 */ readonly pipeline?: Record<string, BlockPipelineHook[]>;
  /** Guard 点映射。 */ readonly guard?: Record<string, BlockGuardHook[]>;
  /** Effect 点映射。 */ readonly effect?: Record<string, BlockEffectHook[]>;
}

/** BlockDefinition Resolve 点集合。 */
export type BlockResolves = Record<string, BlockResolveHook>;

/** BlockDefinition 当前可用性。 */
export interface BlockAvailability {
  /** 当前 City 是否已经注册此 BlockDefinition。 */ readonly enabled: boolean;
  /** 当前环境是否满足执行要求。 */ readonly available: boolean;
  /** 不可用原因。 */ readonly reasons: string[];
}

/** BlockDefinition 向 City HTTP transport 声明的一组路由。 */
export interface BlockHttpRegistration {
  /** 当前路由组要求的鉴权策略。 */
  readonly auth_policies?: AuthRoutePolicy[];
  /** 把路由注册到 City 提供的隔离应用。 */
  readonly register: (input: {
    /** 当前路由组使用的 Hono 应用。 */
    readonly app: Hono;
    /** 动态读取当前请求对应的 BlockDefinition 上下文。 */
    readonly get_context: () => BlockContext;
    /** 当前 BlockDefinition 稳定 ID。 */
    readonly block_name: string;
  }) => void;
}

/** BlockDefinition 的 HTTP transport 扩展声明。 */
export interface BlockHttpDefinition {
  /** City Server 可挂载的路由。 */
  readonly server?: BlockHttpRegistration;
}

/** City 中一个 BlockDefinition 的 Agent 执行模块。 */
export interface BlockDefinition {
  /** 宿主直接注册 SDK 实例时可声明的稳定版本；有宿主装配标记时以该标记为准。 */
  readonly version?: string;
  /** 从本次调用的公开快照提取可持久化的小字段；不可执行动作或依赖实时资源。 */
  readonly summarize?: import("@downcity/type").SessionToolSummarizer;
  /** 本 Block 自行提供 Agent 关联与运行占用的报告/门禁；宿主按端口注册，不按 Block 类型分支。 */
  readonly agent_resources?: import("../../city/types/AgentResourceOwner.js").AgentResourceOwner;
  /** 按完整宿主协议声明的静态前端集合，由宿主选择且不影响后端生命周期。 */
  readonly renderers?: import("./BlockRendererBinding.js").BlockRendererBindings;
  /** 按语言标签声明的可选展示标题；无匹配语言时使用 title，身份仍由 name 决定。 */
  readonly title_locales?: Readonly<Record<string, string>>;
  /** BlockDefinition 稳定 ID。 */ readonly name: string;
  /** BlockDefinition 用户可见标题。 */ readonly title: string;
  /** BlockDefinition 用途说明。 */ readonly description: string;
  /** BlockDefinition Action 集合。 */ readonly actions?: BlockActions;
  /** 同一 Block 输出的观察源声明；不会自动变为模型工具。 */
  readonly events?: import("./BlockWatch.js").BlockEvents;
  /** 按会话用途禁止发现和执行动作，值为给调用者的拒绝说明。 */
  readonly blocked_session_kinds?: Readonly<Record<string, string>>;
  /** 在 Session 运行时检查点调用的处理器。 */
  readonly session_hooks?: BlockSessionHooks;
  /** BlockDefinition Resolve 点集合。 */ readonly resolves?: BlockResolves;
  /** 构建当前执行范围的 system 文本。 */
  readonly system?: (
    context: BlockContext,
    snapshot: StepSnapshot,
  ) => string | Promise<string>;
  /** Block 加入 City 时初始化自身拥有的长期资源；每个 City 只执行一次。 */
  readonly initialize?: (context: BlockLifecycleContext) => void | Promise<void>;
  /** Block 离开 City且已有调用收口后释放自身拥有的长期资源。 */
  readonly dispose?: (context: BlockLifecycleContext) => void | Promise<void>;
  /** 检查当前动态上下文的可用性。 */
  readonly availability?: (context: BlockContext) => BlockAvailability | Promise<BlockAvailability>;
  /** BlockDefinition 的可选 HTTP 路由声明。 */
  readonly http?: BlockHttpDefinition;

}

/** City 可注册的 BlockDefinition 静态定义与入口。 */
export interface CityBlockRegistration {
  /** 用户文档绝对路径。 */ readonly readme: string;
  /** 是否提供与工作区分离的设置中心 Config 面板。 */ readonly has_config: boolean;
  /** 是否提供配套主内容。 */ readonly has_mainview: boolean;
  /** City 持有的唯一 BlockDefinition 实例。 */ readonly block: BlockDefinition;
}

/** BlockDefinition 当前运行状态。 */
export type BlockState = "initializing" | "ready" | "error" | "disposing" | "cleanup_failed";

/** BlockDefinition 可观察快照。 */
export interface BlockSnapshot extends BlockRuntimeOrigin, Pick<BlockView, "actions" | "events"> {
  /** BlockDefinition 稳定 ID。 */ readonly name: string;
  /** BlockDefinition 用户可见标题。 */ readonly title: string;
  /** BlockDefinition 用途说明。 */ readonly description: string;
  /** 当前运行状态。 */ readonly status: BlockState;
  /** 注册时间戳。 */ readonly registered_at: number;
  /** 最近更新时间戳。 */ readonly updated_at: number;
  /** 最近错误。 */ readonly last_error?: string;
  /** 初始化失败的原始可展示原因；清理失败不会覆盖此原因。 */ readonly initialization_error?: string;
  /** 尚未成功释放的资源原因；实例继续由 City 持有直到清理完成。 */ readonly cleanup_error?: string;
}

/** 当前注册实例的运行身份，仅描述宿主已经选定的执行方式。 */
export interface BlockRuntimeOrigin {
  /** 实例来源；未经过专用装配的 SDK 实例归属 host。 */
  readonly source: "builtin" | "local" | "git" | "project" | "host";
  /** 实际执行位置，由宿主标记，调用参数不能指定或覆盖。 */
  readonly execution: "host" | "worker";
  /** 当前发布包、已验证快照或宿主指定的版本，无法确认时省略。 */
  readonly version?: string;
}

/** BlockDefinition 概览。 */
export interface BlockView extends BlockRuntimeOrigin {
  /** BlockDefinition 稳定 ID。 */ readonly name: string;
  /** BlockDefinition 标题。 */ readonly title: string;
  /** BlockDefinition 描述。 */ readonly description: string;
  /** Action ID 列表。 */ readonly actions: string[];
  /** 模块声明的观察源名称，按稳定顺序列出。 */ readonly events: string[];
  /** Pipeline 点列表。 */ readonly pipelines: string[];
  /** Guard 点列表。 */ readonly guards: string[];
  /** Effect 点列表。 */ readonly effects: string[];
  /** Resolve 点列表。 */ readonly resolves: string[];
  /** 是否提供 system。 */ readonly has_system: boolean;
  /** 是否提供 availability。 */ readonly has_availability: boolean;
}

/** BlockDefinition Action 元数据视图。 */
export interface BlockActionReadView {
  /** Action ID。 */ readonly name: string;
  /** Action 描述。 */ readonly description: string;
  /** 读写性质；未声明时为 read。 */ readonly access: "read" | "write";
  /** 是否在执行前请求用户审批；未声明时为 false。 */ readonly approval: boolean | "always";
  /** 返回结构说明；未声明时为空串。 */ readonly returns: string;
  /** 是否有输入 schema。 */ readonly has_input_schema: boolean;
  /** JSON Schema。 */ readonly input_schema?: BlockJsonValue;
  /** Action 示例。 */ readonly examples?: BlockActionExample[];
  /** 是否提供 CLI 适配。 */ readonly has_command: boolean;
  /** 是否提供 HTTP 适配。 */ readonly has_api: boolean;
}

/** BlockDefinition 详情视图。 */
export interface BlockReadView extends BlockRuntimeOrigin {
  /** BlockDefinition ID。 */ readonly name: string;
  /** BlockDefinition 标题。 */ readonly title: string;
  /** BlockDefinition 描述。 */ readonly description: string;
  /** 观察源的公开契约，不包含活跃连接或可执行函数。 */ readonly events: import("./BlockWatch.js").BlockWatchView[];
  /** Action 元数据。 */ readonly actions: BlockActionReadView[];
}
