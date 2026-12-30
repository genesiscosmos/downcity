/**
 * `city block` 统一命令树。
 *
 * 内置能力、单包制品和代码来源共用管理身份与操作路由；底层快照协议保留职责边界。
 */

import { local_catalog } from './PublicResourceCommands.js';
import type { Command } from "commander";
import type { JsonValue } from "@downcity/agent";
import { randomUUID } from "node:crypto";
import { BlockManagement, code_block_view } from "../process/block/BlockManagement.js";
import { block_options, run_block_command, type BlockCommandOptions } from "./BlockCommandSupport.js";
import { register_block_configuration } from "./BlockConfiguration.js";
import type { BlockSourceManager } from "@downcity/city/local";
import { resolve_cli_agent_target } from "@/city/agent/AgentSelection.js";
import { callServer } from "@/city/process/daemon/Client.js";
import { run_interactive_block_manager } from "@/city/process/block/InteractiveBlockManager.js";
import { printResult } from "@/city/utils/cli/CliOutput.js";
import { helpText, t } from "@/shared/CliLocale.js";
import { parsePort } from "@/shared/IndexSupport.js";

/** Block Action HTTP 返回结构。 */
interface BlockActionHttpResponse {
  /** Action 是否执行成功。 */
  success: boolean;
  /** 可选 Action 结果。 */
  data?: JsonValue;
  /** 可选提示消息。 */
  message?: string;
  /** 可选错误消息。 */
  error?: string;
}

/** 打开 City Block 管理器。 */
export async function runInteractiveBlockManager(): Promise<void> {
  await run_interactive_block_manager();
}

/** 注册统一 Block 命令组。 */
export function registerBlocksCommand(program: Command): void {
  const block = program
    .command("block")
    .description(t({ zh: "管理 City Block 与配置", en: "manage City Blocks and configuration" }))
    .helpOption("--help", helpText())
    .action(() => block.outputHelp());

  local_catalog(block_options(block.command("list")), 'block.list', list_blocks);

  block_options(block.command("install <source>"), true)
    .option("--ref <ref>", "Git branch, tag or commit")
    .action(install_block);

  for (const method of ["update", "reload", "uninstall"] as const) {
    block_options(block.command(`${method} <block_id>`), true)
    .action(change_block.bind(null, method));
  }

  block_options(block.command("inspect <block_id>"))
    .action(inspect_block);

  for (const method of ["definitions", "connections"] as const) {
    block_options(block.command(method))
      .action(async (options: BlockCommandOptions) => await run_block_command(options, async () => await new BlockManagement(options.root).code.call(`block.${method}`)));
  }
  block_options(block.command("operation <operation_id>"))
    .action(read_operation);

  register_block_configuration(block);
  register_action_command(block);
}

/** 注册运行中 Agent 的 Action 调用命令。 */
function register_action_command(block: Command): void {
  block.command("action <block_id> <action_name> [agent_id]")
    .option("--input <json>", t({ zh: "Action 输入 JSON", en: "Action input JSON" }))
    .option("--host <host>", t({ zh: "覆盖 Gateway host", en: "override Gateway host" }))
    .option("--port <port>", t({ zh: "覆盖 Gateway port", en: "override Gateway port" }), parsePort)
    .option("--workspace <id-or-path>", t({ zh: "指定 Workspace ID 或路径", en: "select Workspace ID or path" }))
    .option("--token <token>", t({ zh: "Agent Bearer Token", en: "Agent Bearer token" }))
    .option("--json", t({ zh: "以 JSON 输出", en: "output as JSON" }))
    .helpOption("--help", helpText())
    .action(invoke_block);
}

/** 共享执行入口，参数已由调用端解析；交互和资源校验只执行一次。 */
export const invoke_block = async (
      block_id: string,
      action_name: string,
      agent_id: string | undefined,
      options: {
        /** Action 输入 JSON。 */
        input?: string;
        /** 显式远端 Gateway 地址。 */
        host?: string;
        /** 显式 Gateway 端口。 */
        port?: number;
        /** 执行 Workspace ID 或路径。 */
        workspace?: string;
        /** Agent 的 Gateway 访问令牌。 */
        token?: string;
        /** 唯一 JSON 输出模式。 */
        json?: boolean;
        /** 从 inspect 选择的运行入口 ID。 */
        entry?: string;
      },
    ) => await run_block_command(options, async () => {
      const runtime_block_id = await new BlockManagement().action_target(block_id, options.entry);
      const target = await resolve_cli_agent_target(agent_id, options.workspace);
      const remote = await callServer<BlockActionHttpResponse>({
        agent_id: target.agent_id,
        workspace_id: target.workspace_id,
        path: "/api/blocks/action",
        method: "POST",
        timeoutMs: 120_000,
        host: options.host,
        port: options.port,
        authToken: options.token,
        body: {
          block_name: runtime_block_id,
          action_name,
          ...(options.input ? { payload: JSON.parse(options.input) as JsonValue } : {}),
        },
      });
      const result = remote.data;
      printResult({
        type: "block",
        asJson: options.json === true,
        success: remote.success && result?.success === true,
        title: remote.success && result?.success ? "block action ok" : "block action failed",
        data: {
          agent_id: target.agent_id,
          workspace_id: target.workspace_id,
          block_id,
          entry_id: runtime_block_id,
          action_name,
          ...(result?.data !== undefined ? { data: result.data } : {}),
          ...(result?.message ? { message: result.message } : {}),
          ...(!remote.success || result?.error ? { error: result?.error ?? remote.error } : {}),
        },
      });
    });

/** 共享执行入口，参数已由调用端解析；交互和资源校验只执行一次。 */
export const inspect_block = async (block_id: string, options: BlockCommandOptions) => await run_block_command(options, async () => ({ block: await new BlockManagement(options.root).inspect(block_id), inspected: true }));

/** 共享的 Block 管理操作。 */
export const read_operation = async (operation_id: string, options: BlockCommandOptions) => await run_block_command(options, async () => {
      const operation = await new BlockManagement(options.root).code.call("block.operation", { operation_id }) as ReturnType<BlockSourceManager["operation"]>;
      return operation ? { operation_id: operation.operation_id, block_id: operation.block_id, block: operation.result ? code_block_view(operation.result) : null } : { operation_id, found: false };
    });

/** 共享的 Block 管理操作。 */
export const change_block = async (method: 'update' | 'reload' | 'uninstall', block_id: string, options: BlockCommandOptions) => await run_block_command(options, async () => {
        const manager = new BlockManagement(options.root);
        const operation_id = options.operationId ?? randomUUID();
        return { block: method === "uninstall" ? await manager.uninstall(block_id, operation_id) : await manager.refresh(block_id, operation_id, method === "update") };
      });

/** 共享的 Block 管理操作。 */
export const install_block = async (source: string, options: BlockCommandOptions) => await run_block_command(options, async () => ({ block: await new BlockManagement(options.root).install(source, options.ref, options.operationId ?? randomUUID()) }));

/** 通过管理目录列出内建和自定义 Block。 */
export const list_blocks = (options: BlockCommandOptions) => run_block_command(options, async () => ({ blocks: await new BlockManagement(options.root).list() }));
