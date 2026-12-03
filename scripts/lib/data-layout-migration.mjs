/** Explicit offline layout transaction: lease, verified backup, guarded mutation and recoverable receipt.
 * No runtime compatibility reader, model, connector or host is started. Original file bytes remain in backup.
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL as path_to_file_url } from "node:url";
import { randomUUID as random_uuid } from "node:crypto";
import { assert_plain_path, stat_optional, inventory, assert_inventory, backup_entry, restore_entry, sync_directory, hash_file, write_receipt, read_user } from "./data-layout-files.mjs";
import { load_layout_runtime } from "./data-layout-runtime.mjs";

const moves = [
  { source: "user/memory", destination: "powers/memory/user" },
  { source: "memory/dreaming", destination: "powers/memory/dreaming" },
  { source: "city/interaction-management", destination: "powers/messenger/interaction-management" },
];
const user_source = "user/user.json";
const pending_name = "data-layout-migration.pending";

/** Check both trees under the root lease before creating any backup or changing business state. */
function plan_layout(root, writable, root_identity) {
  if (stat_optional(path.join(root, pending_name))) throw new Error("layout_migration_pending_use_rollback");
  const selected = [];
  for (const move of moves) {
    const source = path.join(root, move.source);
    const destination = path.join(root, move.destination);
    assert_plain_path(source); assert_plain_path(destination);
    if (!stat_optional(source)) continue;
    if (!fs.lstatSync(source).isDirectory()) throw new Error("layout_source_directory_required");
    if (stat_optional(destination)) throw new Error("layout_destination_conflict");
    selected.push({ ...move, inventory: inventory(source) });
  }
  const user_path = path.join(root, user_source);
  assert_plain_path(user_path);
  const user_inventory = stat_optional(user_path) ? inventory(user_path) : undefined;
  const user = user_inventory ? read_user(user_path) : undefined;
  const database_path = path.join(root, "downcity.db");
  assert_plain_path(database_path);
  if (stat_optional(database_path)) {
    if (!writable) for (const suffix of ["-wal", "-journal"]) {
      if ((stat_optional(database_path + suffix)?.size ?? 0) > 0) throw new Error("layout_database_recovery_required");
    }
    const database = new DatabaseSync(writable ? database_path : `${path_to_file_url(database_path).href}?immutable=1`, { readOnly: true });
    try {
      if (database.prepare("PRAGMA quick_check").get().quick_check !== "ok") throw new Error("layout_database_integrity_failed");
      if (database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='local_user'").get()) {
        const rows = database.prepare("SELECT user_id, display_name, created_at, updated_at FROM local_user").all();
        if (rows.length > 1 || (rows.length && rows[0].user_id !== "local")) throw new Error("layout_local_user_conflict");
        if (user && rows.length && JSON.stringify({ ...rows[0] }) !== JSON.stringify(user)) throw new Error("layout_local_user_conflict");
      }
    } finally { database.close(); }
  }
  return { version: 1, root, root_identity, migration_id: random_uuid(), created_at: new Date().toISOString(), moves: selected,
    user_inventory, database_existed: Boolean(stat_optional(database_path)) };
}

/** Confirm retained backup and exact owner paths; never accept arbitrary receipt-controlled destinations. */
function read_backup(root, backup, root_identity) {
  const manifest = JSON.parse(fs.readFileSync(path.join(backup, "manifest.json"), "utf8"));
  if (manifest.version !== 1 || manifest.root !== root || manifest.root_identity !== root_identity || !Array.isArray(manifest.moves)) throw new Error("layout_backup_identity_mismatch");
  if (new Set(manifest.moves.map(move => move.source)).size !== manifest.moves.length) throw new Error("layout_backup_move_invalid");
  for (const move of manifest.moves) {
    if (!moves.some(known => known.source === move.source && known.destination === move.destination)) throw new Error("layout_backup_move_invalid");
    assert_inventory(path.join(backup, "files", move.source), move.inventory);
  }
  if (manifest.user_inventory) assert_inventory(path.join(backup, "files", user_source), manifest.user_inventory);
  if (manifest.database_existed && hash_file(path.join(backup, "downcity.db")) !== manifest.database_backup_sha256) throw new Error("layout_backup_database_changed");
  return manifest;
}

/** Verify record/ledger/audit bytes and identity values without logging any business contents. */
function verify_layout(root, backup, manifest) {
  for (const move of manifest.moves) {
    if (stat_optional(path.join(root, move.source))) throw new Error("layout_source_still_present");
    assert_inventory(path.join(root, move.destination), move.inventory);
  }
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
  fs.mkdirSync(backup, { recursive: true, mode: 0o700 });
  for (const move of manifest.moves) backup_entry(path.join(root, move.source), path.join(backup, "files", move.source), move.inventory);
  if (manifest.user_inventory) backup_entry(path.join(root, user_source), path.join(backup, "files", user_source), manifest.user_inventory);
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
  for (const move of manifest.moves) {
    assert_inventory(path.join(root, move.source), move.inventory);
    fs.mkdirSync(path.dirname(path.join(root, move.destination)), { recursive: true, mode: 0o700 });
    fs.renameSync(path.join(root, move.source), path.join(root, move.destination));
    sync_directory(path.dirname(path.join(root, move.source)));
    sync_directory(path.dirname(path.join(root, move.destination)));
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
    if (stat_optional(source)) assert_inventory(source, move.inventory);
    if (stat_optional(destination)) assert_inventory(destination, move.inventory);
    if (stat_optional(source) && stat_optional(destination)) throw new Error("layout_rollback_conflict");
  }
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
    else restore_entry(path.join(backup, "files", move.source), source, move.inventory);
  }
  if (manifest.user_inventory && !stat_optional(path.join(root, user_source))) {
    restore_entry(path.join(backup, "files", user_source), path.join(root, user_source), manifest.user_inventory);
  }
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
  write_receipt(path.join(backup, "rolled-back.json"), { migration_id: manifest.migration_id, at: new Date().toISOString() });
  fs.unlinkSync(pending);
  sync_directory(root);
}

/** A caller must supply an existing explicit root; no default points at the operator's live home. */
export async function migrate_data_layout({ root_path, backup_path, mode }) {
  if (!path.isAbsolute(root_path) || (backup_path && !path.isAbsolute(backup_path))) throw new Error("layout_absolute_paths_required");
  assert_plain_path(root_path);
  const root = fs.realpathSync(root_path);
  const backup = backup_path ? path.resolve(backup_path) : undefined;
  if (backup) {
    assert_plain_path(backup);
    const relative = path.relative(root, backup);
    const reverse = path.relative(backup, root);
    if (!reverse || (!reverse.startsWith(`..${path.sep}`) && reverse !== ".." && !path.isAbsolute(reverse))) throw new Error("layout_backup_must_not_contain_root");
    if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))) throw new Error("layout_backup_must_be_outside_root");
  }
  if (mode !== "plan" && !backup) throw new Error("layout_backup_required");
  const runtime = await load_layout_runtime();
  const lease = mode === "verify" ? runtime.RootLease.acquire_read(root) : runtime.RootLease.acquire_write(root);
  try {
    if (mode === "plan" || mode === "apply") {
      const manifest = plan_layout(root, mode === "apply", runtime.get_root_identity(root));
      if (mode === "apply") {
        if (!manifest.moves.length && !manifest.user_inventory) return { status: "not_required", mode };
        prepare_backup(root, backup, manifest);
        apply_layout(root, backup, manifest, runtime);
      }
      return { status: mode === "plan" ? "planned" : "verified", mode, directories: manifest.moves.map(({ source, destination }) => ({ source, destination })),
        files: manifest.moves.reduce((count, move) => count + move.inventory.filter(entry => entry.kind === "file").length, 0), user_identity: Boolean(manifest.user_inventory) };
    }
    const manifest = read_backup(root, backup, runtime.get_root_identity(root));
    if (stat_optional(path.join(backup, "rolled-back.json"))
      && !(mode === "rollback" && stat_optional(path.join(root, pending_name)))) throw new Error("layout_migration_already_rolled_back");
    if (mode === "verify") {
      if (stat_optional(path.join(root, pending_name))) throw new Error("layout_migration_pending_use_rollback");
      verify_layout(root, backup, manifest);
    } else if (mode === "rollback") rollback_layout(root, backup, manifest);
    else throw new Error("layout_mode_invalid");
    return { status: mode === "verify" ? "verified" : "rolled_back", mode, migration_id: manifest.migration_id };
  } finally { lease.release(); }
}
