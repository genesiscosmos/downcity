/**
 * cron 触发定义。
 */
export type CronTriggerDefinition = {
  /** 当前时钟实例 内唯一的 job ID。 */
  id: string;
  /** node-cron 接受的 cron 表达式。 */
  expression: string;
  /** cron 表达式使用的可选 IANA 时区。 */
  timezone?: string;
  /** timer 到点后执行的 所有者回调。 */
  execute: (scheduled_at: Date) => Promise<void> | void;
};

/**
 * cron 引擎端口。
 */
export type CronEngine = {
  /** 登记或替换一个定时触发定义。 */
  register(definition: CronTriggerDefinition): void;
  /** 删除一个已登记的定时触发定义。 */
  unregister(id: string): void;
  /** 启动当前已登记定义对应的 timer。 */
  start(): Promise<void>;
  /** 停止全部 timer。 */
  stop(): Promise<void>;
};
