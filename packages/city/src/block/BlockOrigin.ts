/**
 * 运行身份跟随宿主实际注册的实例，不按名称或调用参数推断。
 * 同一实例切换版本时替换整份标记，已返回的目录快照保持不变。
 */
import type { BlockDefinition, BlockRuntimeOrigin } from "./types/BlockRuntime.js";

const origins = new WeakMap<BlockDefinition, BlockRuntimeOrigin>();

/** 只保留协议字段；缺失、非字符串和空白版本均不构成版本依据。 */
function snapshot({ source, execution, version }: BlockRuntimeOrigin): BlockRuntimeOrigin {
  const value = typeof version === "string" ? version.trim() : "";
  return Object.freeze({ source, execution, ...(value ? { version: value } : {}) });
}

/** 宿主内部装配入口；不导出到 Block 作者协议或调用上下文。 */
export function set_block_origin(block: BlockDefinition, origin: BlockRuntimeOrigin): void {
  origins.set(block, snapshot(origin));
}

/** 直接注册的 SDK 实例只能声明版本，不能自行指定来源或执行位置。 */
export function block_origin(block: BlockDefinition): BlockRuntimeOrigin {
  return origins.get(block) ?? snapshot({ source: "host", execution: "host", version: block.version });
}

/** 官方包在组合根用自身发布版本标记内置实例，保留原对象及其生命周期。 */
export function builtin_block<T extends BlockDefinition>(block: T, version: string): T {
  set_block_origin(block, { source: "builtin", execution: "host", version });
  return block;
}
