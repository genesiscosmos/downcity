/**
 * `city agent` 交互式管理器。
 *
 * Agent 列表统一使用共享的 ManagedTuiRuntime；点击 Agent 后显式选择模式、项目与会话。
 * Agent 只有配置和 Workspace 事实，不在界面中暴露独立启停状态。
 */

import { ManagedTuiRuntime } from "@/shared/tui/ManagedTuiRuntime.js";
import { t } from "@/shared/CliLocale.js";
import {
  formatAgentDetail,
  isInteractiveTerminal,
  loadAgentSummaries,
} from "@/city/agent/AgentManagerHelpers.js";
import { resolveAgentChatEntry } from "@/city/agent/AgentChatHelpers.js";
import { display_text } from "./tui/utils/text.js";
import { run_agent_chat_navigation } from "@/city/agent/AgentChatNavigation.js";
import { run_agent_configuration } from "@/city/agent/AgentConfiguration.js";
import { prepare_agent_chat } from "./setup/FirstChat.js";
import { create_agent_tui } from "./create/AgentCreateTui.js";
import { manage_resources_tui } from "../resources/ResourceTui.js";
import type { AgentManagerAgentSummary } from "./AgentManagerTypes.js";
import type { tui_prompt_option } from "@/shared/types/TuiPrompt.js";

/** Agents 首页中的 City 级动作。 */
export type agent_list_city_action = "powers" | "language" | "help";

/** Agent 列表页面的 City 级导航扩展。 */
export interface interactive_agent_manager_options {
  /** 执行 Agents 首页“设置”分组中的动作。 */
  run_city_action?: (action: agent_list_city_action) => Promise<void>;
}

/** 运行 Agent 列表；点击 Agent 后显式选择模式、项目与会话。 */
export async function runInteractiveAgentManager(
  options: interactive_agent_manager_options = {},
): Promise<void> {
  if (!isInteractiveTerminal()) return;

  // 只在本次交互内记住稳定值。刷新后列表可能重排，不能保存行号。
  let selected_value: string | undefined;
  while (true) {
    const agents = await loadAgentSummaries();
    const items = build_agent_options(agents, !!options.run_city_action);
    const selection = await select_page(agents.length, items, selected_value);
    if (!selection || selection === "back") return;
    selected_value = selection;
    try {
      if (selection === "create") {
        const created = await create_agent_tui(agents.length === 0);
        if (!created) continue;
        selected_value = `agent:${created.agent_id}`;
        if (created.start_chat) await run_agent_chat(created.agent_id, created.agent_name, "first");
      } else if (selection === "resources") {
        await manage_resources_tui();
      } else if (is_city_action(selection)) {
        await options.run_city_action?.(selection);
      } else if (selection.startsWith("agent:")) {
        const agent = agents.find((item) => `agent:${item.id}` === selection);
        if (agent) await run_agent_chat(agent.id, agent.name, agent.needs_model ? "setup" : "browse");
      }
    } catch (error) {
      await show_message("error", error instanceof Error ? error.message : String(error));
    }
  }
}

/** 选择模式、项目与会话后进入对话；退出后回到 Agents 列表。 */
async function run_agent_chat(agent_id: string, agent_name: string, mode: "first" | "setup" | "browse"): Promise<void> {
  const options = mode === "browse" ? {} : await prepare_agent_chat(agent_id, mode, agent_name);
  if (!options) return;
  const interactive = await resolveAgentChatEntry({ agent_id, agent_name, options });
  if (!interactive.success) {
    if (interactive.error) await show_message("error", interactive.error);
    return;
  }
  try {
    await run_agent_chat_navigation({
      agent_id,
      agent_name,
      session_id: interactive.target.session_id,
      remote_agent: interactive.remote_agent,
      configure_agent: run_agent_configuration,
    });
  } finally {
    await interactive.remote_agent.close();
  }
}

/** Agent 与菜单动作分开编码，允许 Agent ID 与 create、help 等动作同名。 */
function build_agent_options(
  agents: AgentManagerAgentSummary[],
  include_settings: boolean,
): tui_prompt_option[] {
  // 日常选择使用名字；仅重名时在选中项的详情中补充区分信息。
  const names = agents.map((agent) => display_text(agent.name) || "Agent");
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [
    ...agents.map((agent, index) => ({
      label: names[index],
      value: `agent:${agent.id}`,
      hint: counts.get(names[index]) === 1 ? formatAgentDetail(agent) : `${formatAgentDetail(agent)} · ${agent.id}`,
    })),
    ...(agents.length ? [{
      label: t({ zh: "管理", en: "Manage" }),
      value: "section:manage",
      disabled: true,
    }] : []),
    {
      label: agents.length
        ? t({ zh: "创建 Agent", en: "Create Agent" })
        : t({ zh: "创建第一个 Agent", en: "Create your first Agent" }),
      value: "create",
      hint: agents.length ? t({ zh: "只需填写名称，模型可稍后设置", en: "Only a name is required. Set a model now or later." })
        : t({ zh: "起个名字，选择模型就能聊天。无需项目。", en: "Name your Agent and choose a model to chat. No project needed." }),
    },
    { label: t({ zh: "资源管理", en: "Resources" }), value: "resources", hint: "Agent · Workspace · Session" },
    ...(include_settings
      ? [
          {
            label: t({ zh: "设置", en: "Settings" }),
            value: "section:settings",
            disabled: true,
          },
          {
            label: "Powers",
            value: "powers",
            hint: t({
              zh: "安装、更新或配置全局 Power",
              en: "Install, update or configure global Powers",
            }),
          },
          {
            label: t({ zh: "语言", en: "Language" }),
            value: "language",
            hint: t({ zh: "切换 CLI 默认语言", en: "Change the default CLI language" }),
          },
          {
            label: t({ zh: "命令帮助", en: "Command help" }),
            value: "help",
            hint: t({ zh: "查看脚本化子命令", en: "View scriptable subcommands" }),
          },
        ]
      : []),
    { label: t({ zh: "退出", en: "Exit" }), value: "back", hint: t({ zh: "返回终端", en: "Return to the terminal" }) },
  ];
}

function is_city_action(value: string): value is agent_list_city_action {
  return value === "powers"
    || value === "language"
    || value === "help";
}

/** 返回时恢复原选项；目标已消失时回到列表起点。 */
async function select_page(
  count: number,
  options: tui_prompt_option[],
  selected_value?: string,
): Promise<string | undefined> {
  const title = count ? `Downcity · Agents (${count})` : "Downcity · Agents";
  const runtime = new ManagedTuiRuntime({ title });
  try {
    return await runtime.select({
      title,
      footer: t({ zh: "↑↓ 选择 · Enter 打开 · Esc/q 退出", en: "↑↓ Move · Enter Open · Esc/q Exit" }),
      options,
      initial_index: Math.max(0, options.findIndex((item) => item.value === selected_value)),
    });
  } finally {
    runtime.close();
  }
}

async function show_message(kind: "info" | "success" | "error", message: string): Promise<void> {
  const runtime = new ManagedTuiRuntime({ title: "Downcity" });
  try {
    await runtime.show_message(kind, message);
  } finally {
    runtime.close();
  }
}
