/** 离线布局事务：租约、可选完整备份、原子移动和持久化回执。
 * 无备份模式仅允许目录归属调整；回滚依赖移动后的原始文件，不恢复已删除或修改的数据。
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL as path_to_file_url } from "node:url";
import { randomUUID as random_uuid } from "node:crypto";
import { assert_plain_path, stat_optional, inventory, assert_inventory, restore_entry, sync_directory, hash_file, write_receipt, read_user } from "./data-layout-files.mjs";
import { load_layout_runtime } from "./data-layout-runtime.mjs";
import { plan_data_moves, valid_layout_move, valid_layout_container, assert_offline_writers } from "./data-layout-plan.mjs";
import { backup_data_root, verify_root_backup } from "./data-layout-backup.mjs";

const user_source = "user/user.json";
const pending_name = "data-layout-migration.pending";
const move_inventory_options = { allow_links: true };

/** Check both trees under the root lease before creating any backup or changing business state. */
function plan_layout(root, root_identity) {
  if (stat_optional(path.join(root, pending_name))) throw new Error("layout_migration_pending_use_rollback");
  const planned = plan_data_moves(root);
  const user_path = path.join(root, user_source);
  assert_plain_path(user_path);
  const user_inventory = stat_optional(user_path) ? inventory(user_path) : undefined;
  const user = user_inventory ? read_user(user_path) : undefined;
  const database_path = path.join(root, "downcity.db");
  assert_plain_path(database_path);
  if (stat_optional(database_path)) {
    // 只读连接读取尚未 checkpoint 的已提交 WAL，不能用 immutable 忽略这些事务。
    const database = new DatabaseSync(database_path, { readOnly: true });
    try {
      if (database.prepare("PRAGMA quick_check").get().quick_check !== "ok") throw new Error("layout_database_integrity_failed");
      if (database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='local_user'").get()) {
        const rows = database.prepare("SELECT user_id, display_name, created_at, updated_at FROM local_user").all();
        if (rows.length > 1 || (rows.length && rows[0].user_id !== "local")) throw new Error("layout_local_user_conflict");
        if (user && rows.length && JSON.stringify({ ...rows[0] }) !== JSON.stringify(user)) throw new Error("layout_local_user_conflict");
      }
    } finally { database.close(); }
  }
  return { version: 2, root, root_identity, migration_id: random_uuid(), created_at: new Date().toISOString(), ...planned,
    user_inventory, database_existed: Boolean(stat_optional(database_path)) };
}

/** Confirm retained backup and exact owner paths; never accept arbitrary receipt-controlled destinations. */
function read_backup(root, backup, root_identity) {
  const manifest = JSON.parse(fs.readFileSync(path.join(backup, "manifest.json"), "utf8"));
  if (manifest.version !== 2 || manifest.root !== root || manifest.root_identity !== root_identity || !Array.isArray(manifest.moves)
    || !Array.isArray(manifest.empty_sources) || !Array.isArray(manifest.containers)) throw new Error("layout_backup_identity_mismatch");
  const sources = [...manifest.moves, ...manifest.empty_sources];
  if (new Set(sources.map(move => move.source)).size !== sources.length || new Set(manifest.moves.map(move => move.destination)).size !== manifest.moves.length) throw new Error("layout_backup_move_invalid");
  for (const move of sources) {
    if (!valid_layout_move(move)) throw new Error("layout_backup_move_invalid");
    if (manifest.backup_mode !== "none") assert_inventory(path.join(backup, "files", move.source), move.inventory, move_inventory_options);
  }
  if (manifest.empty_sources.some(move => move.inventory.length !== 1 || move.inventory[0].kind !== "directory") || !manifest.containers.every(valid_layout_container)) throw new Error("layout_backup_move_invalid");
  if (manifest.backup_mode === "none") {
    if (manifest.user_inventory || manifest.root_backup || manifest.database_backup_sha256) throw new Error("layout_backup_move_invalid");
    return manifest;
  }
  verify_root_backup(backup, manifest.root_backup);
  if (manifest.user_inventory) assert_inventory(path.join(backup, "files", user_source), manifest.user_inventory);
  if (manifest.database_existed && hash_file(path.join(backup, "downcity.db")) !== manifest.database_backup_sha256) throw new Error("layout_backup_database_changed");
  return manifest;
}

/** Verify record/ledger/audit bytes and identity values without logging any business contents. */
function verify_layout(root, backup, manifest) {
  for (const move of manifest.moves) {
    if (stat_optional(path.join(root, move.source))) throw new Error("layout_source_still_present");
    assert_inventory(path.join(root, move.destination), move.inventory, move_inventory_options);
  }
  for (const move of manifest.empty_sources) if (stat_optional(path.join(root, move.source))) throw new Error("layout_source_still_present");
  for (const entry of manifest.containers) if (stat_optional(path.join(root, entry))) throw new Error("layout_source_still_present");
  if (manifest.user_inventory) {
    if (stat_optional(path.join(root, user_source))) throw new Error("layout_user_source_still_present");
    const expected = read_user(path.join(backup, "files", user_source));
    const database_path = path.join(root, "downcity.db");
    for (const suffix of ["-wal", "-journal"]) if ((stat_optional(database_path + suffix)?.size ?? 0) > 0) throw new Error("layout_database_recovery_required");
    const database = new DatabaseSync(`${path_to_file_url(database_path).href}?immutable=1`, { readOnly: true });
    try {
      const row = database.prepare("SELECT user_id, display_name, created_at, updated_at FROM local_user WHERE user_id='local'").get();
      if (!row || JSON.stringify({ ...row }) !== JSON.stringify(expected)) throw new Error("layout_user_verification_failed");
    } finally { database.close(); }
  }
}

/** Publish a consistent DB snapshot and byte inventories before the pending marker permits mutation. */
function prepare_backup(root, backup, manifest) {
  if (stat_optional(backup)) throw new Error("layout_backup_must_be_new");
  // 身份迁移会写数据库；无备份模式只执行可逆的路径移动，不隐式取消恢复要求。
  if (manifest.backup_mode === "none" && manifest.user_inventory) throw new Error("layout_identity_migration_requires_backup");
  fs.mkdirSync(backup, { recursive: true, mode: 0o700 });
  if (manifest.backup_mode === "none") {
    write_receipt(path.join(backup, "manifest.json"), manifest);
    return;
  }
  manifest.root_backup = backup_data_root(root, backup);
  // 业务数据库的可恢复快照包含 WAL 已提交事务；原始数据库和 sidecar 字节另存于完整备份。
  if (manifest.database_existed) {
    const database = new DatabaseSync(path.join(root, "downcity.db"));
    try {
      database.prepare("VACUUM INTO ?").run(path.join(backup, "downcity.db"));
      fs.chmodSync(path.join(backup, "downcity.db"), 0o600);
    } finally { database.close(); }
    manifest.database_backup_sha256 = hash_file(path.join(backup, "downcity.db"));
  }
  write_receipt(path.join(backup, "manifest.json"), manifest);
}

/** Apply only exact relocations and a single identity row insertion; all interruption paths stay gated. */
function apply_layout(root, backup, manifest, runtime) {
  const pending = path.join(root, pending_name);
  write_receipt(pending, { migration_id: manifest.migration_id, backup });
  for (const move of manifest.empty_sources) {
    assert_inventory(path.join(root, move.source), move.inventory, move_inventory_options);
    fs.rmdirSync(path.join(root, move.source));
    sync_directory(path.dirname(path.join(root, move.source)));
  }
  for (const move of manifest.moves) {
    assert_inventory(path.join(root, move.source), move.inventory, move_inventory_options);
    fs.mkdirSync(path.dirname(path.join(root, move.destination)), { recursive: true, mode: 0o700 });
    fs.renameSync(path.join(root, move.source), path.join(root, move.destination));
    sync_directory(path.dirname(path.join(root, move.source)));
    sync_directory(path.dirname(path.join(root, move.destination)));
  }
  for (const entry of manifest.containers) {
    fs.rmdirSync(path.join(root, entry));
    sync_directory(path.dirname(path.join(root, entry)));
  }
  if (manifest.user_inventory) {
    const user = read_user(path.join(backup, "files", user_source));
    const database = new runtime.LocalDatabase({ filename: path.join(root, "downcity.db") });
    try {
      runtime.ensure_local_schema(database);
      database.transaction(() => {
        database.prepare("INSERT OR IGNORE INTO local_user (user_id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?)")
          .run(user.user_id, user.display_name, user.created_at, user.updated_at);
        const saved = database.prepare("SELECT user_id, display_name, created_at, updated_at FROM local_user WHERE user_id='local'").get();
        if (JSON.stringify(saved) !== JSON.stringify(user)) throw new Error("layout_user_conflict");
      });
      database.execute_script("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally { database.close(); }
    assert_inventory(path.join(root, user_source), manifest.user_inventory);
    fs.unlinkSync(path.join(root, user_source));
    sync_directory(path.dirname(path.join(root, user_source)));
  }
  verify_layout(root, backup, manifest);
  const database_path = path.join(root, "downcity.db");
  const completion = { migration_id: manifest.migration_id, completed_at: new Date().toISOString(),
    database_after_sha256: stat_optional(database_path) ? hash_file(database_path) : null };
  write_receipt(path.join(backup, "completed.json"), completion);
  fs.unlinkSync(pending);
  sync_directory(root);
  // 门禁本身也拒绝 pending；独占租约内撤下标记后核验，失败立即重新封闭数据根。
  try { runtime.assert_shared_data_layout(root, "powers"); }
  catch (error) { write_receipt(pending, { migration_id: manifest.migration_id, backup }); throw error; }
  // Only empty namespace containers are removed; unrelated contents are retained for operator review.
  for (const name of ["user", "memory", "city"]) {
    const directory = path.join(root, name);
    if (stat_optional(directory)?.isDirectory() && fs.readdirSync(directory).length === 0) fs.rmdirSync(directory);
  }
}

/** Restore only an unchanged conversion or its guarded interruption; never overwrite later user edits. */
function rollback_layout(root, backup, manifest) {
  const pending = path.join(root, pending_name);
  const marker = stat_optional(pending) ? JSON.parse(fs.readFileSync(pending, "utf8")) : undefined;
  const completed_path = path.join(backup, "completed.json");
  const completed = stat_optional(completed_path) ? JSON.parse(fs.readFileSync(completed_path, "utf8")) : undefined;
  if (marker && (marker.migration_id !== manifest.migration_id || marker.backup !== backup)) throw new Error("layout_pending_identity_mismatch");
  if (!marker && !completed) throw new Error("layout_no_applied_migration");
  const database_path = path.join(root, "downcity.db");
  if (!marker) {
    for (const suffix of ["-wal", "-journal"]) if ((stat_optional(database_path + suffix)?.size ?? 0) > 0) throw new Error("layout_database_changed_after_migration");
    if ((stat_optional(database_path) ? hash_file(database_path) : null) !== completed.database_after_sha256) throw new Error("layout_database_changed_after_migration");
  }
  for (const move of manifest.moves) {
    const source = path.join(root, move.source), destination = path.join(root, move.destination);
    assert_plain_path(source); assert_plain_path(destination);
    if (!marker && !stat_optional(destination)) throw new Error("layout_data_changed_after_migration");
    if (stat_optional(source)) assert_inventory(source, move.inventory, move_inventory_options);
    if (stat_optional(destination)) assert_inventory(destination, move.inventory, move_inventory_options);
    if (stat_optional(source) && stat_optional(destination)) throw new Error("layout_rollback_conflict");
    if (manifest.backup_mode === "none" && !stat_optional(source) && !stat_optional(destination)) throw new Error("layout_data_changed_after_migration");
  }
  for (const move of manifest.empty_sources) {
    const source = path.join(root, move.source);
    assert_plain_path(source);
    if (stat_optional(source)) assert_inventory(source, move.inventory);
  }
  for (const entry of manifest.containers) assert_plain_path(path.join(root, entry));
  if (stat_optional(path.join(root, user_source))) {
    if (!manifest.user_inventory) throw new Error("layout_rollback_user_conflict");
    assert_inventory(path.join(root, user_source), manifest.user_inventory);
  }
  write_receipt(pending, { migration_id: manifest.migration_id, backup });
  for (const move of manifest.moves) {
    const source = path.join(root, move.source), destination = path.join(root, move.destination);
    if (stat_optional(source)) continue;
    fs.mkdirSync(path.dirname(source), { recursive: true, mode: 0o700 });
    if (stat_optional(destination)) {
      fs.renameSync(destination, source);
      sync_directory(path.dirname(destination));
      sync_directory(path.dirname(source));
    }
    else restore_entry(path.join(backup, "files", move.source), source, move.inventory, move_inventory_options);
  }
  for (const move of manifest.empty_sources) if (!stat_optional(path.join(root, move.source))) {
    if (manifest.backup_mode === "none") fs.mkdirSync(path.join(root, move.source), { recursive: true, mode: 0o700 });
    else restore_entry(path.join(backup, "files", move.source), path.join(root, move.source), move.inventory);
  }
  for (const entry of manifest.containers) fs.mkdirSync(path.join(root, entry), { recursive: true, mode: 0o700 });
  if (manifest.user_inventory && !stat_optional(path.join(root, user_source))) {
    restore_entry(path.join(backup, "files", user_source), path.join(root, user_source), manifest.user_inventory);
  }
  if (manifest.backup_mode !== "none") {
    for (const suffix of ["-wal", "-shm", "-journal"]) if (stat_optional(database_path + suffix)) fs.unlinkSync(database_path + suffix);
    if (manifest.database_existed) {
      const restored = `${database_path}.layout-restore-${random_uuid()}`;
      fs.copyFileSync(path.join(backup, "downcity.db"), restored, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(restored, 0o600);
      const descriptor = fs.openSync(restored, "r");
      try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
      fs.renameSync(restored, database_path);
      sync_directory(root);
    } else if (stat_optional(database_path)) fs.unlinkSync(database_path);
  }
  write_receipt(path.join(backup, "rolled-back.json"), { migration_id: manifest.migration_id, at: new Date().toISOString() });
  fs.unlinkSync(pending);
  sync_directory(root);
}

/** A caller must supply an existing explicit root; no default points at the operator's live home. */
export async function migrate_data_layout({ root_path, backup_path, receipt_path, no_backup = false, mode }) {
  if (!["plan", "apply", "verify", "rollback"].includes(mode)) throw new Error("layout_mode_invalid");
  if ((no_backup && (backup_path || !receipt_path)) || (!no_backup && receipt_path)) throw new Error("layout_explicit_backup_mode_required");
  if (!path.isAbsolute(root_path) || (backup_path && !path.isAbsolute(backup_path)) || (receipt_path && !path.isAbsolute(receipt_path))) throw new Error("layout_absolute_paths_required");
  assert_plain_path(root_path);
  const root = fs.realpathSync(root_path);
  const record_path = no_backup ? receipt_path : backup_path;
  const backup = record_path ? path.resolve(record_path) : undefined;
  if (backup) {
    assert_plain_path(backup);
    const relative = path.relative(root, backup);
    const reverse = path.relative(backup, root);
    if (!reverse || (!reverse.startsWith(`..${path.sep}`) && reverse !== ".." && !path.isAbsolute(reverse))) throw new Error("layout_backup_must_not_contain_root");
    if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))) throw new Error("layout_backup_must_be_outside_root");
  }
  if (mode !== "plan" && !backup) throw new Error("layout_backup_required");
  assert_offline_writers(root);
  const runtime = await load_layout_runtime();
  const lease = mode === "verify" ? runtime.RootLease.acquire_read(root) : runtime.RootLease.acquire_write(root);
  try {
    assert_offline_writers(root);
    if (mode === "plan" || mode === "apply") {
      const manifest = plan_layout(root, runtime.get_root_identity(root));
      manifest.backup_mode = no_backup ? "none" : "full";
      if (mode === "apply") {
        if (!manifest.moves.length && !manifest.empty_sources.length && !manifest.containers.length && !manifest.user_inventory) {
          runtime.assert_shared_data_layout(root, "powers");
          return { status: "not_required", mode };
        }
        prepare_backup(root, backup, manifest);
        apply_layout(root, backup, manifest, runtime);
      }
      return { status: mode === "plan" ? "planned" : "verified", mode, root, ...(no_backup ? { receipt: backup } : { backup }), migration_id: manifest.migration_id, moves: manifest.moves.map(({ source, destination }) => ({ source, destination })),
        empty_directories: manifest.empty_sources.map(move => move.source), containers: manifest.containers,
        files: manifest.moves.reduce((count, move) => count + move.inventory.filter(entry => entry.kind === "file").length, 0), user_identity: Boolean(manifest.user_inventory), backup_mode: manifest.backup_mode, backup_excludes: no_backup ? [] : ["runtimes"] };
    }
    const manifest = read_backup(root, backup, runtime.get_root_identity(root));
    if ((manifest.backup_mode === "none") !== no_backup) throw new Error("layout_explicit_backup_mode_required");
    if (stat_optional(path.join(backup, "rolled-back.json"))
      && !(mode === "rollback" && stat_optional(path.join(root, pending_name)))) throw new Error("layout_migration_already_rolled_back");
    if (mode === "verify") {
      if (stat_optional(path.join(root, pending_name))) throw new Error("layout_migration_pending_use_rollback");
      verify_layout(root, backup, manifest);
      runtime.assert_shared_data_layout(root, "powers");
    } else if (mode === "rollback") rollback_layout(root, backup, manifest);
    else throw new Error("layout_mode_invalid");
    return { status: mode === "verify" ? "verified" : "rolled_back", mode, migration_id: manifest.migration_id };
  } finally { lease.release(); }
}
