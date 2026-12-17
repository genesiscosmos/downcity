/**
 * city agent chat TUI slash 命令分发器。
 */

import { t } from "@/shared/CliLocale.js";
import type { SlashCommandHost } from "@/city/agent/tui/commands/host.js";
import type { SlashCommandIntent } from "@/city/agent/tui/commands/types.js";

/**
 * 分发并执行 slash 命令意图。
 *
 * @param host slash 命令宿主。
 * @param intent 解析后的意图。
 */
export async function dispatchSlashCommand(
  host: SlashCommandHost,
  intent: SlashCommandIntent,
): Promise<void> {
  switch (intent.kind) {
    case "not-command":
    case "message":
      await host.send_normal_user_input(intent.input);
      return;
    case "invalid":
      host.show_error(t({ zh: `命令无效：/${intent.command_name}`, en: `Invalid command: /${intent.command_name}` }));
      return;
    case "blocked":
      host.show_error(t({ zh: `请等本轮结束后再使用 /${intent.command_name}`, en: `Wait for this turn to finish before using /${intent.command_name}.` }));
      return;
    case "builtin":
      // 别名只在注册表解析一次，帮助、补全和直接输入共用同一处理分支。
      await handle_built_in_slash_command(host, intent.command.name, intent.args);
      return;
  }
}

/**
 * 处理内置 slash 命令。
 *
 * @param host slash 命令宿主。
 * @param name 命令名称。
 * @param args 命令参数。
 */
async function handle_built_in_slash_command(
  host: SlashCommandHost,
  name: string,
  _args: string,
): Promise<void> {
  switch (name) {
    case "help":
      host.show_help();
      return;
    case "quit":
      await host.stop();
      return;
    case "clear":
      host.clear_transcript();
      return;
    case "new":
      await host.create_new_session();
      return;
    case "session":
      await host.show_session_picker();
      return;
    case "config":
      await host.open_agent_configuration();
      return;
    case "attach":
      await host.attach_files();
      return;
    default:
      host.show_error(t({ zh: `未知命令：/${name}`, en: `Unknown command: /${name}` }));
  }
}
