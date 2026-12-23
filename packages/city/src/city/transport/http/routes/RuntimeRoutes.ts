/**
 * RemoteAgent runtime HTTP 路由。
 *
 * 关键点（中文）
 * - 与 SessionRoutes 一起构成独立 AgentHTTP 的完整 RemoteAgent HTTP 调用面。
 * - 只暴露 Agent 级 block action；Shell approval 已归属具体 Session。
 * - CLI 可叠加自己的控制面路由，但不依赖这些路由承载平台语义。
 */

import type { Hono } from "hono";
import type { AgentBlockRuntime } from "@/block/types/BlockExecutionRuntime.js";
import type { JsonValue } from "@downcity/agent";

/**
 * 注册 RemoteAgent 顶层 runtime 路由。
 */
export function register_runtime_routes(app: Hono, blocks: AgentBlockRuntime): void {
  app.post("/api/blocks/action", async (c) => {
    try {
      const body = await c.req.json().catch(() => null) as {
        block_name?: unknown;
        action_name?: unknown;
        payload?: unknown;
      } | null;
      const block_name = String(body?.block_name || "").trim();
      const action_name = String(body?.action_name || "").trim();
      if (!block_name) {
        return c.json({ success: false, error: "block_name is required" }, 400);
      }
      if (!action_name) {
        return c.json({ success: false, error: "action_name is required" }, 400);
      }
      const result = await blocks.run_action({
        block: block_name,
        action: action_name,
        ...(body?.payload !== undefined
          ? { payload: body.payload as JsonValue }
          : {}),
      });
      return c.json(
        { ...result, block_name: block_name, action_name: action_name },
        result.success ? 200 : 400,
      );
    } catch (error) {
      return c.json(
        { success: false, error: error instanceof Error ? error.message : String(error) },
        500,
      );
    }
  });
}
