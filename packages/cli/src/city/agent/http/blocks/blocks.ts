/**
 * Block 路由模块。
 *
 * 职责说明：
 * 1. 提供 block catalog / state / availability 接口。
 * 2. 提供 block 注册状态查询与卸载接口。
 * 3. 提供统一 Block Action 桥接接口。
 */

import { Hono } from "hono";
import type { CliAgentContext } from "@/city/agent/CliAgentContext.js";

/**
 * Block 路由参数。
 */
type BlocksRouterOptions = {
  /**
   * 读取当前 agent 执行上下文。
   */
  get_context: () => CliAgentContext;
};

/**
 * 创建 block 路由。
 */
export function createBlocksRouter(
  options: BlocksRouterOptions,
): Hono {
  const router = new Hono();

  router.get("/api/blocks/catalog", (c) => {
    return c.json({
      success: true,
      blocks: options.get_context().blocks.list(),
    });
  });

  router.get("/api/blocks/list", (c) => {
    return c.json({
      success: true,
      blocks: options.get_context().list_block_states(),
    });
  });

  router.post("/api/blocks/availability", async (c) => {
    const body = await c.req.json().catch(() => null);
    const block_name = String(body?.block_name || "").trim();

    if (!block_name) {
      return c.json({ success: false, error: "block_name is required" }, 400);
    }

    const availability =
      await options.get_context().blocks.availability(block_name);
    return c.json({
      success: true,
      block_name,
      availability,
    });
  });

  router.post("/api/blocks/action", async (c) => {
    const body = await c.req.json().catch(() => null);
    const block_name = String(body?.block_name || "").trim();
    const action_name = String(body?.action_name || "").trim();

    if (!block_name) {
      return c.json({ success: false, error: "block_name is required" }, 400);
    }
    if (!action_name) {
      return c.json({ success: false, error: "action_name is required" }, 400);
    }

    const result = await options.get_context().blocks.run_action({
      block: block_name,
      action: action_name,
      payload: body?.payload,
    });
    return c.json(
      {
        ...result,
        block_name,
        action_name,
      },
      result.success ? 200 : 400,
    );
  });

  return router;
}
