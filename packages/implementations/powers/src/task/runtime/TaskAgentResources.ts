/**
 * Task 的 Agent 生命周期 owner。门禁和占用均在首个 await 前登记，删除期间不等待
 * 宿主 coordinator、配置队列或长模型调用；尚未收口的工作以 busy 证据阻止删除。
 * 定义提交通过生命周期宿主重新读取 Agent 目录，避免释放 guard 后提交旧 catalog。
 */
import type { AgentResourceFinding, AgentResourceOwner } from "@downcity/city";
import type { PowerLifecycleContext, PowerStorage } from "@downcity/city/power";
import type { TaskDefinitionV1 } from "../types/Task.js";
import type { TaskAgentOccupancy } from "../types/TaskAgentResources.js";
import { inspect_task_definitions } from "./Store.js";

/** Store 与 repository 使用同一个 owner，不依赖物理路径或存储实现。 */
const storage_owners = new WeakMap<PowerStorage, TaskAgentResources>();

/** 查询当前存储所属的 Task 生命周期门禁；独立离线 Store 不安装运行时门禁。 */
export function task_agent_resources(storage: PowerStorage): TaskAgentResources | undefined {
  return storage_owners.get(storage);
}

/** 投影正式定义中的三种强引用，不读取正文和运行产物。 */
export function task_agent_ids(task: Pick<TaskDefinitionV1, "agent_id" | "source_agent_id" | "delivery_session">): string[] {
  return [...new Set([task.agent_id, task.source_agent_id, task.delivery_session?.agent_id].filter((id): id is string => Boolean(id)))];
}

/** TaskPower 持有唯一 owner，公开面严格遵循现有 AgentResourceOwner。 */
export class TaskAgentResources implements AgentResourceOwner {
  readonly id = "task";
  private context?: PowerLifecycleContext;
  private readonly guards = new Map<string, number>();
  private readonly occupancies = new Set<TaskAgentOccupancy>();

  /** 在 Scheduler 和 preparation 启动前绑定当前真实宿主与存储。 */
  initialize(context: PowerLifecycleContext): void {
    this.context = context;
    storage_owners.set(context.storage, this);
  }

  /** 关闭存储上的旧句柄；旧 repository 不能在 Power 结束后继续写入。 */
  dispose(): void { this.context = undefined; }

  /** 同步关入口；不等待跨锁写者，已有占用由最终 inspect 明确报告。 */
  async guard(agent_id: string): Promise<() => void> {
    this.guards.set(agent_id, (this.guards.get(agent_id) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const count = this.guards.get(agent_id)! - 1;
      if (count) this.guards.set(agent_id, count);
      else this.guards.delete(agent_id);
    };
  }

  /** 先登记再跨 await；未知目标阶段保守占用任一 Agent。释放幂等。 */
  occupy(occupancy: TaskAgentOccupancy): () => void {
    // 定义回调目标尚未知，只登记忙碌证据；引用提交仍由 Store 按目标关门。
    // 不能因删除另一个 Agent 而拒绝无关 Task 的完成结算。
    this.assert_open(occupancy.state === "mutation" ? [] : occupancy.agent_ids);
    this.occupancies.add(occupancy);
    return () => { this.occupancies.delete(occupancy); };
  }

  /** preparation 重排队只在门禁打开时进行，避免关闭期间自旋。 */
  can_prepare(): boolean { return Boolean(this.context) && this.guards.size === 0; }

  /** 同步检查必须和受理连续执行；异步宿主读取由写入占用保护。 */
  assert_open(agent_ids?: readonly string[]): void {
    if (!this.context) throw new Error("Task Agent resource owner is not active");
    if (agent_ids ? agent_ids.some((id) => this.guards.has(id)) : this.guards.size > 0) {
      throw new Error("Task Agent resource is guarded for deletion");
    }
  }

  /** 定义提交或宿主运行受理均复核存活性，整个异步操作期间持续持有引用占用。 */
  async with_references<TResult>(task: TaskDefinitionV1, state: TaskAgentOccupancy["state"], operation: () => Promise<TResult>): Promise<TResult> {
    const agent_ids = task_agent_ids(task);
    // 已受理运行必须能够结算原任务，不能被一次必然返回 busy 的删除尝试打断。
    // 只允许同一 Task、既有运行所持引用的子集；新增引用和新运行仍走关闭门禁。
    const continuing_execution = state === "writing" && [...this.occupancies].some((occupancy) =>
      occupancy.state === "running" && occupancy.task_id === task.taskId
      && agent_ids.every((id) => occupancy.agent_ids?.includes(id)));
    const occupancy: TaskAgentOccupancy = { state, task_id: task.taskId, agent_ids };
    this.assert_open(continuing_execution ? [] : agent_ids);
    this.occupancies.add(occupancy);
    try {
      await this.validate_present(agent_ids, continuing_execution);
      return await operation();
    } finally { this.occupancies.delete(occupancy); }
  }

  /** 调用者持有占用时复核宿主目录；读取前后都检查门禁，跨 await 不释放占用。 */
  async assert_present(agent_ids: readonly string[]): Promise<void> {
    await this.validate_present(agent_ids, false);
  }

  /** 已受理运行的原引用结算仍核对 Agent 存活，并由独立 writing 占用覆盖提交窗口。 */
  private async validate_present(agent_ids: readonly string[], continuing_execution: boolean): Promise<void> {
    this.assert_open(continuing_execution ? [] : agent_ids);
    if (!agent_ids.length) return;
    const agents = await this.context!.system.list_agents();
    this.assert_open(continuing_execution ? [] : agent_ids);
    const missing = agent_ids.find((id) => !agents.some((agent) => agent.agent_id === id));
    if (missing) throw new Error(`Task references unavailable Agent: ${missing}`);
  }

  /** 只读取 Task 自己的定义事实及真实占用；解析失败留下可解释 unknown。 */
  async inspect(agent_id: string): Promise<AgentResourceFinding[]> {
    const context = this.context;
    if (!context) return [{ owner: this.id, status: "unknown", kind: "owner_unavailable", details: {} }];
    const findings: AgentResourceFinding[] = [];
    // 已受理写入可能在异步扫描期间完成；保留扫描起点的占用证据，防止漏报。
    const occupancies = new Set(this.occupancies);
    try {
      const inspection = await inspect_task_definitions(context.storage, false);
      for (const issue of inspection.issues) findings.push({ owner: this.id, status: "unknown", kind: "task_definition_unreadable", details: { task_id: issue.task_id } });
      for (const task of inspection.tasks) {
        const roles = [
          ...(task.agent_id === agent_id ? ["executor"] : []),
          ...(task.source_agent_id === agent_id ? ["source"] : []),
          ...(task.delivery_session?.agent_id === agent_id ? ["delivery"] : []),
        ];
        if (roles.length) findings.push({ owner: this.id, status: "blocked", kind: "task_reference", details: { task_id: task.taskId, roles } });
      }
    } catch {
      findings.push({ owner: this.id, status: "unknown", kind: "task_store_unreadable", details: {} });
    }
    for (const occupancy of this.occupancies) occupancies.add(occupancy);
    for (const occupancy of occupancies) {
      if (!occupancy.agent_ids || occupancy.agent_ids.includes(agent_id)) findings.push({ owner: this.id, status: "blocked", kind: "task_busy", details: { state: occupancy.state, ...(occupancy.task_id ? { task_id: occupancy.task_id } : {}) } });
    }
    return findings;
  }
}
