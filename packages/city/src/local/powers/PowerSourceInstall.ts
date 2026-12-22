/**
 * Import a local or Git origin into its sole editable Power directory. The operation
 * never merges over an existing identity, config, data or build; those belong to the owner.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fetch_power_source } from "./PowerOrigin.js";
import { has_worker_manifest, read_power_manifest, resolve_power_entry } from "./PowerManifest.js";
import { normalize_power_id } from "../repositories/AgentRepository.js";
import type { PowerOrigin } from "../types/PowerSource.js";

/** Resolve metadata before allocating the single stable identity, without executing code. */
export async function import_power_source(root_path: string, source: PowerOrigin, assert_power_id?: (power_id: string) => void): Promise<string> {
  const temporary = path.join(root_path, "powers", `.importing-${randomUUID()}`);
  let directory = source.location;
  try {
    if (source.kind === "git") { source.revision = await fetch_power_source(source, temporary); directory = temporary; }
    if (await has_worker_manifest(directory)) throw new Error("Worker projects require preview and approval");
    const manifest = await read_power_manifest(directory);
    // Git 临时检出目录也在 powers 下，随机目录名不能参与 Power 身份校验。
    const managed = source.kind === "local" && path.resolve(path.dirname(directory)) === path.resolve(root_path, "powers");
    const inferred = managed ? path.basename(directory) : path.basename(source.location).replace(/\.git$/u, "").replaceAll("-", "_");
    const power_id = normalize_power_id(manifest.id ?? inferred);
    if (managed && power_id !== path.basename(directory)) throw new Error("Power manifest ID must equal its containing directory");
    assert_power_id?.(power_id);
    await resolve_power_entry(directory, manifest.main ?? "src/power.ts");
    const destination = path.join(root_path, "powers", power_id);
    if (await fs.realpath(destination).catch(() => null) === await fs.realpath(directory)) return power_id;
    if (await fs.access(destination).then(() => true, () => false)) throw new Error(`Power ID conflict: ${power_id}`);
    const staged = `${temporary}-source`;
    try {
      await fs.cp(directory, staged, { recursive: true, filter: (filename) => ![".git", "node_modules"].includes(path.basename(filename)) && !["dist", "data", ".runtime", "config.toml"].includes(path.relative(directory, filename).split(path.sep)[0]!) });
      await fs.rename(staged, destination);
    } finally { await fs.rm(staged, { recursive: true, force: true }); }
    return power_id;
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
}
