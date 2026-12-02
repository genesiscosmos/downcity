/** Memory 内部持久化生命期与单次异步受理状态，不构成全局租约协议。 */
export interface MemoryAgentSnapshot {
  /** 各 Agent 根目录的物理身份；同名重建后拒绝旧 Job、订阅和后台账本。 */
  agent_generations?: Record<string, string>;
}

/** 已运行 Job 的状态提交可跨 Session 工具队列继续原受理，执行结束后自动失效。 */
export type MemoryJobContinuation = <T>(operation: () => Promise<T>) => Promise<T>;

/** AsyncLocalStorage 中的受理状态；结束后即使子微任务继承上下文，也不能继续借用准入。 */
export interface MemoryAgentAdmission {
  /** 此次占用保护的 Agent。 */
  agent_id: string;
  /** 占用尚未释放，嵌套写才能继续使用。 */
  active: boolean;
  /** 首次异步目录检查取得的物理身份。 */
  generation?: string;
}
