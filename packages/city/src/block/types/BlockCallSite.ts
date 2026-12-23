/**
 * Block 调用的中立来源身份与容器运行时端口。
 *
 * 关键点（中文）
 * - `BlockCallSite` 是所有入口共同的输入形状：模型工具、检查点 hooks、HTTP/RPC、嵌套调用。
 *   它是 `ToolCallContext` 的结构子集，因此 Session 入口可直接传 `ToolCallContext`，
 *   不需要适配层；HTTP/RPC 入口直接构造字面量，不再伪造 Session 对象。
 * - `BlockRuntimeHost` 是容器实现的能力端口：既负责组装调用环境（`context_for`），
 *   也提供 Block 之间的嵌套调用面（`blocks_for`）。依赖是它的字段而非闭包。
 */

import type {
  SessionInteractionPort,
  SessionCallContext,
  WorkspaceRuntime,
} from "@downcity/type";
import type { BlockCityBlocks, BlockContext } from "./BlockContext.js";
import type { BlockJsonValue } from "./Json.js";
import type { BlockActionResult, BlockSnapshot } from "./BlockRuntime.js";

/** 一次 Block 调用的来源身份。 */
export interface BlockCallSite extends Partial<SessionCallContext> {
  /** 发起调用的 Agent 稳定标识。 */
  readonly agent_id: string;

  /** 调用所属 Workspace；缺失时由容器报出装配错误。 */
  readonly workspace?: WorkspaceRuntime;

  /** 调用所属 Session 标识；非 Session 入口为空。 */
  readonly session_id?: string;

  /** 调用所属 Turn 标识。 */
  readonly turn_id?: string;

  /** 当前实际执行身份；同一 Turn 的重试使用独立值。 */
  readonly execution_id?: string;

  /** 当前 Step 提交的 Workspace 环境快照。 */
  readonly workspace_env?: Readonly<Record<string, string>>;

  /** 当前 Step 提交的 Agent 指令快照。 */
  readonly agent_instructions?: readonly string[];

  /**
   * 上游模型协议分配的工具调用标识。
   *
   * 关键点（中文）
   * - 与 `ToolCallContext.tool_call_id` 同名同义；非工具入口（HTTP/RPC/hook）为空。
   * - 它必须来自上游，容器不得自行合成：审批需要用它回查真实 Tool Part。
   */
  readonly tool_call_id?: string;

  /** 上游取消信号。 */
  readonly abort_signal?: AbortSignal;

  /** 正式消息点击没有模型 Tool Part；这里仅接收经过校验的单次审批，缺少端口时拒绝。 */
  readonly confirm_view_action?: (input: {
    /** 实际请求审批的 Block 名称。 */ readonly block: string;
    /** 实际请求审批的 Action 名称。 */ readonly action: string;
    /** 通过 Action schema 后交给用户核对的参数快照。 */ readonly input: BlockJsonValue;
  }) => Promise<boolean>;

  /** 上游交互端口；缺失时注入拒绝式实现。 */
  readonly interactions?: SessionInteractionPort;
}

/**
 * 调用身份覆盖。
 *
 * 关键点（中文）：直连入口（`city.blocks.scope`）没有 Session 环境，
 * 需要用它与基础来源身份合并，声明本次调用属于哪个 Session / Turn。
 * 只能覆盖身份字段，不能覆盖 agent_id 与 workspace。
 */
export type BlockCallSiteOverride = Partial<SessionCallContext> & Pick<
  BlockCallSite,
  "session_id" | "turn_id" | "execution_id" | "workspace_env" | "agent_instructions" | "tool_call_id"
>;

/**
 * 容器为 Block 代码提供的运行时端口。
 *
 * 关键点（中文）
 * - 由 CityBlockRuntime 实现；storage、registry、host 是它的字段。
 * - `context_for` 是唯一的环境组装入口，取代此前的 context_factory 闭包。
 */
export interface BlockRuntimeHost {
  /**
   * 组装指定 Block 在本次调用中的环境。
   *
   * 关键点（中文）：反查 Agent、解析 Workspace 归属、分配 Block 私有存储作用域、
   * 由来源身份派生本次调用，都在这里完成。
   */
  /**
   * 组装指定 Block 在本次调用中的环境。
   *
   * 关键点（中文）：反查 Agent、解析 Workspace 归属、分配 Block 私有存储作用域、
   * 由来源身份派生本次调用，都在这里完成。
   */
  context_for(block_id: string, site: BlockCallSite): BlockContext;
  /** 在实际执行动作前复核宿主持久化的调用身份。 */
  check_action?(block: string, action: string, site: BlockCallSite): Promise<void>;

  /** 为指定调用来源构造 Block 之间的调用面。 */
  blocks_for(site: BlockCallSite): BlockCityBlocks;

  /** 读取指定 block 定义；不存在时返回 null。 */
  get_block(block_id: string): unknown | null;

  /** 列出当前全部 block 快照。 */
  snapshots(): BlockSnapshot[];

  /** 执行一次 block action。 */
  run_action(input: {
    /** Block 名称。 */
    readonly block: string;
    /** Action 名称。 */
    readonly action: string;
    /** 可选 JSON payload。 */
    readonly payload?: BlockJsonValue;
    /** 调用来源身份。 */
    readonly site: BlockCallSite;
  }): Promise<BlockActionResult<BlockJsonValue>>;

  /** 在指定来源身份下运行一个 pipeline 点。 */
  pipeline<TValue extends BlockJsonValue>(
    point_name: string,
    value: TValue,
    site: BlockCallSite,
  ): Promise<TValue>;

  /** 在指定来源身份下运行一个 effect 点。 */
  effect<TValue extends BlockJsonValue>(
    point_name: string,
    value: TValue,
    site: BlockCallSite,
  ): Promise<void>;
}
