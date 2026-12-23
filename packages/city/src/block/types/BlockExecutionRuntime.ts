/**
 * Block 在 Agent/Workspace 范围内的执行协议。
 *
 * 关键点（中文）
 * - Agent 不认识 Registry：它拿到的工具与 Hook 已经是编译产物。
 * - 这份接口只服务 Block 之间的嵌套调用与 Context 投影，不进入 Agent。
 * - Registry 保护当前执行中的能力使用，调用者不直接操作释放句柄。
 */

import type {
  BlockActionResult,
  BlockAvailability,
  BlockDefinition,
  BlockJsonValue as JsonValue,
  BlockReadView,
  BlockSnapshot,
  BlockView,
} from "@/block/index.js";
import type { BlockCallSite, BlockCallSiteOverride } from "./BlockCallSite.js";
import type { SessionInteractionPort } from "@downcity/type";

/** 当前 Agent/Workspace 可用的 Block 调用面。 */
export interface AgentBlockRuntime {
  /** 判断 block 是否已注册。 */
  has(block_name: string): boolean;
  /** 读取单个 block 定义。 */
  get(block_name: string): BlockDefinition | null;
  /** 读取单个 block 注册快照。 */
  status(block_name: string): BlockSnapshot | null;
  /** 列出全部已注册 block 快照。 */
  snapshots(): BlockSnapshot[];
  /** 列出全部已注册 block。 */
  list(): BlockView[];
  /** 读取 block / action metadata。 */
  read(params: {
    /** Block 名称。 */
    block?: string;
    /** Action 名称。 */
    action?: string;
  }): BlockReadView | { blocks: BlockView[] };
  /** 检查指定 block 可用性。 */
  availability(block_name: string): Promise<BlockAvailability>;
  /** 运行指定 block action。 */
  run_action(params: {
    /** Block 名称。 */
    block: string;
    /** Action 名称。 */
    action: string;
    /** Action Payload（可选）。 */
    payload?: JsonValue;
    /**
     * 调用身份覆盖（可选）。
     *
     * 关键点（中文）：直连入口（`city.blocks.scope`）没有 Session 环境，
     * 需要显式声明本次调用属于哪个 Session / Turn。
     */
    execution_context?: BlockCallSiteOverride;
  }): Promise<BlockActionResult<JsonValue>>;
  /** 运行 pipeline 点，按顺序链式变换值。 */
  pipeline<T = JsonValue>(point_name: string, value: T): Promise<T>;
  /** 运行 guard 点；任一处理器抛错即终止。 */
  guard<T = JsonValue>(point_name: string, value: T): Promise<void>;
  /** 运行 effect 点；只执行副作用。 */
  effect<T = JsonValue>(point_name: string, value: T): Promise<void>;
  /** 运行 resolve 点；要求存在且仅存在一个处理器。 */
  resolve<TInput = JsonValue, TOutput = JsonValue>(
    point_name: string,
    value: TInput,
  ): Promise<TOutput>;
}

export type {
  BlockEffectHook,
  BlockGuardHook,
  BlockSessionHooks,
  BlockPipelineHook,
  BlockResolveHook,
  BlockResolves,
} from "@/block/index.js";
