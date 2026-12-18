/** City 的日历触发器。Task 与时钟 Watch 共用时间计算，业务发生项只交给各自所有者。 */
import cron, { type ScheduledTask } from "node-cron";
import type { CronEngine, CronTriggerDefinition } from "../types/clock/Cron.js";

/** 每个持有者管理自己的计时器；执行与持久化由回调所属的领域管理。 */
export class CronTriggerEngine implements CronEngine {
  private readonly definitions = new Map<string, CronTriggerDefinition>();
  private readonly jobs = new Map<string, ScheduledTask>();
  private started = false;

  register(definition: CronTriggerDefinition): void {
    const id = definition.id.trim();
    const expression = definition.expression.trim();
    if (!id || !cron.validate(expression)) throw new Error(`Invalid cron trigger: ${id}`);
    if (definition.timezone) new Intl.DateTimeFormat("en", { timeZone: definition.timezone });
    const next = { ...definition, id, expression };
    if (this.started) this.schedule(next);
    this.definitions.set(id, next);
  }

  unregister(id: string): void {
    const key = id.trim();
    this.definitions.delete(key);
    const previous = this.jobs.get(key);
    this.jobs.delete(key);
    void previous?.destroy();
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    try {
      for (const item of this.definitions.values()) this.schedule(item);
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  async stop(): Promise<void> {
    this.started = false;
    const jobs = [...this.jobs.values()];
    this.jobs.clear();
    await Promise.all(jobs.map(job => job.destroy()));
  }

  private schedule(item: CronTriggerDefinition): void {
    const previous = this.jobs.get(item.id);
    const job = cron.schedule(item.expression, async ({ date }) => {
      if (this.jobs.get(item.id) === job) await item.execute(date);
    }, item.timezone ? { timezone: item.timezone } : undefined);
    this.jobs.set(item.id, job);
    void previous?.destroy();
  }
}
