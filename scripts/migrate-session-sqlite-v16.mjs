/** v15→v16 显式离线入口；只在全部写者已停止并获用户授权时发布或恢复。 */
import { parse_arguments } from "./migrate-session-sqlite-v12.mjs";
import { load_runtime } from "./lib/session-v16-runtime.mjs";
import { load_runtime as load_historical } from "./lib/session-v15-runtime.mjs";
import * as migration from "./lib/session-v16-migration.mjs";
import { diagnostic } from "./lib/session-v8-files.mjs";

const help = `Session v15 → v16 offline migration (Node >=22.18; installed workspace dependencies)
保留会话身份与历史，移除 Session 审批字段；Agent 缺省策略为 ask。
按最终 v16 schema 重建目标库；不加载执行器，不调用 Provider。
node scripts/migrate-session-sqlite-v16.mjs --preflight|--apply|--verify|--status|--restore
  --root PATH          显式指定数据目录
  --batch PATH         数据目录外的私有批次目录，预检时必须尚未创建
  --writers-stopped    apply 和 restore 必需，调用前退出全部宿主和写进程
  --help               显示帮助`;

try {
  const input = parse_arguments(process.argv.slice(2));
  if (input.help) console.log(help);
  else {
    const runtime = await load_runtime(true);
    const historical = await load_historical();
    const { mode, root_path, batch_path } = input;
    const result = mode === "preflight" ? (batch_path ? migration.plan_batch(root_path, batch_path, runtime, historical) : migration.preflight(root_path, runtime, historical))
      : mode === "apply" ? await migration.migrate(root_path, batch_path, runtime, historical)
        : mode === "verify" ? migration.verify_batch(root_path, batch_path, runtime, historical)
          : mode === "restore" ? migration.restore_batch(root_path, batch_path, runtime, historical)
            : migration.read_manifest(root_path, batch_path);
    const totals = Object.fromEntries(["sessions", "messages", "message_parts", "archive_operations"].map(key => [key,
      result.agents.reduce((total, agent) => total + (agent.proof?.[key] ?? 0), 0)]));
    console.log(JSON.stringify({ status: result.status, batch_path, databases: result.agents.length, ...totals, blockers: result.blockers }));
    if (result.status === "blocked") process.exitCode = 1;
  }
} catch (error) {
  console.error(JSON.stringify({ status: "failed", reason: diagnostic(error) }));
  process.exitCode = 1;
}
