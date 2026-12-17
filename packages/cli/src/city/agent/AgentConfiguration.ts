/**
 * Agent 配置页面。
 *
 * 关键点（中文）
 * - 该页面只编排 Agent 自身配置入口，不拥有 Chat 或 Agent 列表导航。
 * - Chat 退出 alternate screen 后才会进入这里，避免多个 TUI 同时控制终端。
 */

import { chat_agent_name } from "./tui/utils/text.js";
import { formatAgentDetail, loadAgentSummaries } from "@/city/agent/AgentManagerHelpers.js";
import { configure_agent_model } from "@/city/agent/AgentModel.js";
import { run_interactive_env_manager } from "@/city/env/InteractiveEnvManager.js";
import { t } from "@/shared/CliLocale.js";
import { ManagedTuiRuntime } from "@/shared/tui/ManagedTuiRuntime.js";

/** 打开指定 Agent 的配置页，直到用户返回 Chat。 */
export async function run_agent_configuration(agent_id: string): Promise<void> {
  while (true) {
    const agent = (await loadAgentSummaries()).find((item) => item.id === agent_id);
    if (!agent) return;

    const name = chat_agent_name(agent.id, agent.name);
    const title = t({ zh: `${name} · 配置`, en: `${name} · Configuration` });
    const runtime = new ManagedTuiRuntime({ title: `Downcity · ${title}` });
    let action: string | undefined;
    try {
      action = await runtime.select({
        title,
        footer: t({ zh: "Enter 打开 · Esc / q 返回对话", en: "Enter open · Esc / q back to chat" }),
        options: [
          {
            label: t({ zh: "默认模型", en: "Default model" }),
            value: "configure_model",
            hint: formatAgentDetail(agent),
          },
          {
            label: t({ zh: "工作区环境变量", en: "Workspace environment" }),
            value: "configure_env",
            hint: t({ zh: "编辑当前 Workspace 的环境变量", en: "Edit environment variables for this Workspace" }),
          },
          { label: t({ zh: "返回对话", en: "Back to chat" }), value: "back", hint: "" },
        ],
        show_detail: true,
      });
    } finally {
      runtime.close();
    }

    if (!action || action === "back") return;
    if (action === "configure_model") await configure_agent_model(agent_id);
    if (action === "configure_env") await run_interactive_env_manager(agent_id);
  }
}
