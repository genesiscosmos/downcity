/** 新资源命令的单对象 JSON/退出码协议；不复用面向展示的 CliOutput envelope。 */
import { resolve_platform_model_selection } from "../runtime/city-model/ExecutionModelBinding.js";
import { inspect } from "node:util";
import { randomUUID } from "node:crypto";
import type { Command } from "commander";
import fs from "node:fs/promises";
import { as_resource_error, ResourceError } from "@downcity/city/local";
import { ResourceClient } from "./ResourceClient.js";
import { read_host_status } from "./HostCommands.js";
import { format_host_status, format_resource_list } from "./ResourceSummary.js";
import { is_cli_quiet } from "@/shared/CliReporter.js";
import { t } from "@/shared/CliLocale.js";

/** 所有资源操作的公共选项，JSON 模式始终非交互。 */
export function resource_options(command: Command): Command {
  return command
    .option("--root <path>", t({ zh: "City 数据目录", en: "City data root" }))
    .option("--json", t({ zh: "输出单个 JSON 对象", en: "Emit one JSON envelope" }))
    .option("--timeout <seconds>", t({ zh: "操作超时时间（秒）", en: "Operation timeout in seconds" }));
}

/** Commander 字段只在展示适配边界转为公共 snake_case 输入。 */
export function resource_input(options: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(options).map(([key, value]) => [key.replace(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`), value]));
}

/** 读取消息/指令文件属于 CLI 输入，不把本机文件路径交给在线宿主任意读取。 */
export async function prepare_resource_input(input: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (input.instruction_file !== undefined) {
    input.instruction = await fs.readFile(String(input.instruction_file), "utf8");
    delete input.instruction_file;
  }
  if (input.message_file !== undefined) {
    if (input.message !== undefined) throw new ResourceError("usage_error", "message and message-file are mutually exclusive", 2);
    if (input.message_file === "-") {
      const chunks: Buffer[] = [];
      for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
      input.message = Buffer.concat(chunks).toString("utf8");
    } else input.message = await fs.readFile(String(input.message_file), "utf8");
    delete input.message_file;
  }
  return input;
}

/** 业务只返回结果，stderr/JSON/确认全部由该 CLI 适配处理。 */
export async function execute_resource_command(command: string, options: Record<string, unknown>, input: Record<string, unknown> = {}): Promise<void> {
  const normalized = resource_input(options);
  const controller = new AbortController();
  const interrupt = (): void => controller.abort();
  process.once("SIGINT", interrupt);
  let client: ResourceClient | undefined;
  const json = normalized.json === true;
  let request_id: string | undefined;
  let operation_id: string | undefined;
  try {
    client = new ResourceClient({ abort_signal: controller.signal, root: typeof normalized.root === "string" ? normalized.root : undefined, ...(normalized.timeout !== undefined ? { timeout_ms: Number(normalized.timeout) * 1000 } : {}) });
    if (normalized.timeout !== undefined && !(Number.isFinite(Number(normalized.timeout)) && Number(normalized.timeout) > 0)) throw new ResourceError("usage_error", "timeout must be a positive finite number", 2);
    const parameters = await prepare_resource_input({ ...normalized, ...input });
    if (["agent.create", "agent.update"].includes(command) && typeof parameters.model === "string") {
      parameters.model = await resolve_platform_model_selection(parameters.model, client.root_path);
    }
    if (["agent.delete", "workspace.remove"].includes(command) && parameters.yes !== true) {
      if (json || !process.stdin.isTTY || !process.stdout.isTTY) throw new ResourceError("usage_error", "Non-interactive deletion/removal requires --yes", 2);
      const { default: prompts } = await import("../tui/Prompts.js");
      const answer = await prompts({ type: "confirm", name: "confirmed", message: command === "agent.delete" ? `Stop all sessions and permanently delete Agent ${parameters.id} and its private files? Block data is retained.` : `Remove Workspace ${parameters.id} registration and release idle resources? Project files and history are retained.`, initial: false });
      if (answer.confirmed !== true) throw new ResourceError("cancelled", "Cancelled", 130);
    }
    if (command === "session.send") {
      request_id = typeof parameters.request_id === "string" ? parameters.request_id : randomUUID();
      parameters.request_id = request_id;
      if (normalized.timeout !== undefined) parameters.wait_timeout_ms = Number(normalized.timeout) * 1000;
    }
    if (["agent.delete", "agent.deletion.execute"].includes(command)) {
      operation_id = typeof parameters.operation_id === "string" ? parameters.operation_id : randomUUID();
      parameters.operation_id = operation_id;
    }
    // status 是本机握手观察，不是发给宿主的资源方法。三种查询共用同一 JSON 出口。
    const result = command === "status"
      ? await read_host_status(client.root_path, controller.signal)
      : await client.call(command, parameters);
    if (json) {
      process.stdout.write(`${JSON.stringify({ schema_version: 1, success: true, command, data: result.data, error: null, meta: result.meta })}\n`);
      return;
    }
    if (is_cli_quiet() && ["status", "agent.list", "workspace.list"].includes(command)) return;
    const output = command === "status"
      ? format_host_status(result.data, client.root_path, normalized.root !== undefined)
      : command === "agent.list" || command === "workspace.list"
        ? format_resource_list(command, result.data, parameters)
        : inspect(result.data, { colors: process.stdout.isTTY, depth: 8, compact: false });
    process.stdout.write(`${output}\n`);
  } catch (error) {
    const failure = as_resource_error(error);
    const meta = client?.get_meta() ?? { root_path: normalized.root ?? null, host: null, source: "local", observed_at: new Date().toISOString() };
    process.exitCode = failure.exit_code;
    const envelope = { schema_version: 1, success: false, command, data: null, error: { code: failure.code, message: failure.message, retryable: failure.retryable, details: { ...(request_id ? { request_id } : {}), ...(operation_id ? { operation_id } : {}), ...failure.details } }, meta };
    if (json) process.stdout.write(`${JSON.stringify(envelope)}\n`);
    else {
      process.stderr.write(`${failure.code}: ${failure.message}${request_id ? ` (request_id: ${request_id})` : ""}${operation_id ? ` (operation_id: ${operation_id})` : ""}\n`);
      if (command === "status" && failure.code === "coordination_required") {
        process.stderr.write(t({ zh: "无法确认宿主状态。请核对 --root 并确认此目录已由 City 初始化。", en: "Host status is unknown. Check --root and whether City has initialized this directory." }) + "\n");
      }
    }
  } finally { process.off("SIGINT", interrupt); }
}

/**
 * 本机管理投影复用 SDK 的寻址和参数。公开目录不含路径、运行状态，公开 send 也不等待执行。
 * 这些扩展直接调用一次本机管理通道并在这里输出，避免先读公开摘要再拼接另一时刻的状态。
 * get 只绑定地址；宿主在发送时原子校验会话归属。回执查询默认直接使用 City SDK。
 */
export function local_management_view(options: Record<string, unknown>) {
  const run = (method: string, input: Record<string, unknown> = {}) => execute_resource_command(method, options, input);
  function ref(agent: string) {
    const sessions = {
      list: (input: Record<string, unknown>) => run('session.list', { ...input, agent, kind: input.kind ?? 'work' }),
      create: ({ type, workspace_id }: { /** 本机缺省为 work。 */ type?: string; /** 项目登记 ID。 */ workspace_id?: string }) =>
        run('session.create', { agent, type, workspace: workspace_id, kind: options.kind ?? 'work' }),
      ref: (session_id: string, type: string, { archived }: { /** 仅读取归档记录。 */ archived: boolean }) => ({
        messages: (input: Record<string, unknown>) => run('session.history', { ...input, agent, session_id, type, archived }),
      }),
      get: async (id: string, type: string) => ({
        id, type,
        send: (message: string, request_id?: string) => run('session.send', {
          agent, session_id: id, type, message, request_id, no_wait: options.wait === false,
        }),
        receipt: (request_id: string) => run('session.receipt', { agent, session_id: id, type, request_id }),
      }),
    };
    return { sessions };
  }
  return {
    agents: { list: () => run('agent.list'), ref },
    workspaces: { list: () => run('workspace.list') },
  };
}
