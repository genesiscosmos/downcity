/**
 * Power 在 Agent/Workspace 范围内的执行协议。
 *
 * 关键点（中文）
 * - Agent 不认识 Registry：它拿到的工具与 Hook 已经是编译产物。
 * - 这份接口只服务 Power 之间的嵌套调用与 Context 投影，不进入 Agent。
 * - Registry 保护当前执行中的能力使用，调用者不直接操作释放句柄。
 */

import type {
  PowerActionResult,
  PowerAvailability,
  PowerDefinition,
  PowerJsonValue as JsonValue,
  PowerReadView,
  PowerSnapshot,
  PowerView,
} from "@/power/index.js";
import type { PowerCallSite, PowerCallSiteOverride } from "./PowerCallSite.js";
import type { SessionInteractionPort } from "@downcity/type";

/** 当前 Agent/Workspace 可用的 Power 调用面。 */
export interface AgentPowerRuntime {
  /** 判断 power 是否已注册。 */
  has(power_name: string): boolean;
  /** 读取单个 power 定义。 */
  get(power_name: string): PowerDefinition | null;
  /** 读取单个 power 注册快照。 */
  status(power_name: string): PowerSnapshot | null;
  /** 列出全部已注册 power 快照。 */
  snapshots(): PowerSnapshot[];
  /** 列出全部已注册 power。 */
  list(): PowerView[];
  /** 读取 power / action metadata。 */
  read(params: {
    /** Power 名称。 */
    power?: string;
    /** Action 名称。 */
    action?: string;
  }): PowerReadView | { powers: PowerView[] };
  /** 检查指定 power 可用性。 */
  availability(power_name: string): Promise<PowerAvailability>;
  /** 运行指定 power action。 */
  run_action(params: {
    /** Power 名称。 */
    power: string;
    /** Action 名称。 */
    action: string;
    /** Action Payload（可选）。 */
    payload?: JsonValue;
    /**
     * 调用身份覆盖（可选）。
     *
     * 关键点（中文）：直连入口（`city.powers.scope`）没有 Session 环境，
     * 需要显式声明本次调用属于哪个 Session / Turn。
     */
    execution_context?: PowerCallSiteOverride;
  }): Promise<PowerActionResult<JsonValue>>;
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
  PowerEffectHook,
  PowerGuardHook,
  PowerSessionHooks,
  PowerPipelineHook,
  PowerResolveHook,
  PowerResolves,
} from "@/power/index.js";
