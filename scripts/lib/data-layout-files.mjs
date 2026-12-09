/** Strict file inventory for offline layout conversion; inventories contain hashes, never bodies. */
import fs from "node:fs";
import path from "node:path";
import { randomUUID as random_uuid, createHash as create_hash } from "node:crypto";

/** An existing path may only have real directories as ancestors; links never select a storage owner. */
export function assert_plain_path(filename) {
  const absolute = path.resolve(filename);
  let current = path.parse(absolute).root;
  for (const segment of absolute.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    const stat = stat_optional(current);
    if (stat?.isSymbolicLink()) throw new Error("layout_symbolic_link_refused");
  }
}

/** ENOENT alone means absent; permission and I/O errors stay visible. */
export function stat_optional(filename) {
  try { return fs.lstatSync(filename); }
  catch (error) { if (error.code === "ENOENT") return undefined; throw error; }
}

/** Stream hashes to avoid loading large ledgers or user records into process output. */
export function hash_file(filename) {
  const hash = create_hash("sha256");
  const descriptor = fs.openSync(filename, "r");
  const buffer = Buffer.alloc(128 * 1024);
  try {
    let length;
    while ((length = fs.readSync(descriptor, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, length));
  } finally { fs.closeSync(descriptor); }
  return hash.digest("hex");
}

/** 清单包含空目录；显式允许时只记录链接目标，始终拒绝 socket 等不可备份条目。 */
export function inventory(filename, { allow_links = false } = {}) {
  assert_plain_path(allow_links ? path.dirname(filename) : filename);
  const entries = [];
  function visit(current, relative) {
    const stat = fs.lstatSync(current);
    if (stat.isDirectory()) {
      entries.push({ path: relative, kind: "directory" });
      for (const name of fs.readdirSync(current).sort()) visit(path.join(current, name), relative ? `${relative}/${name}` : name);
    } else if (stat.isFile()) entries.push({ path: relative, kind: "file", size: stat.size, sha256: hash_file(current) });
    else if (allow_links && stat.isSymbolicLink()) entries.push({ path: relative, kind: "symlink", target: fs.readlinkSync(current) });
    else throw new Error("layout_non_regular_entry_refused");
  }
  visit(filename, "");
  return entries;
}

/** Compare all names, sizes and byte digests, including manifests and record versions. */
export function assert_inventory(filename, expected, options) {
  if (JSON.stringify(inventory(filename, options)) !== JSON.stringify(expected)) throw new Error("layout_inventory_mismatch");
}

/** Copy to a new private backup path, retaining exact bytes and verifying before mutation. */
export function backup_entry(source, destination, expected, options) {
  fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  fs.cpSync(source, destination, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
  for (const entry of expected) {
    const filename = path.join(destination, entry.path);
    if (entry.kind === "symlink") continue;
    fs.chmodSync(filename, entry.kind === "directory" ? 0o700 : 0o600);
    if (entry.kind === "file") {
      const descriptor = fs.openSync(filename, "r");
      try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
    }
  }
  assert_inventory(destination, expected, options);
  for (const entry of [...expected].reverse()) if (entry.kind === "directory") sync_directory(path.join(destination, entry.path));
  sync_directory(path.dirname(destination));
}

/** Atomic private receipt writes, synced before a later mutation may rely on them. */
export function write_receipt(filename, value) {
  const temporary = `${filename}.${random_uuid()}.tmp`;
  const descriptor = fs.openSync(temporary, "wx", 0o600);
  try { fs.writeFileSync(descriptor, JSON.stringify(value, null, 2) + "\n"); fs.fsyncSync(descriptor); }
  finally { fs.closeSync(descriptor); }
  fs.renameSync(temporary, filename);
  const directory = fs.openSync(path.dirname(filename), "r");
  try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
}

/** Validate the four identity values without logging them or converting timestamps. */
export function read_user(filename) {
  const user = JSON.parse(fs.readFileSync(filename, "utf8"));
  if (user.user_id !== "local" || typeof user.display_name !== "string"
    || typeof user.created_at !== "string" || !Number.isFinite(Date.parse(user.created_at))
    || typeof user.updated_at !== "string" || !Number.isFinite(Date.parse(user.updated_at))) throw new Error("layout_local_user_invalid");
  return { user_id: user.user_id, display_name: user.display_name, created_at: user.created_at, updated_at: user.updated_at };
}

/** Complete a directory entry mutation before advancing the durable migration marker. */
export function sync_directory(directory) {
  const descriptor = fs.openSync(directory, "r");
  try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
}

/** Stage recovery copies beside their final owner; interrupted copies never masquerade as a valid owner. */
export function restore_entry(source, destination, expected, options) {
  fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  const temporary = `${destination}.layout-restore-${random_uuid()}`;
  backup_entry(source, temporary, expected, options);
  fs.renameSync(temporary, destination);
  sync_directory(path.dirname(destination));
}
