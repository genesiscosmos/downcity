/**
 * `city` 裸命令交互式首页。
 *
 * 关键点（中文）
 * - 裸 `city` 直接打开 Agent 列表，不保留额外的 City Dashboard。
 * - 全局 Power 与语言管理放在 Agents 首页的设置分组；引导与 city towns 共用登录流程。
 * - 只在用户明确选择启动时复用 city on。
 */

import {
  runInteractiveAgentManager,
  type agent_list_city_action,
} from "@/city/agent/AgentManager.js";
import { runInteractivePowerManager } from "@/city/command/PowerCommand.js";
import { promptAndPersistCityCliLocale } from "@/city/shared/InteractiveLocale.js";
import { ManagedTuiRuntime } from "@/shared/tui/ManagedTuiRuntime.js";
import { t } from "@/shared/CliLocale.js";

interface CityHelpProgram {
  /** 获取与命令行相同的帮助内容，供交互界面滚动阅读。 */
  helpInformation: () => string;
  /** 输出当前 City 根命令帮助。 */
  outputHelp: () => void;
}

/**
 * 运行 `city` 裸命令交互式首页。
 */
export async function runInteractiveCityManager(params: {
  /**
   * City 根命令帮助输出器。
   */
  program: CityHelpProgram;
}): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    params.program.outputHelp();
    return;
  }

  await runInteractiveAgentManager({
    run_city_action: async (action) => await run_city_list_action(action, params.program),
  });
}

async function run_city_list_action(
  action: agent_list_city_action,
  program: CityHelpProgram,
): Promise<void> {
  if (action === "powers") await runInteractivePowerManager();
  if (action === "language") await promptAndPersistCityCliLocale({ silent: true });
  if (action === "help") {
    // 等用户明确返回再刷新列表，避免下一帧直接擦掉帮助。
    const title = t({ zh: "命令帮助", en: "Command help" });
    const runtime = new ManagedTuiRuntime({ title: `Downcity · ${title}` });
    try {
      await runtime.show_text(title, program.helpInformation().trimEnd());
    } finally {
      runtime.close();
    }
  }
}
