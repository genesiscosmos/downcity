/** Power 内单一资源的并发创建和关闭状态。只有所属集合能持有或撤销记录。 */
export interface PowerResourceEntry<T> {
  /** 所有使用者共享的初始化；工厂开始前就登记该 Promise。 */
  readonly ready: Promise<T>;
  /** 已开始的使用数，包含等待初始化的调用。 */
  users: number;
  /** 关闭后不再接受使用；清理失败也保持关闭，允许重试。 */
  closed: boolean;
  /** 最后一个使用者退出时通知等待释放的一方。 */
  idle?: () => void;
  /** 并发释放共享的尝试；失败后清空以便重试。 */
  closing?: Promise<void>;
}
