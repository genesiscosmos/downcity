/**
 * city agent chat TUI 内置 slash 命令注册表。
 */

import { t } from "@/shared/CliLocale.js";
import type { SlashCommand } from "@/city/agent/tui/commands/types.js";

/**
 * 内置 slash 命令列表。
 */
export const BUILTIN_SLASH_COMMANDS: readonly SlashCommand[] = [
  {
    name: "help",
    aliases: ["h", "?"],
    get description() { return t({ zh: "查看命令与快捷键", en: "Show commands and shortcuts" }); },
    availability: "always",
  },
  {
    name: "quit",
    aliases: ["exit"],
    get description() { return t({ zh: "退出聊天", en: "Exit chat" }); },
    availability: "always",
  },
  {
    name: "clear",
    aliases: [],
    get description() { return t({ zh: "清空当前视图", en: "Clear this view" }); },
    availability: "idle-only",
  },
  {
    name: "new",
    aliases: [],
    get description() { return t({ zh: "新建会话", en: "New session" }); },
    availability: "idle-only",
  },
  {
    name: "session",
    aliases: ["sessions"],
    get description() { return t({ zh: "搜索或切换会话", en: "Find or switch sessions" }); },
    availability: "idle-only",
  },
  {
    name: "config",
    aliases: ["configuration"],
    get description() { return t({ zh: "配置当前 Agent", en: "Configure this Agent" }); },
    availability: "idle-only",
  },
  {
    name: "attach",
    aliases: ["file"],
    get description() { return t({ zh: "为下一条消息添加附件", en: "Attach files to next message" }); },
    availability: "always",
  },
];

/**
 * 根据名称查找内置 slash 命令（支持别名）。
 *
 * @param name 命令名称或别名。
 * @returns 匹配的命令；未找到时返回 undefined。
 */
export function findBuiltInSlashCommand(name: string): SlashCommand | undefined {
  return BUILTIN_SLASH_COMMANDS.find(
    (command) => command.name === name || command.aliases.includes(name),
  );
}
