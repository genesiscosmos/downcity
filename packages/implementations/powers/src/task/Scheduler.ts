/**
 * TaskPower 实例级调度协调器。
 *
 * Scheduler 只持有 City 生命周期上下文、统一 Task Store 与 timer，不保存任何
 * Agent/Workspace PowerContext。真正触发时才按照 Task 定义中的 agent_id 和
 * workspace_id 请求 City 创建执行范围。
 */

import { task_agent_ids } from "./runtime/TaskAgentReferences.js";
import { task_agent_resources } from "./runtime/TaskAgentResources.js";
import type { TaskAgentOccupancy } from "./types/TaskAgentResources.js";
import { create_task_notification } from "./runtime/TaskNotificationDispatcher.js";
import type { TaskNotificationChannel } from "./types/TaskNotification.js";
import type { PowerLifecycleContext } from "@downcity/city/power";
import { resolve_runtime_timezone } from "@downcity/type";
import {
  isTaskWhenManual,
  resolveTaskWhenCronExpression,
  resolveTaskWhenOneShotMs,
} from "./runtime/Model.js";
import { TaskCronTriggerEngine } from "./runtime/CronTrigger.js";
import { inspect_task_definitions, readTask } from "./runtime/Store.js";
import { normalize_task_state, task_work_is_closed, task_occurrence_key } from "./runtime/TaskWorkflowModel.js";
import { register_task_occurrence, save_task_workflow } from "./runtime/TaskWorkflowState.js";
import type { TaskDefinitionRepository } from "./runtime/TaskDefinitionRepository.js";
import type { ShipTaskDefinitionV1, ShipTaskRunTriggerV1 } from "./types/Task.js";
import type {
  ScheduledTaskActionResult,
  TaskCronRegisterResult,
} from "./types/TaskPowerTypes.js";
import type { TaskCronEngine } from "./types/Cron.js";

const TASK_LOG_PREFIX = "[TASK]";

/** 统一管理一个 TaskPower 实例内全部 Task schedule。 */
export class TaskSchedulerCoordinator {
  /** 已经在 engine 中登记过 schedule 的 Task ID。 */
  private readonly scheduled_task_ids = new Set<string>();

  /** scheduler mutation 的串行提交链。 */
  private operation_chain: Promise<void> = Promise.resolve();

  /** 已进入 TaskPower 的定时触发回调，dispose 必须等待其收口。 */
  private readonly trigger_executions = new Set<Promise<void>>();

  /** scheduler 是否已经结束生命周期。 */
  private disposed = false;

  constructor(
    /** TaskPower 加入 City 后获得的稳定生命周期上下文。 */
    private readonly context: PowerLifecycleContext,
    /** cron 表达式使用的 IANA 时区。 */
    private readonly timezone: string,
    /** TaskPower 唯一的定义事务入口。 */
    private readonly definitions: TaskDefinitionRepository,
    /** 当前 Power 实例唯一的 timer engine；测试可以注入确定性实现。 */
    private readonly engine: TaskCronEngine = new TaskCronTriggerEngine(),
    /** 当前 TaskPower 的统一提交通知出口。 */
    private readonly notification_dispatcher?: TaskNotificationChannel,
  ) {}

  /**
   * 从统一 Task Store 恢复全部 schedule，再启动 timer。
   *
   * Agent 与 Workspace 可以晚于 Power 注册；这里只登记 timer，触发时再解析执行目标。
   */
  async initialize(): Promise<TaskCronRegisterResult> {
    const result = await this.reload();
    await this.engine.start();
    return result;
  }

  /** 从唯一事实源完整重建 schedule。 */
  async reload(): Promise<TaskCronRegisterResult> {
    let result: TaskCronRegisterResult = {
      tasks_found: 0,
      jobs_scheduled: 0,
      tasks_invalid: 0,
    };
    await this.enqueue(async () => {
      this.assert_active();
      for (const task_id of [...this.scheduled_task_ids]) this.unregister(task_id);
      const inspection = await inspect_task_definitions(this.definitions.storage);
      for (const issue of inspection.issues) {
        this.context.logger.error(`${TASK_LOG_PREFIX} Task definition is unavailable`, {
          task_id: issue.task_id,
          task_path: issue.task_path,
          error: issue.error,
        });
      }
      for (const item of inspection.tasks) {
        const task = await readTask({
          taskId: item.taskId,
          storage: this.definitions.storage,
        });
        if (await this.mark_missed_one_shot(task)) continue;
        result.jobs_scheduled += this.register(task);
      }
      result.tasks_found = inspection.tasks.length;
      result.tasks_invalid = inspection.issues.length;
    });
    return result;
  }

  /** 在一个 Task mutation 提交后只更新该 Task 的 schedule。 */
  async reconcile(task_id_input: string): Promise<TaskCronRegisterResult> {
    const task_id = String(task_id_input || "").trim();
    if (!task_id) throw new Error("task_id is required");
    let task_found = false;
    let jobs_scheduled = 0;
    await this.enqueue(async () => {
      this.assert_active();
      this.unregister(task_id);
      try {
        const task = await readTask({
          taskId: task_id,
          storage: this.definitions.storage,
        });
        task_found = true;
        if (!await this.mark_missed_one_shot(task)) jobs_scheduled = this.register(task);
      } catch (error) {
        if (!is_missing_task_error(error)) throw error;
      }
    });
    return {
      tasks_found: task_found ? 1 : 0,
      jobs_scheduled,
      tasks_invalid: 0,
    };
  }

  /** 停止全部 timer，并等待已经提交的 scheduler mutation 收口。 */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    const errors: unknown[] = [];
    collect_rejected_reasons(
      await Promise.allSettled([this.operation_chain]),
      errors,
    );
    collect_rejected_reasons(
      await Promise.allSettled([Promise.resolve().then(async () => await this.engine.stop())]),
      errors,
    );
    collect_rejected_reasons(
      await Promise.allSettled([...this.trigger_executions]),
      errors,
    );
    this.scheduled_task_ids.clear();
    if (errors.length > 0) {
      throw new AggregateError(errors, "Task scheduler disposal failed");
    }
  }

  /** 根据最新 Task 定义登记 cron 或 one-shot schedule。 */
  private register(task: ShipTaskDefinitionV1): number {
    if (task.schedule !== "enabled" || task_work_is_closed(task)) return 0;
    if (task.preparing && task.preparing.status !== "ready") return 0;
    const cron_expression = resolveTaskWhenCronExpression(task.when);
    if (cron_expression && !isTaskWhenManual(task.when)) {
      this.engine.register({
        id: cron_job_id(task.taskId),
        expression: cron_expression,
        timezone: task.workflow.timezone || this.timezone,
        execute: async () => await this.trigger(task.taskId, { type: "cron" }),
      });
      this.scheduled_task_ids.add(task.taskId);
      return 1;
    }

    const planned_time_ms = resolveTaskWhenOneShotMs(task.when);
    if (planned_time_ms === null) return 0;
    this.engine.register({
      id: time_job_id(task.taskId),
      expression: "* * * * *",
      timezone: this.timezone,
      execute: async () => {
        if (Date.now() < planned_time_ms) return;
        await this.trigger(task.taskId, { type: "time" });
      },
    });
    this.scheduled_task_ids.add(task.taskId);
    return 1;
  }

  /** 记录一次已进入 scheduler 的触发，并在关闭开始后忽略排队回调。 */
  private async trigger(task_id: string, trigger: ShipTaskRunTriggerV1): Promise<void> {
    if (this.disposed) return;
    const execution = this.execute(task_id, trigger).finally(() => {
      this.trigger_executions.delete(execution);
    });
    this.trigger_executions.add(execution);
    await execution;
  }

  /** 在触发瞬间复查定义，并进入其声明的 Agent/Workspace 执行范围。 */
  private async execute(task_id: string, trigger: ShipTaskRunTriggerV1): Promise<void> {
    const resources = task_agent_resources(this.definitions.storage);
    const occupancy: TaskAgentOccupancy = { state: "scheduling", task_id };
    let release: (() => void) | undefined;
    try {
      const task = await readTask({ taskId: task_id, storage: this.definitions.storage });
      occupancy.agent_ids = task_agent_ids(task);
      release = resources?.occupy(occupancy);
      await resources?.assert_present(occupancy.agent_ids);
      if (task.schedule !== "enabled" || task_work_is_closed(task)) return;
      if (task.preparing && task.preparing.status !== "ready") return;
      if (!trigger_matches(task, trigger)) return;
      if (await this.mark_missed_one_shot(task)) {
        if (!this.disposed) await this.reconcile(task_id);
        return;
      }
      if (task.kind === "user") {
        const notification = await this.definitions.mutate(async (storage) => {
          const latest = await readTask({ storage, taskId: task_id });
          if (latest.schedule !== "enabled" || task_work_is_closed(latest) || !trigger_matches(latest, trigger)) return;
          if (latest.preparing && latest.preparing.status !== "ready") return;
          const at = new Date();
          if (!register_task_occurrence(latest, at)) return;
          if (trigger.type === "time") latest.schedule = "paused";
          await save_task_workflow(this.definitions, latest);
          const occurrence_id = task_occurrence_key(latest, at);
          return create_task_notification(latest, "reminder", occurrence_id, { occurrence_id });
        });
        if (notification) await this.notification_dispatcher?.send(notification);
        if (trigger.type === "time" && !this.disposed) await this.reconcile(task_id);
        return;
      }

      const raw_result = await this.context.system.invoke_agent_power({
        agent_id: task.agent_id,
        workspace_id: task.workspace_id,
        power_id: "task",
        action_id: "run",
        input: {
          title: task.taskId,
          scheduler_trigger: trigger.type,
          expected_when: task.when,
        },
      }) as ScheduledTaskActionResult;
      if (!raw_result.success) {
        throw new Error(raw_result.error || `Task action failed: ${task.title}`);
      }
      if (!raw_result.data?.accepted) {
        this.context.logger.warn(`${TASK_LOG_PREFIX} Task trigger skipped because it is already running`, {
          task_id,
          trigger: trigger.type,
        });
        return;
      }

      // 一次性任务只在执行真正被受理后停用；目标资源缺失时保留 enabled 以便后续重试。
      if (trigger.type === "time") {
        const committed = await this.definitions.complete_one_shot({
          task_id: task.taskId,
          expected_when: task.when,
        });
        if (committed && !this.disposed) await this.reconcile(task.taskId);
      }
    } catch (error) {
      // 触发失败也必须进入待处理，不能只留日志；保存失败仍保持明确日志。
      const notification = await this.definitions.mutate(async (storage) => {
        const task = await readTask({ storage, taskId: task_id });
        if (task.schedule !== "enabled" || !trigger_matches(task, trigger) || task_work_is_closed(task)) return;
        if (task.preparing && task.preparing.status !== "ready") return;
        const state = normalize_task_state(task.workflow);
        const at = new Date();
        const occurrence_id = task_occurrence_key(task, at);
        const item_id = `trigger_failure:${occurrence_id}`;
        if (!state.occurrences.some((item) => item.occurrence_id === occurrence_id)) state.occurrences.push({ occurrence_id, planned_at: at.toISOString(), status: "pending" });
        const is_new = !state.inbox.some((item) => item.item_id === item_id);
        if (is_new) state.inbox.push({ item_id, kind: "failure", message: `计划执行无法启动：${String(error)}`, created_at: at.toISOString(), resolved: false, occurrence_id });
        task.workflow = state;
        if (trigger.type === "time") task.schedule = "paused";
        await save_task_workflow(this.definitions, task);
        return is_new ? create_task_notification(task, "trigger_failure", occurrence_id, { occurrence_id, body: String(error) }) : undefined;
      }).catch((state_error) => this.context.logger.warn("[TASK] Trigger failure state could not be saved", { task_id, error: String(state_error) }));
      if (notification) await this.notification_dispatcher?.send(notification);
      this.context.logger.error(`${TASK_LOG_PREFIX} Scheduled task trigger failed`, {
        task_id,
        trigger: trigger.type,
        error: String(error),
      });
    } finally { release?.(); }
  }

  /** 超过一分钟的单次触发不补跑，保留可处理的错过事项。 */
  private async mark_missed_one_shot(task: ShipTaskDefinitionV1): Promise<boolean> {
    const planned = resolveTaskWhenOneShotMs(task.when);
    if (task.schedule !== "enabled" || planned === null || Date.now() - planned < 60_000) return false;
    const notification = await this.definitions.mutate(async (storage) => {
      const latest = await readTask({ storage, taskId: task.taskId });
      if (latest.when !== task.when || latest.schedule !== "enabled") return;
      const state = normalize_task_state(latest.workflow);
      const item_id = `missed:${latest.when}`;
      const is_new = !state.inbox.some((item) => item.item_id === item_id);
      if (is_new) state.inbox.push({ item_id, kind: "missed", message: "计划时间已错过，请立即处理或重新安排", created_at: new Date().toISOString(), resolved: false });
      latest.workflow = state;
      latest.workflow = normalize_task_state(latest.workflow);
      latest.schedule = "paused";
      await save_task_workflow(this.definitions, latest);
      return is_new ? create_task_notification(latest, "missed", latest.when) : undefined;
    });
    if (notification) await this.notification_dispatcher?.send(notification);
    return true;
  }

  /** 从 engine 删除一个 Task 可能拥有的全部 job。 */
  private unregister(task_id: string): void {
    this.engine.unregister(cron_job_id(task_id));
    this.engine.unregister(time_job_id(task_id));
    this.scheduled_task_ids.delete(task_id);
  }

  /** 串行提交一次 scheduler 配置变更。 */
  private async enqueue(operation: () => Promise<void>): Promise<void> {
    const current = this.operation_chain.then(operation, operation);
    this.operation_chain = current.catch(() => undefined);
    await current;
  }

  /** scheduler dispose 后禁止新的配置变更。 */
  private assert_active(): void {
    if (this.disposed) throw new Error("Task scheduler is disposed");
  }
}

/** 把一个生命周期阶段的全部失败追加到统一错误集合。 */
function collect_rejected_reasons(
  results: PromiseSettledResult<unknown>[],
  errors: unknown[],
): void {
  for (const result of results) {
    if (result.status === "rejected") errors.push(result.reason);
  }
}

/** 解析 TaskPower 使用的最终 cron 时区。 */
export function resolve_task_timezone(timezone?: string): string {
  return String(timezone || "").trim() || resolve_runtime_timezone();
}

/** 判断触发类型仍与磁盘中的最新定义一致。 */
function trigger_matches(task: ShipTaskDefinitionV1, trigger: ShipTaskRunTriggerV1): boolean {
  if (trigger.type === "cron") return resolveTaskWhenCronExpression(task.when) !== null;
  if (trigger.type === "time") {
    const planned_time_ms = resolveTaskWhenOneShotMs(task.when);
    return planned_time_ms !== null && Date.now() >= planned_time_ms;
  }
  return false;
}

/** Task 不存在时 reconcile 只需要保持未注册状态。 */
function is_missing_task_error(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("ENOENT") || message.includes("Task not found");
}

/** 创建 cron job 稳定 ID。 */
function cron_job_id(task_id: string): string {
  return `task:${task_id}`;
}

/** 创建 one-shot job 稳定 ID。 */
function time_job_id(task_id: string): string {
  return `task-time:${task_id}`;
}
