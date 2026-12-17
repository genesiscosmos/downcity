/**
 * `city agent` 交互式管理器辅助函数。
 *
 * 关键点（中文）
 * - 负责 Agent 列表、Workspace 映射与配置摘要。
 * - City 生命周期属于根命令，不在 Agent 管理面板中重复表达。
 */

import type { AgentListData } from "../resources/ResourceResults.js";
import { ResourceClient } from "../resources/ResourceClient.js";
import { t } from "@/shared/CliLocale.js";
import type { AgentManagerAgentSummary } from "@/city/agent/AgentManagerTypes.js";

export function isInteractiveTerminal(): boolean {
  return process.stdin.isTTY === true && process.stdout.isTTY === true;
}

export async function loadAgentSummaries(root?: string): Promise<AgentManagerAgentSummary[]> {
  const result = await new ResourceClient({ root }).call("agent.list");
  return (result.data as AgentListData).items.map((config) => {
    return {
      id: config.agent_id,
      name: config.name,
      execution_binding: config.model?.id ?? "",
      needs_model: !config.model && !config.definition_id && !config.data_missing,
    };
  });
}

/** 首页只展示当前 Agent 的默认模型，操作说明由统一的页脚承担。 */
export function formatAgentDetail(agent: AgentManagerAgentSummary): string {
  return agent.execution_binding
    ? t({ zh: `默认模型：${agent.execution_binding}`, en: `Default model: ${agent.execution_binding}` })
    : agent.needs_model
      ? t({ zh: "按 Enter 设置聊天模型", en: "Press Enter to set up a chat model" })
      : t({ zh: "尚未设置默认模型", en: "No default model set" });
}
