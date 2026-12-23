/**
 * Explicit origin updates preserve editable-source ownership. Unbuilt local edits cause
 * a conflict. New files are staged, the previous source is retained during preparation,
 * and a failed build/switch restores it. Config, data and immutable builds never move.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { BlockSourceRecord } from "../types/BlockSource.js";
import { fetch_block_source } from "./BlockOrigin.js";
import { read_block_source_files } from "./BlockSourceCompiler.js";
import { read_block_manifest } from "./BlockManifest.js";

/** Update only author-owned files while the manager owns the Block operation gate. */
export async function with_block_source_update(root_path: string, record: BlockSourceRecord, prepare: () => Promise<void>): Promise<void> {
  const root = path.join(root_path, "blocks", record.block_id);
  if (record.source.kind === "local" && await fs.realpath(record.source.location) === await fs.realpath(root)) { await prepare(); return; }
  const current = await read_block_source_files(root);
  if (record.target_snapshot) {
    const previous = await read_block_source_files(path.join(root, "dist", record.target_snapshot.snapshot_id, "source"));
    const previous_names = [...previous.keys()].filter((name) => !["package-lock.json", "pnpm-lock.yaml"].includes(name) || current.has(name));
    if (current.size !== previous_names.length || [...current].some(([name, contents]) => !contents.equals(previous.get(name) ?? Buffer.alloc(0)))) throw new Error("Block source has unbuilt local changes; reload or preserve them before updating from its origin");
  }
  const staging = path.join(root, ".runtime", `updating-${randomUUID()}`);
  const next = path.join(staging, "next");
  const backup = path.join(staging, "previous");
  const previous_revision = record.source.revision;
  const moved: string[] = [];
  const installed: string[] = [];
  let remove_staging = true;
  try {
    let origin = record.source.location;
    if (record.source.kind === "git") { origin = path.join(staging, "checkout"); record.source.revision = await fetch_block_source(record.source, origin); }
    const manifest = await read_block_manifest(origin);
    if (manifest.id && manifest.id !== record.block_id) throw new Error("Updated Block manifest changes its stable identity");
    const incoming = await read_block_source_files(origin);
    await fs.mkdir(next, { recursive: true }); await fs.mkdir(backup, { recursive: true });
    for (const [relative, contents] of incoming) {
      const filename = path.join(next, relative);
      await fs.mkdir(path.dirname(filename), { recursive: true }); await fs.writeFile(filename, contents);
    }
    const rechecked = await read_block_source_files(root);
    if (rechecked.size !== current.size || [...current].some(([name, contents]) => !contents.equals(rechecked.get(name) ?? Buffer.alloc(0)))) throw new Error("Block source changed while updating; retry after preserving the edit");
    for (const name of new Set([...current.keys()].map((name) => name.split(path.sep)[0]!))) {
      await fs.rename(path.join(root, name), path.join(backup, name)); moved.push(name);
    }
    for (const name of await fs.readdir(next)) { await fs.rename(path.join(next, name), path.join(root, name)); installed.push(name); }
    await prepare();
  } catch (error) {
    record.source.revision = previous_revision;
    try {
      for (const name of installed) await fs.rm(path.join(root, name), { recursive: true, force: true });
      for (const name of moved) await fs.rename(path.join(backup, name), path.join(root, name));
    } catch (recovery_error) {
      remove_staging = false;
      throw new AggregateError([error, recovery_error], `Block source recovery failed; original files retained at ${backup}`);
    }
    throw error;
  } finally { if (remove_staging) await fs.rm(staging, { recursive: true, force: true }); }
}
