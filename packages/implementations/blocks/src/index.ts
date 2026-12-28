/**
 * @downcity/blocks 公开入口。
 *
 * 关键点（中文）
 * - 这个包专门承载 Downcity 内建 block 的对外消费入口。
 * - 本包根入口汇总具体 block class；按需消费应优先使用对应子路径。
 * - 注册、目录、HTTP、CLI、action 执行都由 `@downcity/agent` 的通用能力处理。
 */

export { read_block_agent_references, create_builtin_agent_reference_owners, read_block_configuration_agent_ids } from "./builtin/ResourceReferences.js";
export * from "./messenger.js";
export type { NotificationItem } from "@downcity/city";
export * from "./memory.js";
export * from "./skills.js";
export * from "./mcp.js";
export * from "./task.js";
export * from "./github.js";
export * from "./web.js";
export * from "./ui.js";
export {
  create_builtin_block_registrations,
} from "./builtin/BuiltinBlockTypes.js";
export type {
  BuiltinBlockDefinition,
  BuiltinBlockRegistration,
} from "./builtin/BuiltinBlockTypes.js";
