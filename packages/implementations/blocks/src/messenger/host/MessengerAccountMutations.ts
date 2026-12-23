/** 账号配置是一个整体 JSON，所有宿主建号、编辑、删除和扫码提交共用串行写入边界。 */

/** 一个账号配置写入队列，失败不阻塞后续用户操作。 */
export class MessengerAccountMutations {
  /** 已观察失败的队尾，只用于顺序，不存储账号或凭据。 */
  private tail: Promise<void> = Promise.resolve();

  /** 在前次配置写入及对应生命周期操作结束后执行最新配置的读改写。 */
  run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(operation);
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }
}
