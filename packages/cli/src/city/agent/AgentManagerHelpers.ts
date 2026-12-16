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
import { format_agent_display_label } from "@/city/agent/AgentSelection.js";
import type { AgentManagerAgentSummary } from "@/city/agent/AgentManagerTypes.js";

export function isInteractiveTerminal(): boolean {
  return process.stdin.isTTY === true && process.stdout.isTTY === true;
}

export async function loadAgentSummaries(): Promise<AgentManagerAgentSummary[]> {
  const result = await new ResourceClient().call("agent.list");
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

export function formatAgentConfigPanelDescription(agent: AgentManagerAgentSummary): string {
  const label = format_agent_display_label({ agent_id: agent.id, name: agent.name });
  return t({
    zh: [
      `Agent ${label} · 模型 ${agent.execution_binding || "未配置"}`,
      "配置默认模型、Env，以及内建或第三方 Power Binding。",
    ].join("\n"),
    en: [
      `Agent ${label} · Model ${agent.execution_binding || "not configured"}`,
      "Configure the default model, Env, and built-in or installed Power bindings.",
    ].join("\n"),
  });
}
