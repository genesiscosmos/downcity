/** City Downtown 命令：独立管理导入账户，只查询当前 City 绑定的模型和服务。 */
import { tui_login_terminal } from '../tui/LoginTerminal.js';
import { local_catalog } from './PublicResourceCommands.js';
import type { Command } from "commander";
import { call_cli_town } from "../resources/TownClient.js";
import { register_downtown_service_commands } from "./DowntownServiceCommand.js";
import { login_town_connection } from "../shared/TownLogin.js";

import { create_downtown_id } from "@downcity/city";
import type { DowntownOptions } from "../types/DowntownCommand.js";

/** 将完整 CLI 子命令装配到 City 根。 */
export function register_downtown_command(program: Command): void {
  const downtown = program.command("towns").description("Manage model imports and inspect the City Downtown");
  register_downtown_service_commands(downtown);
  const common = (command: Command) => command.option("--root <path>", "City data root").option("--json", "Output JSON");
  common(downtown.command("add <url>").description("Add a persistent service connection"))
    .option("--name <name>", "Display name")
    .action((url: string, options: DowntownOptions) => town_operation('add', [url], options));
  common(downtown.command("list").description("List registered Downtown addresses"))
    .option("--all", "Include removed connections")
    .action((options: DowntownOptions) => town_operation('list', [], options));
  common(downtown.command("login <url>").description("Sign in to this connection"))
    .action((url: string, options: DowntownOptions) => login_connection(url, options));
  for (const action of ["whoami", "logout", "remove", "restore", "accounts"] as const) {
    common(downtown.command(`${action} <url>`).description(`${action} for one explicit connection`))
      .action((url: string, options: DowntownOptions) => town_operation(action, [url], options));
  }
  common(downtown.command("rename <url> <name>").description("Rename a service connection"))
    .action((url: string, name: string, options: DowntownOptions) => town_operation('rename', [url, name], options));
  common(downtown.command("models").description("List models available to this City"))
    .option("--downtown <url>", "Filter one source")
    .action((options: DowntownOptions) => town_operation('models', [], options));
  local_catalog(common(downtown.command("services").description("List services on the City Downtown"))
    .option("--downtown <url>", "Filter one source"), 'towns.services', options =>
    town_operation('services', [], options));
}

/** 普通命令输出只显示用户资料；完整内部引用留在显式 JSON 协议中。 */
const display_internal_fields = new Set(["downtown_id", "source_id", "auth_scope_id", "binding_id", "account_id", "session_id", "revision", "model"]);

/** 不回显凭据、服务端正文或异常堆栈；失败不会变成成功退出。 */
async function run(options: DowntownOptions, operation: () => Promise<unknown>): Promise<void> {
  try { process.stdout.write(JSON.stringify(await operation(), options.json ? undefined : (key, value) => display_internal_fields.has(key) ? undefined : value, options.json ? undefined : 2) + "\n"); }
  catch (error) {
    process.exitCode = 1;
    const message = error instanceof Error && "exit_code" in error ? error.message : "Downtown command failed; check the connection, login and owner availability";
    process.stderr.write(options.json ? JSON.stringify({ success: false, error: message }) + "\n" : message + "\n");
  }
}

/** 登录结果沿用统一字段过滤。 */
export function login_connection(url: string, options: DowntownOptions) {
  return run(options, () => login_town_connection(url, options.root, tui_login_terminal));
}
/** 本机连接操作共用同一 owner 和输出过滤。 */
export function town_operation(action: string, args: string[], options: DowntownOptions) {
  const url = args[0] ?? '', name = args[1];
  switch (action) {
    case 'add': return run(options, () => call_cli_town("town.connection.add", { url, name: options.name }, options.root));
    case 'list': return run(options, () => call_cli_town("town.connection.list", { include_removed: options.all }, options.root));
    case 'remove': case 'restore': case 'whoami': case 'logout': case 'accounts': return run(options, () => call_cli_town(`town.connection.${action}`, { downtown_id: create_downtown_id(url) }, options.root));
    case 'rename': return run(options, () => call_cli_town("town.connection.rename", { downtown_id: create_downtown_id(url), name }, options.root));
    case 'models': return run(options, () => call_cli_town("town.models", { downtown_id: options.downtown ? create_downtown_id(options.downtown) : undefined }, options.root));
    case 'services': return run(options, () => call_cli_town("town.services", { downtown_id: options.downtown ? create_downtown_id(options.downtown) : undefined }, options.root));
    default: throw Error('Unknown Town operation');
  }
}
