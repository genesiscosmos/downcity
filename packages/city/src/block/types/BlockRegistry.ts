/**
 * BlockRegistry 变化订阅协议。
 *
 * 关键点（中文）
 * - Agent 执行网关订阅 City 唯一 Registry 的变化后同步 Block Tools。
 * - BlockRegistry 不直接修改 Agent 持有的工具集合。
 */

/** BlockRegistry 的单次配置变化。 */
export interface BlockRegistryChange {
  /** 当前修改是注册还是卸载。 */
  readonly type: "register" | "unregister";

  /** 当前发生修改的 Block 稳定名称。 */
  readonly block_name: string;
}

/** BlockRegistry 变化监听器。 */
export type BlockRegistrySubscriber = (
  /** 当前 Block 配置变化。 */
  change: BlockRegistryChange,
) => void;

/** 取消 BlockRegistry 变化订阅的函数。 */
export type BlockRegistryUnsubscribe = () => void;
