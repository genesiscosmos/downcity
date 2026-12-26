/**
 * city block `agent` 动作组。
 *
 * 关键点（中文）
 * - 返回当前 City 中全部 Agent，不做 Workspace 过滤：协作认知边界是 City，不是 Workspace。
 * - list 包含职责简介，协作对象选择不需要额外 get。
 * - create 由宿主持久化并注册，跨 Agent 协作由 Session Block 管理。
 */

import { result_schema, agent_summary_schema } from "@/city/types/CityBlockData.js";
import { create_action } from "@/block/index.js";
import { normalize_agent_role } from "@downcity/type";
import type { BlockContext, BlockAgentHandle } from "@/block/index.js";
import type { CityToolAgentSummary } from "@/city/types/CityBlockData.js";
import { action_result, CityActionError } from "../ActionResult.js";
import { z } from "zod";
import { model_reference_schema } from "../model-reference.js";
import type { CityCreateAgent } from "@/city/types/CityCreateAgent.js";

/** 成功回执中的 agent 字段及其摘要。 */
const agent_result = z.strictObject({ agent: agent_summary_schema });
/** 成功回执中的 agents 字段及其摘要。 */
const agents_result = z.strictObject({ agents: z.array(agent_summary_schema) });

/** 把 Agent 投影为模型可读摘要。 */
function describe_agent(
  context: BlockContext,
  agent: BlockAgentHandle,
): CityToolAgentSummary {
  return {
    agent_id: agent.id,
    name: String(agent.name || agent.id),
    ...(agent.role ? { role: [...agent.role] } : {}),
    description: agent.description,
    model: agent.model?.reference ?? null,
    is_current: agent.id === context.agent.id,
  };
}

/** 列出当前 City 可见的全部 Agent。 */
async function agent_list(context: BlockContext): Promise<z.infer<typeof agents_result>> {
  return { agents: context.city.agents.list().map((agent) => describe_agent(context, agent)) };
}

/** 持久 Agent 的创建参数；身份标识由宿主生成。 */
const create_agent_input = z.strictObject({
  name: z.string().trim().min(1).describe("Personal name for the new persistent agent."),
  role: z.array(z.string()).overwrite((role) => normalize_agent_role(role) ?? []).optional().describe("Optional string list of identities or roles, such as ['CTO', 'Software Engineer']. Entries are trimmed; blanks and duplicates are removed. Omit or pass [] for no roles."),
  description: z.string().trim().min(1).describe("Brief capabilities and responsibilities, separate from the personal name and role list; shown in agent.list."),
  instruction: z.string().trim().min(1).describe("Complete persistent instructions defining the agent's role and working principles."),
  model: model_reference_schema.describe("Structured model reference from the model catalog."),
});

/** 创建前请求用户审批；宿主拥有持久化、模型装配和注册生命周期。 */
async function agent_create(context: BlockContext, args: z.infer<typeof create_agent_input>, create_agent?: CityCreateAgent): Promise<z.infer<typeof agent_result>> {
  if (!create_agent) {
    throw new CityActionError({
      code: "unsupported_action",
      message: "This host has not configured persistent Agent creation (runtime.create_agent).",
    });
  }
  const agent = await create_agent(args);
  const agent_handle = context.city.agents.get(agent.id);
  if (!agent_handle) {
    throw new CityActionError({
      code: "internal",
      message: `Created Agent is not registered in this City: ${agent.id}.`,
    });
  }
  return { agent: describe_agent(context, agent_handle) };
}

/** 为当前 Block 实例声明 agent 动作，使用完整名称作为目录键。 */
export function agent_actions(create_agent?: CityCreateAgent) {
  return {
    "agent.list": create_action({
      description: "List every agent visible in this City with its personal name, optional role list, capabilities and responsibilities, and default model.",
      returns: "agents(agent_id, name, role?, description, model, is_current)",
      access: "read",
      input_schema: z.strictObject({}),
      output_schema: result_schema(agents_result),
      execute: ({ context, action_name }) => action_result(action_name, () => agent_list(context)),
    }),
    "agent.create": create_action({
      description: "Create and register a persistent agent with a personal name, optional role string list, brief capabilities and responsibilities, behavioral instructions, and default model. Requires user approval.",
      returns: "agent(agent_id, name, role?, description, model, is_current)",
      access: "write", approval: true,
      input_schema: create_agent_input,
      output_schema: result_schema(agent_result),
      execute: ({ context, input, action_name }) => action_result(action_name, () => agent_create(context, input, create_agent)),
    }),
  };
}
