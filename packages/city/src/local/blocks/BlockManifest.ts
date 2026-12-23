/**
 * Optional author manifest and conventional entries. The containing directory and the
 * backend instance share one identity; metadata never defines a second runtime object.
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { BlockRendererBindings } from "../../block/types/BlockRendererBinding.js";

/** Author overrides; generated state belongs to .runtime. */
export interface BlockManifest {
  /** Stable ID; when provided, must match the directory and backend instance. */
  id?: string;
  /** Human-readable publishing title. */
  title?: string;
  /** User-facing description for publishing tools. */
  description?: string;
  /** Optional Markdown path, relative to the Block root; defaults to README.md. */
  readme?: string;
  /** HTTP(S) icon URL or a root-relative image copied into the immutable build. */
  icon?: string;
  /** Publishing version, separate from immutable build generations. */
  version?: string;
  /** Backend source entry relative to the root; defaults to src/block.ts. */
  main?: string;
  /** Explicit entries and capability declarations indexed by host protocol. */
  renderers?: BlockRendererBindings;
}

/** Read an optional manifest, retaining syntax errors as original diagnostics. */
export async function read_block_manifest(directory: string): Promise<BlockManifest> {
  const text = await fs.readFile(path.join(directory, "block.json"), "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (text === null) return {};
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("block.json must be an object");
  for (const key of ["id", "title", "version", "description", "readme", "icon", "main"] as const) {
    if (key in value && (typeof (value as Record<string, unknown>)[key] !== "string" || !(value as Record<string, string>)[key]?.trim())) throw new Error(`block.json ${key} must be a nonempty string`);
  }
  return value as BlockManifest;
}

/** Resolve a file within the real source directory, including symlink validation. */
export async function resolve_block_entry(directory: string, entry: string): Promise<string> {
  const root = await fs.realpath(directory);
  const filename = await fs.realpath(path.resolve(root, entry));
  const relative = path.relative(root, filename);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error("Block entry must stay inside its directory");
  if (!(await fs.stat(filename)).isFile()) throw new Error("Block entry must be a file");
  return filename;
}

/** 即使清单损坏或是链接，也不能改走宿主自动装载路径。 */
export async function has_worker_manifest(directory: string): Promise<boolean> {
  try { await fs.lstat(path.join(directory, "block.toml")); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}
