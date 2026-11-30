/** 显式离线历史转换。完整备份、暂存核对后发布一个全局Work库；原始历史永远保留。 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync, backup } from "node:sqlite";
import { parseArgs as parse_args } from "node:util";
import { pathToFileURL as path_to_file_url } from "node:url";
import { RootLease, resolve_resource_root } from "../packages/city/bin/local/resources/RootLease.js";
import { AgentSessionFileLease } from "../packages/agent/bin/session/storage/agent-db/AgentSessionFileLease.js";
import { assert_work_schema } from "../packages/agent/bin/work/storage/WorkSchema.js";
import { WorkStore } from "../packages/agent/bin/work/storage/WorkStore.js";
import { inventory, fingerprint, open_source, walk_files } from "./lib/work-history/sources.mjs";
import { file_hash, attachment_copier } from "./lib/work-history/attachments.mjs";
import { import_history } from "./lib/work-history/import.mjs";
import { digest } from "./lib/session-v7-database.mjs";

function sync_file(filename) { const fd = fs.openSync(filename, "r"); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
function write_json(filename, value) {
  const temporary = `${filename}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 }); sync_file(temporary);
  fs.renameSync(temporary, filename); sync_file(path.dirname(filename));
}
function source_digest(root_path, sources) { return digest(sources.map(filename => [path.relative(root_path, filename), fingerprint(filename)])); }
/** 真实异步公开读入口逐分支核对数量；读取本身不恢复Agent或执行租约。 */
export async function validate_work_history(database_path, receipt) {
  const store = new WorkStore({ workspace_id: "*", database_path, readonly: true });
  let work_count = 0; let branches = 0; let messages = 0;
  const human = { kind: "human", user_id: "local" };
  try {
    for (const archived of [false, true]) {
      let cursor;
      do {
        const page = await store.page({ kind: "directory", page: { archived, limit: 200, cursor } }, human);
        for (const work of page.items) {
          work_count++;
          const snapshot = await store.snapshot(work.work_id, human);
          for (const branch of snapshot.branches) {
            branches++;
            const history = await store.page({ kind: "messages", work_id: work.work_id, branch_id: branch.branch_id, page: { limit: 1 } }, human);
            const metadata = await store.metadata(work.work_id, branch.branch_id, human);
            if (metadata.message_count !== history.total) throw new Error("work_conversion_read_count_mismatch");
            messages += history.total;
          }
        }
        cursor = page.next_cursor ?? undefined;
      } while (cursor);
    }
  } finally { await store.close(); }
  if (work_count !== receipt.work_count || branches !== receipt.branch_count || messages !== receipt.total_branch_messages) throw new Error("work_conversion_public_read_mismatch");
  return { works: work_count, branches, messages };
}
/** 发布目录使用持久marker保护；崩溃后只能显式恢复这一个已验证批次。 */
export function publish_batch(root_path, batch, receipt) {
  const marker = path.join(root_path, "works-conversion.pending");
  const target = path.join(root_path, "works");
  const stage = path.join(batch, "works");
  if (!fs.existsSync(marker)) write_json(marker, { batch, root_path, target_hash: receipt.target_hash });
  else {
    const pending = JSON.parse(fs.readFileSync(marker, "utf8"));
    if (pending.batch !== batch || pending.root_path !== root_path || pending.target_hash !== receipt.target_hash) throw new Error("work_conversion_other_batch_pending");
  }
  if (fs.existsSync(stage)) {
    if (file_hash(path.join(stage, "sessions.db")) !== receipt.target_hash) throw new Error("work_conversion_stage_changed");
    if (fs.existsSync(target)) fs.renameSync(target, path.join(batch, "previous-works"));
    fs.renameSync(stage, target); sync_file(root_path);
  }
  if (file_hash(path.join(target, "sessions.db")) !== receipt.target_hash) throw new Error("work_conversion_published_digest_mismatch");
  for (const attachment of receipt.attachments) if (file_hash(path.join(target, attachment.target)) !== attachment.sha256) throw new Error("work_conversion_published_attachment_mismatch");
  // 协调文件必须在最终canonical位置创建，不能携带暂存目录的租约身份。
  const files = AgentSessionFileLease.acquire(path.join(target, "sessions.db"), "works", false, true);
  files.release();
  receipt.status = "converted";
  write_json(path.join(batch, "receipt.json"), receipt);
  write_json(path.join(target, "conversion-receipt.json"), { batch, source_digest: receipt.source_digest, status: receipt.status });
  fs.unlinkSync(marker); sync_file(root_path);
}
/** preview也完整生成可核对副本，但不发布到root/works。apply受数据根独占租约保护。 */
export async function convert_work_history(root_input, options = {}) {
  const root_path = resolve_resource_root(root_input);
  const lease = RootLease.acquire_write(root_path);
  try {
    const marker = path.join(root_path, "works-conversion.pending");
    if (options.publish) {
      const batch = fs.realpathSync(options.publish);
      const receipt = JSON.parse(fs.readFileSync(path.join(batch, "receipt.json"), "utf8"));
      if (receipt.root_path !== root_path || receipt.status !== "verified" || fs.existsSync(marker)) throw new Error("work_conversion_verified_batch_required");
      const sources = receipt.sources.map(source => path.join(root_path, source.relative_path));
      if (source_digest(root_path, sources) !== receipt.source_digest) throw new Error("work_conversion_sources_changed");
      for (const attachment of receipt.attachments) if (file_hash(path.join(root_path, attachment.source)) !== attachment.sha256) throw new Error("work_conversion_source_attachment_changed");
      publish_batch(root_path, batch, receipt);
      return { ...receipt, batch };
    }
    if (options.resume) {
      const batch = fs.realpathSync(options.resume);
      const receipt = JSON.parse(fs.readFileSync(path.join(batch, "receipt.json"), "utf8"));
      if (receipt.root_path !== root_path || !fs.existsSync(marker)) throw new Error("work_conversion_no_matching_pending_batch");
      publish_batch(root_path, batch, receipt);
      return { ...receipt, batch };
    }
    if (fs.existsSync(marker)) throw new Error("work_conversion_pending_requires_resume");
    const previous = path.join(root_path, "works", "conversion-receipt.json");
    if (fs.existsSync(previous)) return { status: "already_converted", ...JSON.parse(fs.readFileSync(previous, "utf8")) };
    if (fs.existsSync(path.join(root_path, "works", "sessions.db"))) throw new Error("work_conversion_target_already_exists");
    const manifests = options.manifests ?? ["session-v8-20261112", "session-v9-20261114"].map(name => path.join(os.homedir(), ".downcity-migration", name, "manifest.json"));
    const input = inventory(root_path, manifests);
    const parent = options.batch_parent ?? path.join(path.dirname(root_path), ".downcity-migration");
    fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
    const batch = fs.mkdtempSync(path.join(parent, "work-history-")); fs.chmodSync(batch, 0o700);
    const stage = path.join(batch, "works"); fs.mkdirSync(stage, { mode: 0o700 });
    const receipt = { status: "preparing", root_path, batch, source_digest: input.source_digest, sources: [], sessions: 0, archived_sessions: 0, messages: 0, parts: 0, existing_works: 0, superseded_partitions: input.superseded.length, attachments: [], missing_attachments: [] };
    write_json(path.join(batch, "receipt.json"), receipt);
    const backup_paths = new Map();
    for (const filename of input.sources) {
      const relative = path.relative(root_path, filename);
      const target = path.join(batch, "backups", relative); fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      const reader = open_source(filename);
      try { await backup(reader, target); } finally { reader.close(); }
      fs.chmodSync(target, 0o600);
      const original_digest = fingerprint(filename);
      if (fingerprint(target) !== original_digest) throw new Error("work_conversion_backup_mismatch");
      receipt.sources.push({ relative_path: relative, fingerprint: original_digest, backup: path.relative(batch, target) });
      backup_paths.set(filename, target);
    }
    for (const filename of manifests.filter(filename => fs.existsSync(filename))) fs.copyFileSync(filename, path.join(batch, path.basename(path.dirname(filename)) + "-manifest.json"), fs.constants.COPYFILE_EXCL);
    const backed_input = { ...input, configuration: backup_paths.get(input.configuration), work_paths: input.work_paths.map(filename => backup_paths.get(filename)), agents: input.agents.map(agent => ({ ...agent, filename: backup_paths.get(agent.filename) })) };
    const target_path = path.join(stage, "sessions.db");
    const target = new DatabaseSync(target_path);
    try {
      target.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;");
      import_history(target, backed_input, attachment_copier(root_path, stage, receipt), receipt);
      assert_work_schema(target);
      if (target.prepare("PRAGMA integrity_check").get().integrity_check !== "ok") throw new Error("work_conversion_integrity_failed");
      receipt.total_branch_messages = Number(target.prepare("SELECT COUNT(*) n FROM branch_messages").get().n);
      const total_messages = Number(target.prepare("SELECT COUNT(*) n FROM messages").get().n);
      receipt.total_messages = total_messages;
      if (total_messages < receipt.messages + receipt.case_records) throw new Error("work_conversion_message_count_failed");
    } finally { target.close(); }
    fs.chmodSync(target_path, 0o600);
    receipt.public_read = await validate_work_history(target_path, receipt);
    if (source_digest(root_path, input.sources) !== receipt.source_digest) throw new Error("work_conversion_sources_changed");
    for (const attachment of receipt.attachments) if (file_hash(path.join(root_path, attachment.source)) !== attachment.sha256) throw new Error("work_conversion_source_attachment_changed");
    for (const filename of walk_files(stage)) sync_file(filename);
    receipt.target_hash = file_hash(target_path); receipt.status = "verified";
    write_json(path.join(batch, "receipt.json"), receipt);
    if (options.apply) publish_batch(root_path, batch, receipt);
    return { ...receipt, batch };
  } finally { lease.release(); }
}
if (process.argv[1] && import.meta.url === path_to_file_url(path.resolve(process.argv[1])).href) {
  const { values } = parse_args({ options: { root: { type: "string" }, apply: { type: "boolean", default: false }, resume: { type: "string" }, publish: { type: "string" } } });
  try {
    const result = await convert_work_history(values.root, values);
    const { sources: _sources, attachments, missing_attachments, ...summary } = result;
    console.log(JSON.stringify({ ...summary, attachments: attachments?.length, missing_attachments: missing_attachments?.length }, null, 2));
  } catch (error) { console.error(`work_history_conversion_failed: ${error instanceof Error ? error.message.split("\n")[0] : "unknown"}`); process.exitCode = 1; }
}
