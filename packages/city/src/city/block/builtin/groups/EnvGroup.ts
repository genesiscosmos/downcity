/**
 * city block `env` 动作组。
 *
 * 关键点（中文）
 * - 只回答「我现在是谁、在哪、用什么模型、现在几点」这类自身环境问题。
 * - 身份读取统一上下文，时间在查询时生成，不读取文件系统、不访问网络。
 */

import { result_schema, env_schema } from "@/city/types/CityBlockData.js";
import { create_action } from "@/block/index.js";
import { action_result } from "../ActionResult.js";
import { z } from "zod";
import { format_date_in_timezone, resolve_runtime_timezone } from "@downcity/type";
import type { BlockContext } from "@/block/index.js";
import type { CityToolEnv } from "@/city/types/CityBlockData.js";

/** 读取当前 Agent 与执行环境的身份事实。 */
async function env_get(context: BlockContext): Promise<CityToolEnv> {
  const timezone = resolve_runtime_timezone();
  const now = new Date();
  return {
    agent_id: context.agent.id,
    agent_name: context.agent.name,
    session_id: context.session?.id ?? null,
    turn_id: context.turn?.id ?? null,
    workspace_id: context.workspace?.id ?? null,
    workspace_name: context.workspace?.name ?? null,
    workspace_path: context.workspace?.path ?? null,
    model_id: context.agent.model?.id ?? null,
    timezone,
    now: now.toISOString(),
    current_date: format_date_in_timezone(now, timezone),
  };
}

/** 为当前 Block 实例声明 env 动作，使用完整名称作为目录键。 */
export function env_actions() {
  return {
    "env.get": create_action({
      description: "Read the current agent, session, workspace, model and time.",
      returns: "agent_id, agent_name, session_id, turn_id, workspace_id, workspace_name, "
    + "workspace_path, model_id, timezone, now, current_date",
      access: "read",
      input_schema: z.strictObject({}),
      output_schema: result_schema(env_schema),
      execute: ({ context, action_name }) => action_result(action_name, () => env_get(context)),
    }),
  };
}
