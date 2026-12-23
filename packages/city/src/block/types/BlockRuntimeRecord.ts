/**
 * City Block Registry 内部执行记录。
 *
 * 该类型只描述 City 拥有的可变运行状态，不进入 Agent 的公开领域模型。
 */

import type { BlockDefinition } from "@/block/index.js";

/** Block Registry 持有的可变执行记录。 */
export interface BlockRuntimeRecord {
  /** 当前 Block 执行模块。 */
  block: BlockDefinition;
  /** Block 注册时间。 */
  registered_at: number;
  /** 当前记录是否已经从可见集合移除。 */
  readonly retired: boolean;
  /** 只在模块仍可调用时进入，真实异步操作退出时结束占用。 */
  use<T>(operation: () => T | Promise<T>): Promise<T>;
  /** 同步关闭当前代次的全部编译入口，等最后一个已开始操作退出。 */
  retire(): Promise<void>;
}
