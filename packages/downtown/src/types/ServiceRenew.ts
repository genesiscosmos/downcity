/** Service 运行配置更新类型；基础资源保持启动时所有权。 */
import type { AIModelDefinition, AIModelStreamPolicy } from "./AI.js";
import type { RelayCatalog } from "./Relay.js";

/** AI 下一代完整运行配置；目录与期望版本成对提供。 */
export type AIServiceRenew = {
  /** 下一代模型完整全集；函数只留在当前进程，不持久化。 */
  models: AIModelDefinition[];
  /** 下一代语言模型期限；省略恢复默认值。 */
  model_stream?: Partial<AIModelStreamPolicy>;
} & ({
  /** 与模型联合提交的完整 Relay 目录。 */
  catalog: RelayCatalog;
  /** 宿主读取目录得到的 CAS 版本。 */
  expected_revision: number;
} | {
  /** 省略时验证并保留现有持久化目录。 */
  catalog?: never;
  /** 未提供目录时不单独接受版本。 */
  expected_revision?: never;
});
