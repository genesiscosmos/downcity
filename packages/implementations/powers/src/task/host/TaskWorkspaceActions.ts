/**
 * 统一任务工作区的宿主 API。
 *
 * 收件箱、待办和日历只操作 TaskPower 持有的聚合。所有 mutation 通过已有定义事务
 * 串行提交；不再委托执行或触发旧调度器。
 */
import { capture_task_fact } from "../runtime/TaskFacts.js";
import { z } from "zod";
import type {
  PowerLifecycleContext,
  PowerJsonValue,
} from "@downcity/city/power";
import type { TaskPowerHostRuntime } from "../types/TaskPowerTypes.js";
import type { TaskWorkspaceSnapshot } from "../types/TaskWorkflow.js";
import {
  inspect_task_definitions,
  readTask,
} from "../runtime/Store.js";
import {
  normalize_task_instant,
  normalize_task_state,
  task_is_recurring,
  task_occurrence_key,
} from "../runtime/TaskWorkflowModel.js";
import { save_task_workflow } from "../runtime/TaskWorkflowState.js";
import {
  list_task_runs_page,
  read_task_run_detail,
} from "../runtime/TaskRunStore.js";

const identity_schema = z.object({ task_id: z.string().min(1) });
const command_schema = identity_schema.extend({
  command: z.enum([
    "complete",
    "cancel",
    "reopen",
    "resolve",
    "accept",
    "revise",
    "skip",
  ]),
  item_id: z.string().optional(),
  occurrence_id: z.string().optional(),
  planned_at: z.string().optional(),
  feedback: z.string().trim().min(1).max(24000).optional(),
});

/** 注册统一工作区 actions，保持 Power 的单一存储所有权。 */
export function register_task_workspace_actions(
  context: PowerLifecycleContext,
  runtime: TaskPowerHostRuntime,
): ReadonlyMap<
  string,
  (input: PowerJsonValue | undefined) => Promise<PowerJsonValue>
> {
  const actions = new Map<
    string,
    (input: PowerJsonValue | undefined) => Promise<PowerJsonValue>
  >();
  const action = (
    id: string,
    run: (input: PowerJsonValue | undefined) => Promise<unknown>,
  ) => {
    const handler = async (input: PowerJsonValue | undefined) =>
      (await run(input)) as PowerJsonValue;
    actions.set(id, handler);
    context.power.action({ id, run: handler });
  };
  action(
    "workspace.snapshot",
    async () => await workspace_snapshot(context, runtime),
  );
  action("workspace.command", async (input) => {
    const value = command_schema.parse(input);
    await runtime.definitions.mutate(async (storage) => {
      const task = await readTask({ storage, taskId: value.task_id });
      const state = normalize_task_state(task.workflow);
      const running = runtime.definitions.is_running(value.task_id);
      if (
        running &&
        !["organize", "pause", "resolve", "accept", "revise", "skip"].includes(
          value.command,
        )
      )
        throw new Error("任务仍在执行，请等待执行结束后处理");
      const item = value.item_id
        ? state.inbox.find((entry) => entry.item_id === value.item_id)
        : undefined;
      const occurrence = state.occurrences.find(
        (entry) =>
          entry.occurrence_id === (value.occurrence_id || item?.occurrence_id),
      );
      if (value.item_id && (!item || item.resolved))
        throw new Error("事项不存在或已处理，请刷新");
      if (
        occurrence?.execution_id &&
        occurrence.execution_id === state.active_execution_id &&
        running
      )
        throw new Error("本次事项正在执行，请等待结束");
      switch (value.command) {
        case "complete":
        case "accept": {
          if (task_is_recurring(task) && !item) throw new Error("请处理具体结果");
          if (value.command === "accept" && item?.kind !== "review")
            throw new Error("请选择待验收结果");
          if (
            task.kind !== "user" &&
            value.command === "complete" &&
            !task_is_recurring(task)
          )
            throw new Error("Agent 工作请通过结果验收完成");
          const now = new Date().toISOString();
          if (occurrence) {
            occurrence.status = "completed";
            occurrence.completed_at = now;
          }
          if (!task_is_recurring(task)) {
            state.progress = "completed";
            state.completed_at = now;
            task.schedule = "paused";
          } else if (!occurrence) {
            state.progress = "completed";
            state.completed_at = now;
            task.schedule = "paused";
          }
          if (item) item.resolved = true;
          if (!task_is_recurring(task) || !occurrence) {
            state.inbox.forEach((entry) => {
              entry.resolved = true;
            });
            state.occurrences
              .filter(
                (entry) =>
                  !["completed", "skipped", "cancelled"].includes(entry.status),
              )
              .forEach((entry) => {
                entry.status = "cancelled";
              });
          }
          break;
        }
        case "revise":
          if (running) throw new Error("任务仍在执行，请等待执行结束后修改结果");
          if (item?.kind !== "review") throw new Error("请选择待验收结果");
          if (value.feedback) item.feedback = value.feedback;
          item.resolved = true;
          if (occurrence) occurrence.status = "pending";
          if (!task_is_recurring(task)) state.progress = "in_progress";
          break;
        case "cancel":
          state.progress = "cancelled";
          task.schedule = "paused";
          state.inbox.forEach((entry) => {
            entry.resolved = true;
          });
          state.occurrences
            .filter(
              (entry) =>
                !["completed", "skipped", "cancelled"].includes(entry.status),
            )
            .forEach((entry) => {
              entry.status = "cancelled";
            });
          break;
        case "reopen":
          state.progress = task_is_recurring(task)
            ? "in_progress"
            : "pending";
          delete state.completed_at;
          break;
        case "resolve":
          if (!item || !["failure", "missed"].includes(item.kind))
            throw new Error("此事项需要完成或验收，不能仅标记处理");
          item.resolved = true;
          break;
        case "skip": {
          if (!task_is_recurring(task))
            throw new Error("仅周期任务支持跳过本次");
          if (occurrence) {
            occurrence.status = "skipped";
            state.inbox
              .filter(
                (entry) => entry.occurrence_id === occurrence.occurrence_id,
              )
              .forEach((entry) => {
                entry.resolved = true;
              });
          } else {
            const planned_at = normalize_task_instant(value.planned_at);
            if (!planned_at || Date.parse(planned_at) <= Date.now())
              throw new Error("请选择未来的周期安排");
            const occurrence_id = task_occurrence_key(
              task,
              new Date(planned_at),
            );
            if (
              state.occurrences.some(
                (entry) => entry.occurrence_id === occurrence_id,
              )
            )
              throw new Error("本次安排已经登记，请刷新");
            state.occurrences.push({
              occurrence_id,
              planned_at,
              status: "skipped",
            });
          }
          break;
        }
      }
      // 只有明确验收或填写反馈的修订才发布事实，执行成功与 complete 均不产生验收事实。
      if (item && (value.command === "accept" || (value.command === "revise" && value.feedback))) {
        const fact = await capture_task_fact(storage, task, item,
          value.command === "accept" ? "task_accepted" : "user_correction", value.feedback);
        if (fact && !(state.facts ?? []).some((entry) => entry.event_id === fact.event_id)) {
          state.facts = [...(state.facts ?? []), fact];
        }
      }
      task.workflow = state;
      await save_task_workflow(runtime.definitions, task);
    });
    return {
      task_id: value.task_id,
    };
  });
  action("workspace.history", async (input) => {
    const request = identity_schema.extend({
      cursor: z.string().regex(/^\d{8}-\d{6}-\d{3}$/u).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }).parse(input);
    await readTask({ storage: runtime.storage, taskId: request.task_id });
    return list_task_runs_page({ storage: runtime.storage, ...request });
  });
  action("workspace.run_detail", async (input) => {
    const { task_id, timestamp } = identity_schema
      .extend({ timestamp: z.string().min(1) })
      .parse(input);
    return {
      run: await read_task_run_detail({
        storage: runtime.storage,
        task_id,
        timestamp,
      }),
    };
  });
  return actions;
}

/** 从统一存储生成三个入口的快照，单项状态损坏保持可观察。 */
async function workspace_snapshot(
  context: PowerLifecycleContext,
  runtime: TaskPowerHostRuntime,
): Promise<TaskWorkspaceSnapshot> {
  const [inspection, agents, workspaces] = await Promise.all([
    inspect_task_definitions(runtime.storage),
    context.system.list_agents(),
    context.system.list_workspaces(),
  ]);
  const tasks: TaskWorkspaceSnapshot["tasks"] = [];
  for (const entry of inspection.tasks) {
    // 扫描结果已包含完整定义；仅剥离列表附加字段，保持快照定义的原有结构，避免再次读盘解析。
    const { last_run_at: _last_run_at, ...definition } = entry;
    tasks.push({
      definition,
      running: runtime.definitions.is_running(entry.taskId),
    });
  }
  return {
    tasks: tasks.sort((left, right) => left.definition.workflow.created_at.localeCompare(right.definition.workflow.created_at)),
    agents: agents.map(({ agent_id, name }) => ({ agent_id, name })),
    workspaces: workspaces.map(({ workspace_id, name }) => ({
      workspace_id,
      name,
    })),
    issues: inspection.issues,
  };
}
