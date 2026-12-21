/**
 * 运行身份跟随宿主实际注册的实例，不按名称或调用参数推断。
 * 同一实例切换版本时替换整份标记，已返回的目录快照保持不变。
 */
import type { PowerDefinition, PowerRuntimeOrigin } from "./types/PowerRuntime.js";

const origins = new WeakMap<PowerDefinition, PowerRuntimeOrigin>();

/** 只保留协议字段；缺失、非字符串和空白版本均不构成版本依据。 */
function snapshot({ source, execution, version }: PowerRuntimeOrigin): PowerRuntimeOrigin {
  const value = typeof version === "string" ? version.trim() : "";
  return Object.freeze({ source, execution, ...(value ? { version: value } : {}) });
}

/** 宿主内部装配入口；不导出到 Power 作者协议或调用上下文。 */
export function set_power_origin(power: PowerDefinition, origin: PowerRuntimeOrigin): void {
  origins.set(power, snapshot(origin));
}

/** 直接注册的 SDK 实例只能声明版本，不能自行指定来源或执行位置。 */
export function power_origin(power: PowerDefinition): PowerRuntimeOrigin {
  return origins.get(power) ?? snapshot({ source: "host", execution: "host", version: power.version });
}

/** 官方包在组合根用自身发布版本标记内置实例，保留原对象及其生命周期。 */
export function builtin_power<T extends PowerDefinition>(power: T, version: string): T {
  set_power_origin(power, { source: "builtin", execution: "host", version });
  return power;
}
