/**
 * Import a local or Git origin into its sole editable Block directory. The operation
 * never merges over an existing identity, config, data or build; those belong to the owner.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fetch_block_source } from "./BlockOrigin.js";
import { has_worker_manifest, read_block_manifest, resolve_block_entry } from "./BlockManifest.js";
import { normalize_block_id } from "../repositories/AgentRepository.js";
import type { BlockOrigin } from "../types/BlockSource.js";

/** Resolve metadata before allocating the single stable identity, without executing code. */
export async function import_block_source(root_path: string, source: BlockOrigin, assert_block_id?: (block_id: string) => void): Promise<string> {
  const temporary = path.join(root_path, "blocks", `.importing-${randomUUID()}`);
  let directory = source.location;
  try {
    if (source.kind === "git") { source.revision = await fetch_block_source(source, temporary); directory = temporary; }
    if (await has_worker_manifest(directory)) throw new Error("Worker projects require preview and approval");
    const manifest = await read_block_manifest(directory);
    // Git 临时检出目录也在 blocks 下，随机目录名不能参与 Block 身份校验。
    const managed = source.kind === "local" && path.resolve(path.dirname(directory)) === path.resolve(root_path, "blocks");
    const inferred = managed ? path.basename(directory) : path.basename(source.location).replace(/\.git$/u, "").replaceAll("-", "_");
    const block_id = normalize_block_id(manifest.id ?? inferred);
    if (managed && block_id !== path.basename(directory)) throw new Error("Block manifest ID must equal its containing directory");
    assert_block_id?.(block_id);
    await resolve_block_entry(directory, manifest.main ?? "src/block.ts");
    const destination = path.join(root_path, "blocks", block_id);
    if (await fs.realpath(destination).catch(() => null) === await fs.realpath(directory)) return block_id;
    if (await fs.access(destination).then(() => true, () => false)) throw new Error(`Block ID conflict: ${block_id}`);
    const staged = `${temporary}-source`;
    try {
      await fs.cp(directory, staged, { recursive: true, filter: (filename) => ![".git", "node_modules"].includes(path.basename(filename)) && !["dist", "data", ".runtime", "config.toml"].includes(path.relative(directory, filename).split(path.sep)[0]!) });
      await fs.rename(staged, destination);
    } finally { await fs.rm(staged, { recursive: true, force: true }); }
    return block_id;
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
}
