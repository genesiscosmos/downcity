/**
 * Task 执行协调器。
 *
 * 一个 TaskBlock 实例只允许同一 task_id 同时存在一次执行。手动触发与 scheduler
 * 共享这一个运行中事实源；Block dispose 时会等待已经受理的后台执行收口。
 */

import type { TaskDefinitionV1 } from "../types/Task.js";
import { task_agent_ids } from "./TaskAgentReferences.js";
import type { TaskAgentResources } from "./TaskAgentResources.js";

/** TaskBlock 实例级执行协调器。 */
export class TaskExecutionCoordinator {
  /** 当前正在执行的 Task，值为不会向外抛出异常的收口 Promise。 */
  private readonly executions_by_task_id = new Map<string, Promise<void>>();

  constructor(
    /** 开始和收口后通知宿主刷新执行历史；回调由 Block 生命周期绑定。 */
    private readonly invalidate: () => void = () => {},
    /** 真实 Task owner；运行占用持续到产物、结算与交付全部收口。 */
    private readonly resources?: TaskAgentResources,
  ) {}

  /**
   * 尝试受理一次 Task 执行。
   *
   * 返回 false 表示同一 Task 已在执行；operation 的业务失败由调用方在闭包内记录。
   */
  start(task_id_input: string, operation: () => Promise<void>, task?: TaskDefinitionV1): boolean {
    const task_id = String(task_id_input || "").trim();
    if (!task_id) throw new Error("task_id is required");
    if (this.executions_by_task_id.has(task_id)) return false;
    if (this.resources && !task) throw new Error("Task execution admission requires a definition snapshot");
    const release = this.resources?.occupy({ state: "running", task_id, agent_ids: task_agent_ids(task!) });

    // 关键点（中文）：先登记 Promise，再在微任务中启动业务，消除同步重入窗口。
    const execution = Promise.resolve()
      .then(operation)
      .catch(() => undefined)
      .finally(() => {
        release?.();
        if (this.executions_by_task_id.get(task_id) === execution) {
          this.executions_by_task_id.delete(task_id);
          this.invalidate();
        }
      });
    this.executions_by_task_id.set(task_id, execution);
    this.invalidate();
    return true;
  }

  /** 判断指定 Task 当前是否正在执行。 */
  is_running(task_id_input: string): boolean {
    return this.executions_by_task_id.has(String(task_id_input || "").trim());
  }

  /** 等待当前已经受理的全部执行结束。 */
  async settle(): Promise<void> {
    await Promise.allSettled([...this.executions_by_task_id.values()]);
  }
}
