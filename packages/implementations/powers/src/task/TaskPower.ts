/** Task 过渡期只提供历史查询和人工处理。自动化唯一入口是 City Hook。 */
import { task_execution_hooks } from "./runtime/TaskSessionAuthorization.js";
import { create_task_archive_actions } from "./runtime/TaskPowerActionRegistry.js";
import { type PowerDefinition, create_action } from "@downcity/city/power";
import { SESSION_KIND_TASK } from "@downcity/type";
import type { PowerJsonValue } from "@downcity/city/power";
import type { TaskWorkspaceSnapshot } from "@/task/types/TaskWorkflow.js";
import { inspect_task_definitions } from "@/task/runtime/Store.js";
import { read_task_facts } from "./runtime/TaskFacts.js";
import type { TaskFact, TaskFactQuery } from "./types/TaskFact.js";
import type {
  PowerActions,
  PowerAvailability,
  PowerContext,
  PowerLifecycleContext,
  PowerStorage,
} from "@downcity/city/power";
import type { TaskPowerOptions } from "@/task/types/TaskPowerOptions.js";
import { TaskExecutionCoordinator } from "@/task/runtime/TaskExecutionCoordinator.js";
import { TaskDefinitionRepository } from "@/task/runtime/TaskDefinitionRepository.js";
import { TaskAgentResources } from "./runtime/TaskAgentResources.js";
import type { AgentResourceOwner } from "@downcity/city";
import { register_task_power_host_actions } from "@/task/host/TaskPowerHostActions.js";
import { register_task_workspace_actions } from "@/task/host/TaskWorkspaceActions.js";

/** Task Session 只消费本次执行正文，不参与任务管理。 */
const task_session_blocked_reason = "Task Sessions execute the current run and cannot manage tasks or schedules.";

/** task power 类实现。 */
export class TaskPower implements PowerDefinition {
  /** 当前 Power 稳定 ID。 */
  readonly name = "task";

  /** Power 用户可见标题。 */
  readonly title = "Task";
  /** 当前 Power 的中英文展示标题，宿主按界面语言选择。 */
  readonly title_locales = { zh: "任务", en: "Task" };

  readonly description = "Read legacy tasks and results. Stored schedules are inactive.";
  /** Task 运行时的授权限制，独立于任务管理工具是否可用。 */
  readonly session_hooks = task_execution_hooks(() => this.require_lifecycle_context());

  /** Task 执行器与模拟评审器只完成本次执行，不获得任务管理能力。 */
  readonly availability = (context: PowerContext): PowerAvailability => ({
    enabled: true,
    available: context.snapshot.session_kind !== SESSION_KIND_TASK,
    reasons: context.snapshot.session_kind === SESSION_KIND_TASK
      ? [task_session_blocked_reason]
      : [],
  });

  /** 执行专用会话的工具发现和调用均由 City 拒绝，授权检查点仍保持生效。 */
  readonly blocked_session_kinds = { [SESSION_KIND_TASK]: task_session_blocked_reason };

  /** Task Agent actions。 */
  readonly actions: PowerActions;

  /** 当前实例持有的显式配置。 */
  readonly options: TaskPowerOptions;

  /** 实例内部持有真实写入门禁与占用状态。 */
  private readonly agent_resource_owner = new TaskAgentResources();

  /** 宿主只获得生命周期窄端口，不操作 Task 内部占用。 */
  readonly agent_resources: AgentResourceOwner = this.agent_resource_owner;

  /** 仅保留定义事务所需的占用检查，不连接执行入口。 */
  private readonly executions = new TaskExecutionCoordinator(() => this.notify_changed(), this.agent_resource_owner);

  /** 人工处理和事实读取共享的定义事务入口。 */
  private definitions?: TaskDefinitionRepository;

  /** Power initialize 后唯一的稳定生命周期上下文。 */
  private lifecycle_context?: PowerLifecycleContext;

  /** 宿主和 Agent 共用的统一工作动作，不维护第二份工作状态。 */
  private workspace_actions?: ReadonlyMap<
    string,
    (input: PowerJsonValue | undefined) => Promise<PowerJsonValue>
  >;

  constructor(options?: TaskPowerOptions) {
    this.options = options || {};
    this.actions = {
      ...create_task_archive_actions({ resolve_storage: () => this.require_storage() }),
      inbox: create_action({
        description:
          "List unorganized tasks and unresolved task items. Reading does not complete or accept work.",
        returns:
          "tasks(task_id, title, organized, preparation(status, questions, error, schedule_error), items(item_id, kind, message, occurrence_id, run_timestamp))",
        access: "read",
        execute: async ({ context }) => {
          const snapshot = (await this.invoke_workspace_action(
            "workspace.snapshot",
          )) as unknown as TaskWorkspaceSnapshot;
          const tasks = snapshot.tasks
            .filter(
              (task) =>
                task.definition.kind === "user" ||
                task.definition.agent_id === context.agent.id,
            )
            .map((task) => ({
              task_id: task.definition.taskId,
              title: task.definition.title,
              organized: task.definition.workflow.organized,
              ...(task.definition.preparing ? { preparation: task.definition.preparing } : {}),
              items: task.definition.workflow.inbox.filter((item) => !item.resolved),
            }))
            .filter((task) => !task.organized || task.items.length || task.preparation?.status === "needs_input" || task.preparation?.status === "failed" || task.preparation?.schedule_error || task.preparation?.start_error);
          return {
            success: true,
            data: { tasks } as unknown as PowerJsonValue,
          };
        },
      }),
    };
    this.actions = Object.fromEntries(Object.entries(this.actions).map(([name, action]) => [name, {
      ...action,
      execute: async (params) => {
        const availability = this.availability(params.context);
        if (!availability.available) {
          const message = availability.reasons.join(" ");
          return { success: false, error: message, message };
        }
        return await action.execute(params);
      },
    }]));
  }

  /** 可信组合根的可靠事实读取端口；不向模型注册，停止后拒绝读取。 */
  async read_facts(query?: TaskFactQuery): Promise<TaskFact[]> {
    const storage = this.require_definitions().storage;
    // 只读已发布的命令事实；并发删除先归档，读取中断后下次可重放，不触发变更通知。
    const inspection = await inspect_task_definitions(storage, false);
    if (inspection.issues.length) throw new Error(inspection.issues.map((issue) => issue.error).join("\n"));
    return await read_task_facts(storage, inspection.tasks, query);
  }

  /** 应用回调与任务事务隔离，异步失败不影响执行与调度。 */
  private notify_changed(): void {
    const report = () => this.lifecycle_context?.logger.error("Task change callback failed");
    try {
      void Promise.resolve(this.options.on_changed?.()).catch(report);
    } catch {
      report();
    }
  }

  /** 禁止启动恢复、准备队列与旧调度器。读取失败必须可见，不推断迁移状态。 */
  async initialize(context: PowerLifecycleContext): Promise<void> {
    context.abort_signal.throwIfAborted();
    this.lifecycle_context = context;
    this.agent_resource_owner.initialize(context);
    const definitions = new TaskDefinitionRepository(context.storage, this.executions, () => this.notify_changed());
    this.definitions = definitions;
    const inspection = await inspect_task_definitions(context.storage, false);
    const schedules = inspection.tasks.filter(task => task.when !== "@manual");
    if (schedules.length || inspection.issues.length) {
      context.logger.warn("[Task] Legacy schedules inactive. Review in Tasks before creating approved Hooks; no automatic replay.", {
        task_ids: schedules.map(task => task.taskId), invalid: inspection.issues.length,
      });
    }
    context.abort_signal.throwIfAborted();
    const runtime = { storage: context.storage, definitions };
    register_task_power_host_actions(context, runtime);
    this.workspace_actions = register_task_workspace_actions(context, runtime);
  }

  /** 释放历史数据访问句柄，不取消或改写任何旧运行。 */
  async dispose(): Promise<void> {
    this.agent_resource_owner.dispose();
    this.workspace_actions = undefined;
    this.definitions = undefined;
    this.lifecycle_context = undefined;
  }

  /** 调用与宿主共用的工作动作，生命周期结束后不可继续使用。 */
  private async invoke_workspace_action(
    id: string,
    input?: PowerJsonValue,
  ): Promise<PowerJsonValue> {
    const action = this.workspace_actions?.get(id);
    if (!action) throw new Error("Task workspace is not initialized");
    return await action(input);
  }

  /** 返回 initialize 后可用的 TaskPower 生命周期存储。 */
  private require_storage(): PowerStorage {
    return this.require_lifecycle_context().storage;
  }

  /** 返回 initialize 后可用的唯一 Task 定义事务入口。 */
  private require_definitions(): TaskDefinitionRepository {
    const definitions = this.definitions;
    if (!definitions)
      throw new Error("TaskPower definitions are not initialized");
    return definitions;
  }

  /** 返回 initialize 后可用的稳定生命周期上下文。 */
  private require_lifecycle_context(): PowerLifecycleContext {
    const context = this.lifecycle_context;
    if (!context) throw new Error("TaskPower is not initialized");
    return context;
  }

}
