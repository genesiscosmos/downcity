/**
 * Physical ownership of Agent-isolated Power data during permanent Agent deletion.
 * The existing deletion journal freezes scope identities before any move. Each scope
 * remains under its Power in an operation-specific .runtime quarantine. Retries and
 * cleanup never rediscover active Agent data by a reusable Agent ID.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { normalize_power_id } from "../repositories/AgentRepository.js";
import { ResourceError, require_agent_id } from "./ResourceError.js";

/** One original data-directory lifetime, fixed in the deletion operation receipt. */
export interface PowerAgentDataScope {
  /** Power owning this data; also its validated directory component. */
  readonly power_id: string;
  /** Original directory device/inode/birthtime identity, independent of Agent reuse. */
  readonly incarnation: string;
}

/** Scope operations share the outer product-root lease and deletion admission gates. */
export class PowerAgentData {
  constructor(private readonly root_path: string) {}

  /** Capture data metadata only; no business content or private configuration is read. */
  async inventory(agent_id: string): Promise<PowerAgentDataScope[]> {
    require_agent_id(agent_id);
    const root = path.join(this.root_path, "powers");
    const entries = await fs.readdir(root, { withFileTypes: true }).catch((error: unknown) => { if (is_missing(error)) return []; throw error; });
    const scopes: PowerAgentDataScope[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const power_id = normalize_power_id(entry.name);
      const source = this.source(power_id, agent_id);
      const incarnation = await this.identity(source);
      if (incarnation) scopes.push({ power_id, incarnation });
    }
    return scopes;
  }

  /** Move each frozen scope before the Agent identity commit. Partial moves remain retryable. */
  async quarantine(agent_id: string, operation_id: string, scopes: readonly PowerAgentDataScope[]): Promise<void> {
    require_agent_id(agent_id);
    for (const scope of scopes) {
      const source = this.source(scope.power_id, agent_id);
      const destination = this.destination(scope.power_id, operation_id);
      const retired = await this.identity(destination);
      if (retired) {
        if (retired !== scope.incarnation || await this.identity(source)) throw new ResourceError("needs_review", "Power Agent data lifetime conflicts with its deletion receipt", 4);
        continue;
      }
      if (await this.identity(source) !== scope.incarnation) throw new ResourceError("needs_review", "Original Power Agent data directory changed", 4);
      await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
      await fs.rename(source, destination);
      await this.sync(path.dirname(source)); await this.sync(path.dirname(destination));
    }
  }

  /** Cleanup touches only the original operation's quarantines, never a current data scope. */
  async cleanup(operation_id: string, scopes: readonly PowerAgentDataScope[]): Promise<void> {
    for (const scope of scopes) {
      const destination = this.destination(scope.power_id, operation_id);
      const incarnation = await this.identity(destination);
      if (!incarnation) continue;
      if (incarnation !== scope.incarnation) throw new ResourceError("needs_review", "Quarantined Power Agent data identity changed", 4);
      await fs.rm(destination, { recursive: true, force: true });
      await this.sync(path.dirname(destination));
    }
  }

  private source(power_id: string, agent_id: string): string {
    return path.join(this.root_path, "powers", normalize_power_id(power_id), "data", "agents", agent_id);
  }
  private destination(power_id: string, operation_id: string): string {
    if (!/^[a-f0-9-]{36}$/u.test(operation_id)) throw new Error("Invalid deletion operation identity");
    return path.join(this.root_path, "powers", normalize_power_id(power_id), ".runtime", "agent-deletions", operation_id);
  }
  private async identity(filename: string): Promise<string | null> {
    const stat = await fs.lstat(filename).catch((error: unknown) => { if (is_missing(error)) return null; throw error; });
    if (!stat) return null;
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new ResourceError("needs_review", "Power Agent data must be an owned directory", 4);
    const root = await fs.realpath(this.root_path);
    if (await fs.realpath(filename) !== path.resolve(root, path.relative(this.root_path, filename))) throw new ResourceError("needs_review", "Power Agent data escapes its product root", 4);
    return `${stat.dev}:${stat.ino}:${stat.birthtimeMs}`;
  }
  private async sync(directory: string): Promise<void> {
    if (process.platform === "win32") return;
    const handle = await fs.open(directory, "r");
    try { await handle.sync(); } finally { await handle.close(); }
  }
}
function is_missing(error: unknown): boolean { return error instanceof Error && "code" in error && error.code === "ENOENT"; }
