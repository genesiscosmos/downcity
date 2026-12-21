/**
 * 固定版本的 Action 绑定。身份、可用性与审批由 Work Session 和 Registry 执行。
 * 仅宿主在注册时提供的适配器可以构造模型交接，普通 Action 返回值一律是数据。
 */
import type { SessionProgramResult } from "@downcity/type";
import type { CityProgramContext } from "../city/types/City.js";
import type { CityPowers } from "../city/types/CityPower.js";
import type { PowerActionRef } from "@downcity/agent";
import type { PowerActionResult, PowerDefinition, PowerJsonValue } from "./index.js";
import { session_denial } from "./core/PowerCompiler.js";
import { power_origin } from "./PowerOrigin.js";

/** 由宿主执行环境提供，不接受规则或业务返回值指定适配器。 */
interface SessionAdapter {
  /** 检查激活版本与执行依赖。 */
  available(version: string): boolean;
  /** 将业务输入封装为执行环境接受的参数。 */
  payload?(version: string, data: PowerJsonValue): PowerJsonValue;
  /** 将宿主已校验的结果交给 Session。 */
  result(action: string, output: PowerActionResult): SessionProgramResult;
}

const adapters = new WeakMap<PowerDefinition, SessionAdapter>();

/** 适配器随实例释放，同名重装不继承。 */
export function bind_session_adapter(power: PowerDefinition, adapter: SessionAdapter): void {
  adapters.set(power, adapter);
}

/** 保存、查看和投递使用同一解析路径。 */
export function resolve_target(powers: CityPowers, target: PowerActionRef): PowerDefinition | null {
  const power = powers.get(target.power);
  if (!power?.actions || power.name !== target.power || !Object.hasOwn(power.actions, target.action)
    || power_origin(power).version !== target.version) return null;
  // 后台投递没有逐次审批端口，保存时就应拒绝无法无人值守执行的目标。
  if (power.actions[target.action]?.approval || session_denial(power, "work")) return null;
  const adapter = adapters.get(power);
  return !adapter || adapter.available(target.version) ? power : null;
}

/** 调用前后都核对实例与版本；不向业务 Action 暴露可变的规则记录。 */
export async function execute_target(powers: CityPowers, target: PowerActionRef, event: PowerJsonValue,
  context: CityProgramContext): Promise<SessionProgramResult> {
  const power = resolve_target(powers, target);
  if (!power) throw new Error("hook_executor_unavailable");
  const adapter = adapters.get(power);
  const data = target.input === undefined ? event : structuredClone(target.input);
  const payload = adapter?.payload ? adapter.payload(target.version, data) : data;
  const result = await context.run_action(target.power, target.action, payload);
  context.abort_signal.throwIfAborted();
  if (resolve_target(powers, target) !== power) throw new Error("hook_executor_unavailable");
  if (!result.success) throw new Error(result.error ?? "power_action_failed");
  const value = result.data ?? null;
  return adapter ? adapter.result(target.action, result) : { kind: "done", value };
}
