/**
 * TaskPower：City 级 Task 定义、执行与 schedule 的唯一所有者。
 *
 * 一个 City 中只有一个 TaskPower 实例、一份统一 Task Store 和一个 scheduler。
 * Agent 与 Workspace 只作为 Task 定义中的执行目标，在触发瞬间进入对应动态上下文。
 */
import { read_power_model_configuration } from "../shared/PowerModelSelection.js";
import { register_power_model_config_actions } from "../shared/host/PowerModelConfigActions.js";

import { task_execution_hooks, register_task_execution_profile } from "./runtime/TaskSessionAuthorization.js";
import { TaskNotificationDispatcher } from "./runtime/TaskNotificationDispatcher.js";
import { randomUUID } from "node:crypto";
import type { TaskGenerateInput, TaskGenerateResult } from "./types/TaskGenerate.js";
import type { TaskDeliverySession } from "./types/Task.js";
import { normalize_task_state } from "./runtime/TaskWorkflowModel.js";

const generate_schema = z.object({ text: z.string().trim().min(1).max(24000).optional(), task_id: z.string().min(1).optional(), submission_id: z.uuid().optional(), agent_id: z.string().min(1).optional(), timezone: z.string().optional(), planned_at: z.string().optional(), organized: z.boolean().optional() }).refine((value) => Boolean(value.task_id || value.text), "请提供任务描述或已有任务身份");
import { capture_task, revise_task } from "./application/TaskIntakeService.js";
import { recover_task_executions } from "./application/TaskExecutionRecovery.js";
import { TaskPreparationCoordinator } from "./application/TaskPreparationCoordinator.js";
import { Power, create_action } from "@downcity/city/power";
import { SESSION_KIND_TASK, type AgentTool } from "@downcity/type";
import { z } from "zod";
import type { PowerJsonValue } from "@downcity/city/power";
import type { TaskWorkspaceSnapshot } from "@/task/types/TaskWorkflow.js";
import { readTask, inspect_task_definitions } from "@/task/runtime/Store.js";
import { read_task_facts } from "./runtime/TaskFacts.js";
import type { TaskFact, TaskFactQuery } from "./types/TaskFact.js";
import type {
  PowerActions,
  PowerAvailability,
  PowerRuntimeHost,
  PowerContext,
  PowerLifecycleContext,
  PowerStorage,
} from "@downcity/city/power";
import type { TaskPowerOptions } from "@/task/types/TaskPowerOptions.js";
import type { TaskSchedulerReloadResult } from "@/task/types/TaskPowerTypes.js";
import { createTaskPowerActions } from "@/task/runtime/TaskPowerActions.js";
import { reloadTaskSchedulerAfterMutation } from "@/task/runtime/TaskActionExecution.js";
import { TASK_POWER_PROMPT } from "@/task/runtime/TaskPowerSystem.js";
import { TaskExecutionCoordinator } from "@/task/runtime/TaskExecutionCoordinator.js";
import { TaskDefinitionRepository } from "@/task/runtime/TaskDefinitionRepository.js";
import { TaskAgentResources } from "./runtime/TaskAgentResources.js";
import type { AgentResourceOwner } from "@downcity/city";
import {
  TaskSchedulerCoordinator,
  resolve_task_timezone,
} from "@/task/Scheduler.js";
import { register_task_power_host_actions } from "@/task/host/TaskPowerHostActions.js";
import { register_task_analysis_actions } from "./host/TaskAnalysisActions.js";
import { register_task_workspace_actions } from "@/task/host/TaskWorkspaceActions.js";

/** Task Session 只消费本次执行正文，不参与任务管理。 */
const task_session_blocked_reason = "Task Sessions execute the current run and cannot manage tasks or schedules.";

/** task power 类实现。 */
export class TaskPower extends Power {
  /** 当前 Power 稳定 ID。 */
  readonly name = "task";

  /** Power 用户可见标题。 */
  readonly title = "Task";
  /** 当前 Power 的中英文展示标题，宿主按界面语言选择。 */
  readonly title_locales = { zh: "任务", en: "Task" };

  /** Power 用户可见说明。 */
  readonly description = "Manages reusable tasks and their trigger runtime.";

  /** Task 运行时的授权限制，独立于任务管理工具是否可用。 */
  readonly hooks = task_execution_hooks(() => this.require_lifecycle_context());

  /** Task system 文本不承担 scheduler 启动副作用。 */
  readonly system = async (_context: PowerContext): Promise<string> =>
    TASK_POWER_PROMPT;

  /** Task 执行器与模拟评审器只完成本次执行，不获得任务管理能力。 */
  readonly availability = (context: PowerContext): PowerAvailability => ({
    enabled: true,
    available: context.snapshot.session_kind !== SESSION_KIND_TASK,
    reasons: context.snapshot.session_kind === SESSION_KIND_TASK
      ? [task_session_blocked_reason]
      : [],
  });

  /** 工具发现与直接工具调用使用相同边界，省略 action 的索引也不能绕过限制。 */
  override compile_tool(host: PowerRuntimeHost): AgentTool | null {
    const tool = super.compile_tool(host);
    if (!tool) return null;
    return {
      ...tool,
      is_available: (context) => context.session_kind !== SESSION_KIND_TASK,
      execute: async (input, context) => {
        if (context.session_kind === SESSION_KIND_TASK) {
          const message = task_session_blocked_reason;
          return { output: { success: false, power: this.name, error: message, message }, messages: [] };
        }
        return await tool.execute!(input, context);
      },
    };
  }

  /** Task Agent actions。 */
  readonly actions: PowerActions;

  /** 当前实例持有的显式配置。 */
  readonly options: TaskPowerOptions;

  /** 实例内部持有真实写入门禁与占用状态。 */
  private readonly agent_resource_owner = new TaskAgentResources();

  /** 宿主只获得生命周期窄端口，不操作 Task 内部占用。 */
  readonly agent_resources: AgentResourceOwner = this.agent_resource_owner;

  /** 手动触发与 scheduler 共享的实例级执行协调器。 */
  private readonly executions = new TaskExecutionCoordinator(() => this.notify_changed(), this.agent_resource_owner);

  /** initialize 后由 Agent action、宿主 action 与 Scheduler 共享的定义事务入口。 */
  private definitions?: TaskDefinitionRepository;

  /** Power initialize 后唯一的稳定生命周期上下文。 */
  private lifecycle_context?: PowerLifecycleContext;

  /** Power initialize 后唯一的 scheduler。 */
  private scheduler?: TaskSchedulerCoordinator;

  /** 全部 Task 入口共享的提交后通知出口。 */
  private readonly notification_dispatcher: TaskNotificationDispatcher;

  /** 生命周期级生成协调器，保存后同步调度并受理用户要求的立即执行。 */
  private preparation?: TaskPreparationCoordinator;

  /** 宿主和 Agent 共用的统一工作动作，不维护第二份工作状态。 */
  private workspace_actions?: ReadonlyMap<
    string,
    (input: PowerJsonValue | undefined) => Promise<PowerJsonValue>
  >;

  constructor(options?: TaskPowerOptions) {
    super();
    this.options = options || {};
    this.notification_dispatcher = new TaskNotificationDispatcher(() => this.require_lifecycle_context(), this.options.notification_channel);
    this.actions = {
      ...createTaskPowerActions({
        notification_dispatcher: this.notification_dispatcher,
        resolve_notifications: () =>
          this.require_lifecycle_context().notifications,
        resolve_storage: () => this.require_storage(),
        resolve_definitions: () => this.require_definitions(),
        executions: this.executions,
        resolve_delivery: () => ({
          deliver: async ({ delivery_session, text }) => {
            // 只在投递期间占用目标 Agent。会话失效由结果分发层隔离，不影响任务结算。
            const { system } = this.require_lifecycle_context();
            const release = this.agent_resource_owner.occupy({ state: "delivering", agent_ids: [delivery_session.agent_id] });
            try {
              const workspace = await system.get_agent_session_workspace(delivery_session);
              if ((workspace?.workspace_id ?? null) !== delivery_session.workspace_id) return;
              await system.append_agent_session_message({
                ...delivery_session, workspace_id: delivery_session.workspace_id ?? undefined, text,
              });
            } finally { release(); }
          },
        }),
        reloadSchedulerAfterMutation: async (params) =>
          await this.reload_scheduler_after_mutation(params),
      }),
      generate: create_action({
        description: "Generate or revise a task from natural language, validate and save it, and activate the requested schedule or immediate execution without another confirmation. Prefer create when structured fields are already known; generate calls an internal model.",
        returns: "task_id, saved task including generation errors, scheduler or start_error",
        access: "write",
        input_schema: {
          zod: generate_schema,
          json_schema: { type: "object", properties: {
            text: { type: "string", description: "Original user request or requested changes; omit only to retry an existing task." },
            task_id: { type: "string", description: "Existing task to revise or retry; preserve the same identity." },
            submission_id: { type: "string", description: "UUID to reuse when retrying a new submission." },
            agent_id: { type: "string", description: "Executor explicitly selected by the user, not the receiving agent." },
            timezone: { type: "string", description: "User IANA timezone." },
            planned_at: { type: "string", description: "Optional planned instant from user context." },
          } },
        },
        execute: async ({ context, input }) => {
          const value = generate_schema.parse(input);
          if (value.task_id) {
            const task = await readTask({ storage: this.require_storage(), taskId: value.task_id });
            if (task.kind !== "user" && task.agent_id !== context.agent.id && task.delivery_session?.agent_id !== context.agent.id) throw new Error("Task belongs to another Agent");
          }
          const delivery_session = context.session ? { agent_id: context.agent.id, workspace_id: context.workspace?.id ?? null, session_id: context.session.id, type: context.session.type } : undefined;
          const result = await this.generate_task(value, delivery_session);
          const error = result.task.definition.preparing?.error;
          return { success: !error, data: result as unknown as PowerJsonValue, ...(error ? { error } : {}) };
        },
      }),
      work: create_action({
        description:
          "Organize, start, complete, reopen, or handle an inbox item for a task. Use task_id from list; accepting a result requires the matching item_id.",
        returns: "task_id, scheduler",
        access: "write",
        input_schema: {
          zod: z.object({
            task_id: z.string(),
            command: z.enum([
              "organize",
              "start",
              "complete",
              "cancel",
              "reopen",
              "pause",
              "resume",
              "resolve",
              "accept",
              "revise",
              "skip",
            ]),
            item_id: z.string().optional(),
            occurrence_id: z.string().optional(),
          }),
          json_schema: {
            type: "object",
            required: ["task_id", "command"],
            properties: {
              task_id: {
                type: "string",
                description: "Stable task ID from list or inbox.",
              },
              command: {
                type: "string",
                enum: [
                  "organize",
                  "start",
                  "complete",
                  "cancel",
                  "reopen",
                  "pause",
                  "resume",
                  "resolve",
                  "accept",
                  "revise",
                  "skip",
                ],
              },
              item_id: {
                type: "string",
                description: "Matching inbox request ID.",
              },
              occurrence_id: {
                type: "string",
                description: "Specific recurring occurrence.",
              },
            },
          },
        },
        execute: async ({ context, input }) => {
          const task_id = String(
            (input as Record<string, PowerJsonValue>).task_id,
          );
          const task = await readTask({
            storage: this.require_storage(),
            taskId: task_id,
          });
          if (
            task.kind !== "user" &&
            task.agent_id !== context.agent.id
          )
            throw new Error("Task belongs to another Agent");
          return {
            success: true,
            data: await this.invoke_workspace_action(
              "workspace.command",
              input,
            ),
          };
        },
      }),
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
      reload: create_action({
        description: "Reload the task scheduler from persisted tasks.",
        returns: "reloaded, task_count",
        access: "write",
        execute: async ({ context }) => {
          const result = await this.require_scheduler().reload();
          context.logger.info("[TASK] Task scheduler reloaded", result);
          return {
            success: true,
            message: "task scheduler reloaded",
            data: result,
          };
        },
      }),
    };
    // 嵌套 Power 调用直接进入 Action，也必须校验来源，不能只隐藏模型工具。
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

  /** 注册宿主管理 actions，并从统一 Store 恢复 schedule。 */
  async initialize(context: PowerLifecycleContext): Promise<void> {
    register_power_model_config_actions(context);
    context.abort_signal.throwIfAborted();
    this.lifecycle_context = context;
    this.agent_resource_owner.initialize(context);
    register_task_execution_profile(context);
    const definitions = new TaskDefinitionRepository(
      context.storage,
      this.executions,
      () => this.notify_changed(),
      this.options.model_host,
      { create_agent_session: (input) => context.system.create_agent_session(input) },
      () => read_power_model_configuration(context.config.get()),
    );
    this.definitions = definitions;
    const scheduler = new TaskSchedulerCoordinator(
      context,
      resolve_task_timezone(this.options.timezone),
      definitions,
      undefined,
      this.notification_dispatcher,
    );
    this.scheduler = scheduler;
    register_task_analysis_actions(context, this.options.analyze_task, this.options.model_host);
    register_task_power_host_actions(context, {
      storage: context.storage,
      definitions,
      reconcile: async (task_id) => await this.reconcile(task_id),
    });
    const preparation = new TaskPreparationCoordinator(
      context, definitions, this.options.analyze_task,
      async (task_id) => await this.reconcile(task_id),
      async (task_id) => {
        const result = await this.invoke_workspace_action("workspace.run", { task_id }) as unknown as import("./types/TaskService.js").TaskServiceContract["run"]["output"];
        return result.success === false || result.data?.accepted === false
          ? result.error || "任务已保存，执行尚未受理，请从详情开始"
          : undefined;
      },
    );
    this.preparation = preparation;
    this.workspace_actions = register_task_workspace_actions(context, {
      storage: context.storage,
      definitions,
      reconcile: async (task_id) => await this.reconcile(task_id),
    }, async (input) => await this.generate_task(generate_schema.parse(input)));
    await recover_task_executions(definitions);
    context.abort_signal.throwIfAborted();
    await scheduler.initialize();
    context.abort_signal.throwIfAborted();
    await preparation.initialize();
    context.abort_signal.throwIfAborted();
  }

  /** 停止新增定时触发，并等待已经受理的 Task 执行收口。 */
  async dispose(): Promise<void> {
    const scheduler = this.scheduler;
    const preparation = this.preparation;
    const errors: unknown[] = [];
    try {
      await preparation?.dispose();
      if (this.preparation === preparation) this.preparation = undefined;
    } catch (error) { errors.push(error); }
    try {
      await scheduler?.dispose();
      if (this.scheduler === scheduler) this.scheduler = undefined;
    } catch (error) { errors.push(error); }
    try { await this.executions.settle(); } catch (error) { errors.push(error); }
    // 即使其他组件释放失败，owner 也必须拒绝旧 Store / repository 句柄的新写入。
    this.agent_resource_owner.dispose();
    if (errors.length) throw new AggregateError(errors, "TaskPower disposal failed");
    this.workspace_actions = undefined;
    this.definitions = undefined;
    this.lifecycle_context = undefined;
  }

  /** 在定义 mutation 后增量更新一个 Task 的 schedule。 */
  private async reconcile(task_id: string): Promise<TaskSchedulerReloadResult> {
    try {
      const result = await this.require_scheduler().reconcile(task_id);
      return {
        reloaded: true,
        tasks_found: result.tasks_found,
        jobs_scheduled: result.jobs_scheduled,
        tasks_invalid: result.tasks_invalid,
      };
    } catch (error) {
      const reason = String(error);
      this.lifecycle_context?.logger.warn(
        "[TASK] Task scheduler reconcile failed",
        {
          task_id,
          error: reason,
        },
      );
      return { reloaded: false, error: reason };
    }
  }

  /** 把 Agent action mutation 映射到实例级 scheduler。 */
  private async reload_scheduler_after_mutation(params: {
    /** 当前动态 Agent/Workspace 调用上下文。 */
    readonly context: PowerContext;
    /** 已提交的 mutation 类型。 */
    readonly action: "create" | "update" | "delete" | "status";
    /** 当前 Task 用户可见标题。 */
    readonly title: string;
    /** 当前 Task 稳定 ID。 */
    readonly task_id: string;
  }): Promise<TaskSchedulerReloadResult> {
    return await reloadTaskSchedulerAfterMutation({
      ...params,
      reloadScheduler: async (task_id) =>
        await this.require_scheduler().reconcile(task_id),
    });
  }

  /** Desktop 与 Agent 的唯一生成编排，使用同一准备服务并返回完整持久化方案。 */
  private async generate_task(input: TaskGenerateInput, delivery_session?: TaskDeliverySession): Promise<TaskGenerateResult> {
    const preparation = this.preparation;
    if (!preparation) throw new Error("Task generation is not initialized");
    let task_id = input.task_id;
    if (task_id) {
      const current = await readTask({ storage: this.require_storage(), taskId: task_id });
      if (input.text || input.agent_id || !current.preparing || current.preparing.status === "failed") {
        await revise_task(this.require_definitions(), task_id, input);
        await this.reconcile(task_id);
      }
    } else {
      const result = await capture_task(this.require_definitions(), {
        text: input.text!, submission_id: input.submission_id || randomUUID(), timezone: input.timezone || resolve_task_timezone(this.options.timezone),
        organized: input.organized ?? true, ...(input.agent_id ? { agent_id: input.agent_id } : {}), ...(input.planned_at ? { planned_at: input.planned_at } : {}),
      }, delivery_session);
      task_id = result.task_id;
    }
    await preparation.generate(task_id);
    const definition = await readTask({ storage: this.require_storage(), taskId: task_id });
    const workflow = normalize_task_state(definition.workflow);
    return { task_id, start_error: definition.preparing?.start_error, task: { definition: { ...definition, workflow }, running: this.executions.is_running(task_id) } };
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

  /** 返回 initialize 后可用的唯一 scheduler。 */
  private require_scheduler(): TaskSchedulerCoordinator {
    const scheduler = this.scheduler;
    if (!scheduler) throw new Error("TaskPower scheduler is not initialized");
    return scheduler;
  }
}
