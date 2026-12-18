/**
 * City 部署命令执行器。
 *
 * 关键点（中文）
 * - 统一执行本地 shell 命令和 Wrangler 命令，集中处理失败提示。
 * - 使用 shell 执行 `downtown.toml` 中的命令，允许用户写 pnpm / npm / bash 组合命令。
 * - 不在这里解析业务语义，部署步骤由 deployer 组合。
 */

import { spawn } from "node:child_process";
import { CliError } from "@/shared/CliError.js";
import { with_cli_progress } from "@/shared/CliProgress.js";

/** 本地命令执行参数。 */
export interface RunCommandParams {
  /** 当前命令展示名。 */
  label: string;
  /** 要执行的 shell 命令。 */
  command: string;
  /** 命令工作目录。 */
  cwd: string;
  /** 额外环境变量。 */
  env?: Record<string, string | undefined>;
  /** 捕获两路输出；成功只返回 stdout，失败时保留两路诊断。 */
  capture?: boolean;
  /** 进度输出中展示的命令；敏感命令可使用脱敏说明。 */
  display_command?: string;
  /** 失败时隐藏子进程输出，避免数据库驱动或项目入口泄露连接信息。 */
  suppress_error_output?: boolean;
}

/**
 * 执行 shell 命令。
 */
export async function runCommand(params: RunCommandParams): Promise<string> {
  return await with_cli_progress({
    title: params.label,
    detail: params.display_command ?? params.command,
    animate: params.capture !== false,
  }, async () => await new Promise((resolve, reject) => {
    const child = spawn(params.command, {
      cwd: params.cwd,
      env: {
        ...process.env,
        ...params.env,
      },
      shell: true,
      stdio: params.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    });

    let stdout = "";
    let stderr = "";
    child.stdout?.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr?.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });

    child.on("error", (error) => {
      reject(new CliError({
        title: `${params.label} failed`,
        note: error.message,
      }));
    });

    // exit 时管道可能还有未读数据，等 close 后再汇总 pnpm 和 tsc 的诊断。
    child.on("close", (code) => {
      if (code === 0) {
        resolve(params.capture ? stdout.trim() : "");
        return;
      }
      reject(new CliError({
        title: `${params.label} failed`,
        note: params.suppress_error_output
          ? "Database preparation failed. Check prepare_database, the migrated active owner and remote binding support; use database_url_env for an independent PostgreSQL connection. Connection details are suppressed."
          : [stderr.trim(), stdout.trim()].filter(Boolean).join("\n") || `Command exited with code ${code ?? "unknown"}.`,
        fix: params.display_command ?? params.command,
      }));
    });
  }));
}
