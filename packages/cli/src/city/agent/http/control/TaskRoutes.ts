/**
 * Control 任务与日志路由。
 *
 * 关键点（中文）
 * - 聚合 tasks/runs/logs 相关接口。
 * - 任务动作统一复用 task block runtime command，不在 UI 层重复实现业务语义。
 */

import type { ControlRouteRegistrationParams } from "@/city/agent/http/control/types/ControlRoutes.js";
import {
  buildControlRouteAliases,
  decodeMaybe,
  toLimit,
  toOptionalString,
} from "@/city/agent/control/CommonHelpers.js";
import {
  TASK_RUN_DIR_REGEX,
  readRecentLogs,
} from "@/city/agent/control/TaskStore.js";

/**
 * 注册任务与日志路由。
 */
export function registerControlTaskRoutes(
  params: ControlRouteRegistrationParams,
): void {
  const { app } = params;

  for (const routePath of buildControlRouteAliases("/tasks")) {
    app.get(routePath, async (c) => {
      try {
        const runtime = params.get_context();
        const status = toOptionalString(c.req.query("status"));
        const result = await runtime.blocks.run_action({ block: "task", action: "list", payload: status ? { status } : {} });
        if (!result.success) throw new Error(result.error || "Task list unavailable");
        const data = result.data as { tasks?: unknown[] };
        return c.json({ success: true, tasks: data.tasks ?? [], scheduling_active: false });
      } catch (error) {
        return c.json({ success: false, error: String(error) }, 500);
      }
    });
  }

  // 旧调度、执行和删除接口均不再注册；只保留列表和历史读取。
  for (const routePath of buildControlRouteAliases("/tasks/:title/runs")) {
    app.get(routePath, async (c) => {
      try {
        const runtime = params.get_context();
        const title = decodeMaybe(String(c.req.param("title") || "").trim());
        if (!title) {
          return c.json({ success: false, error: "Invalid title" }, 400);
        }

        const limit = toLimit(c.req.query("limit"), 50);
        const result = await runtime.blocks.run_action({ block: "task", action: "history", payload: { title } });
        if (!result.success) return c.json({ success: false, error: result.error }, 404);
        const data = result.data as { runs?: unknown[] };
        return c.json({ success: true, title, runs: data.runs?.slice(0, limit) ?? [] });
      } catch (error) {
        return c.json({ success: false, error: String(error) }, 500);
      }
    });
  }

  for (const routePath of buildControlRouteAliases("/tasks/:title/runs/:timestamp")) {
    app.get(routePath, async (c) => {
      try {
        const runtime = params.get_context();
        const title = decodeMaybe(String(c.req.param("title") || "").trim());
        const timestamp = String(c.req.param("timestamp") || "").trim();
        if (!title) {
          return c.json({ success: false, error: "Invalid title" }, 400);
        }
        if (!TASK_RUN_DIR_REGEX.test(timestamp)) {
          return c.json({ success: false, error: "Invalid timestamp" }, 400);
        }

        const result = await runtime.blocks.run_action({ block: "task", action: "run_detail", payload: { title, timestamp } });
        if (!result.success) return c.json({ success: false, error: result.error }, 404);
        const data = result.data as { run: Record<string, unknown> };
        return c.json({ success: true, ...data.run });
      } catch (error) {
        return c.json({ success: false, error: String(error) }, 500);
      }
    });
  }

  for (const routePath of buildControlRouteAliases("/logs")) {
    app.get(routePath, async (c) => {
      try {
        const runtime = params.get_context();
        const limit = toLimit(c.req.query("limit"), 200);
        const logs = await readRecentLogs({
          data_path: runtime.data_path,
          limit,
        });
        return c.json({
          success: true,
          logs,
        });
      } catch (error) {
        return c.json({ success: false, error: String(error) }, 500);
      }
    });
  }
}
