/** CLI 进程边界的布局失败提示；不吞掉未知异常，不修改数据或绕过布局检查。 */
import { ResourceError, resolve_local_root_path } from "@downcity/city/local";
import { t } from "@/shared/CliLocale.js";

/** 语言读取、TUI 初始化和命令执行共享同一布局失败出口。 */
export function report_cli_startup_error(error: unknown): boolean {
  if (!(error instanceof ResourceError)) return false;
  // 已有数据目录无法安全读取时不能假装列表为空，也不能替用户自动启动宿主。
  if (error.code === "coordination_required" && process.stdin.isTTY && process.stdout.isTTY && !process.argv.includes("--json")) {
    process.exitCode = error.exit_code;
    const next = t({
      zh: "暂时无法读取本地数据。先用 city status 检查宿主；若未运行，请打开 Desktop 或执行 city on，然后重试。",
      en: "Local data is not ready. Check city status. If no host is running, open Desktop or run city on, then retry.",
    });
    process.stderr.write(`${next}\n${error.code}: ${error.message}\n`);
    return true;
  }
  if (error.code !== "data_layout_migration_required") return false;
  const root_path = resolve_local_root_path();
  process.exitCode = error.exit_code;
  const message = t({ zh: "本地数据需要离线迁移，City 未启动。", en: "Local data requires offline migration. City was not started." });
  const fix = t({
    zh: "停止使用此数据根的 Desktop 与 City 后，先生成迁移计划，备份并迁移，再校验。操作说明：https://downcity.ai/docs/data-layout-migration",
    en: "Stop Desktop and City writers for this root, review the migration plan, back up and migrate, then verify. Instructions: https://downcity.ai/docs/data-layout-migration",
  });
  if (process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify({ schema_version: 1, success: false, data: null, error: { code: error.code, message, retryable: false, details: { root_path, reason: error.message, fix } } })}\n`);
  } else {
    process.stderr.write(`${message}\n${error.code}: ${error.message}\n${t({ zh: "数据目录", en: "Data root" })}: ${root_path}\n${fix}\n`);
  }
  return true;
}
