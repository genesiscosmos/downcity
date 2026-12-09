#!/usr/bin/env node
/** Explicit local data-owner migration. Output contains counts, paths and receipts only, never bodies. */
import { parseArgs as parse_args } from "node:util";
import { migrate_data_layout } from "./lib/data-layout-migration.mjs";

const { values } = parse_args({ options: {
  root: { type: "string" }, backup: { type: "string" }, receipt: { type: "string" }, "no-backup": { type: "boolean" }, mode: { type: "string", default: "plan" }, help: { type: "boolean" },
}, strict: true });
if (values.help) {
  console.log("node scripts/migrate-data-layout.mjs --root /absolute/data-root --mode plan|apply|verify|rollback [--backup /absolute/new-backup | --no-backup --receipt /absolute/new-receipt]");
} else {
  try {
    if (!values.root || !["plan", "apply", "verify", "rollback"].includes(values.mode)) throw new Error("layout_explicit_root_and_valid_mode_required");
    const result = await migrate_data_layout({ root_path: values.root, backup_path: values.backup, receipt_path: values.receipt, no_backup: values["no-backup"], mode: values.mode });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    // 原始异常可能包含用户文件名或 JSON 片段；只报告固定错误码。
    const message = typeof error?.message === "string" && /^(layout_[a-z_]+|offline_[a-z_]+)$/u.test(error.message) ? error.message : "layout_operation_failed";
    console.error(JSON.stringify({ status: "failed", code: error?.code ?? message }));
    process.exitCode = 1;
  }
}
