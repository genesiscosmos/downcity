/** Block CLI 的参数边界、唯一结果输出和安全错误处理。配置值不进入输出。 */
import type { Command } from "commander";
import { BlockSourceFailure, ResourceError } from "@downcity/city/local";
import type { ManagedBlock } from "../process/block/BlockManagement.js";

/** Commander 的长选项属性；camelCase 仅对应其固定参数映射。 */
export interface BlockCommandOptions {
  /** 显式 City 数据根。 */
  root?: string;
  /** 输出唯一 JSON 结果，禁止交互。 */
  json?: boolean;
  /** Git 分支、tag 或 commit。 */
  ref?: string;
  /** 代码来源操作的持久幂等 ID。 */
  operationId?: string;
  /** 完整普通配置 JSON 对象。 */
  set?: string;
  /** 完整普通配置 JSON 文件路径。 */
  configurationFile?: string;
  /** 从非交互 stdin 读取请求过的秘密字段 JSON。 */
  secretsStdin?: boolean;
  /** 多运行入口 Block 中显式选择的运行入口 ID。 */
  entry?: string;
}

/** 所有管理操作共享根路径与输出约定。 */
export function block_options(command: Command, mutation = false): Command {
  command.option("--root <path>", "City data root").option("--json", "Print one final JSON result");
  if (mutation) command.option("--operation-id <id>", "Resume a code-source operation");
  return command;
}

/** 运行一次命令，错误与结果使用相同 JSON 通道，不重复打印。 */
export async function run_block_command(options: BlockCommandOptions, execute: () => Promise<unknown>): Promise<void> {
  try {
    const result = await execute();
    if (result === undefined) return;
    process.stdout.write(`${options.json ? JSON.stringify(result) : format_block_result(result)}\n`);
    const block = result && typeof result === "object" && "block" in result ? result.block as ManagedBlock : undefined;
    const error = block?.details?.error;
    if (error) process.exitCode = error.code === "configuration_required" ? 3 : error.code === "block_busy" ? 4 : error.stage === "source" && /invalid|missing|conflict/u.test(error.code) ? 2 : 1;
  } catch (error) {
    const known = error instanceof BlockSourceFailure || error instanceof ResourceError;
    const message = (error instanceof Error ? error.message : "Block operation failed").replace(/block-source/giu, "Block");
    const failure = { error: { code: known ? error.code : "block_failed", message } };
    (options.json ? process.stdout : process.stderr).write(`${options.json ? JSON.stringify(failure) : message}\n`);
    process.exitCode = known ? error.exit_code : 1;
  }
}

/** 人类输出保留来源、形态与实际状态，不把 pending 当作已加载。 */
function format_block_result(result: unknown): string {
  if (result && typeof result === "object" && "blocks" in result && Array.isArray(result.blocks)) return result.blocks.map((item) => format_block_result({ block: item })).join("\n") || "No Blocks";
  if (result && typeof result === "object" && "inspected" in result) return JSON.stringify(result, null, 2);
  if (result && typeof result === "object" && "block" in result && result.block) {
    const block = result.block as ManagedBlock;
    return `${block.block_id}  ${block.title}  ${block.kind}  ${block.status}\n  ${block.source}${block.ref ? `#${block.ref}` : ""}${block.details?.error ? `\n${block.details.error.code}: ${block.details.error.message}` : ""}${block.details?.warnings?.length ? `\n${block.details.warnings.map((warning) => `${warning.code}: ${warning.message}`).join("\n")}` : ""}${"entries" in block ? `\n${JSON.stringify(block.entries, null, 2)}` : ""}`;
  }
  return JSON.stringify(result, null, 2);
}

/** 严格解析 JSON 对象，数组、null 和原始值都不能作为配置。 */
export function parse_block_object(input: string, label: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(input); }
  catch { throw new Error(`${label} must contain valid JSON`); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be a JSON object`);
  return value as Record<string, unknown>;
}
