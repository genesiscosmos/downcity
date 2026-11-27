/** 本地 Workspace 配置仓储。 */

import crypto from "node:crypto";
import { ResourceError } from "../resources/ResourceError.js";
import path from "node:path";
import { normalize_ssh_host, normalize_remote_root } from "@downcity/workspace-ssh";
import type { LocalDatabase } from "@/local/database/LocalDatabase.js";
import type { LocalWorkspaceConfig } from "@/local/types/LocalConfig.js";
import type { LocalWorkspaceSshAuthorization } from "../types/WorkspaceSsh.js";
import { parse_workspace_ssh_authorization } from "../runtime/WorkspaceSshConfig.js";

/** Workspace 数据库行。 */
interface WorkspaceRow {
  /** Workspace ID。 */
  workspace_id: string;
  /** Workspace 路径。 */
  workspace_path: string;
  /** 明文 JSON 配置。 */
  config_json: string;
  /** 创建时间。 */
  created_at: string;
  /** 更新时间。 */
  updated_at: string;
}

/** 管理 Workspace 配置和路径唯一性。 */
export class WorkspaceRepository {
  constructor(private readonly database: LocalDatabase) {}

  /** 创建或读取同一路径 Workspace。 */
  ensure(input: {
    /** 可选稳定 ID。 */
    workspace_id?: string;
    /** 本地目录。 */
    workspace_path: string;
    /** SSH 来源；省略时登记本地目录。 */
    source?: LocalWorkspaceConfig["source"];
    /** 可选展示名称。 */
    name?: string;
  }): LocalWorkspaceConfig {
    const source = input.source ? { kind: "ssh" as const, host: normalize_ssh_host(input.source.host) } : undefined;
    if (!String(input.workspace_path || "").trim()) throw new Error("workspace_path is required");
    const workspace_path = source ? normalize_remote_root(input.workspace_path) : path.resolve(input.workspace_path);
    const identity = source ? `ssh:${JSON.stringify([source.host, workspace_path])}` : workspace_path;
    if (!workspace_path) throw new Error("workspace_path is required");
    const existing = this.list().find((item) => item.workspace_path === workspace_path && item.source?.host === source?.host);
    if (existing) return existing;
    const workspace_id = input.workspace_id
      ? normalize_workspace_id(input.workspace_id)
      : `workspace_${crypto.randomUUID().replaceAll("-", "")}`;
    const current_time = new Date().toISOString();
    const config: LocalWorkspaceConfig = {
      workspace_id,
      workspace_path,
      ...(source ? { source } : {}),
      name: String(input.name || "").trim() || path.basename(workspace_path) || workspace_id,
      created_at: current_time,
      updated_at: current_time,
    };
    this.database.prepare(`
      INSERT INTO workspaces (
        workspace_id, workspace_path, config_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?);
    `).run(
      workspace_id,
      identity,
      JSON.stringify(config),
      current_time,
      current_time,
    );
    return config;
  }

  /** 更新 Workspace 自身的用户可见信息。 */
  update_name(workspace_id_input: string, name_input: string): LocalWorkspaceConfig {
    const current = this.get(workspace_id_input);
    if (!current) throw new Error(`Workspace not found: ${workspace_id_input}`);
    const name = String(name_input || "").trim();
    if (!name) throw new Error("name is required");
    const updated_at = new Date().toISOString();
    const config: LocalWorkspaceConfig = {
      ...current,
      name,
      updated_at,
    };
    this.database.prepare(`
      UPDATE workspaces SET config_json = ?, updated_at = ? WHERE workspace_id = ?;
    `).run(JSON.stringify(config), updated_at, current.workspace_id);
    return config;
  }

  /** 保存宿主授权或撤销记录；调用方必须先完成运行实例停用，不可直接用于 UI 乐观更新。 */
  update_ssh(workspace_id_input: string, authorization: LocalWorkspaceSshAuthorization | null): LocalWorkspaceConfig {
    const current = this.get(workspace_id_input);
    if (!current) throw new Error(`Workspace not found: ${workspace_id_input}`);
    if (current.source?.kind === "ssh") throw new Error("Remote SSH connection is separate from local SSH authorization");
    const { ssh: _previous, ...rest } = current;
    const config: LocalWorkspaceConfig = {
      ...rest,
      ...(authorization ? { ssh: parse_workspace_ssh_authorization(authorization) } : {}),
      updated_at: new Date().toISOString(),
    };
    this.database.prepare(`
      UPDATE workspaces SET config_json = ?, updated_at = ? WHERE workspace_id = ?;
    `).run(JSON.stringify(config), config.updated_at, current.workspace_id);
    return config;
  }

  /** 列出全部 Workspace。 */
  list(): LocalWorkspaceConfig[] {
    const rows = this.database.prepare(`
      SELECT workspace_id, workspace_path, config_json, created_at, updated_at
      FROM workspaces ORDER BY workspace_id ASC;
    `).all() as unknown as WorkspaceRow[];
    return rows.map((row) => this.decode(row));
  }

  /** 按 ID 读取 Workspace。 */
  get(workspace_id_input: string): LocalWorkspaceConfig | null {
    const workspace_id = normalize_workspace_id(workspace_id_input);
    const row = this.database.prepare(`
      SELECT workspace_id, workspace_path, config_json, created_at, updated_at
      FROM workspaces WHERE workspace_id = ? LIMIT 1;
    `).get(workspace_id) as WorkspaceRow | undefined;
    return row ? this.decode(row) : null;
  }

  /** 按绝对路径读取 Workspace。 */
  get_by_path(workspace_path_input: string): LocalWorkspaceConfig | null {
    const workspace_path = path.resolve(String(workspace_path_input || "").trim());
    const row = this.database.prepare(`
      SELECT workspace_id, workspace_path, config_json, created_at, updated_at
      FROM workspaces WHERE workspace_path = ? LIMIT 1;
    `).get(workspace_path) as WorkspaceRow | undefined;
    return row ? this.decode(row) : null;
  }

  /** Case 是持久强引用；包括已归档空间，首次不提供级联删除。 */
  case_references(workspace_id: string): Record<string, unknown>[] {
    if (!this.database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'case_sessions'").get()) return [];
    return this.database.prepare("SELECT session_id, workspace_id FROM case_sessions WHERE workspace_id = ?").all(workspace_id);
  }

  /** 从 Registry 移除 Workspace；不会删除磁盘目录，有 Case 时明确拒绝。 */
  remove(workspace_id_input: string): boolean {
    const workspace_id = normalize_workspace_id(workspace_id_input);
    const references = this.case_references(workspace_id);
    if (references.length) throw new ResourceError("dependency_conflict", "Workspace is referenced by persistent Cases", 4, false, { cases: references });
    return this.database.prepare("DELETE FROM workspaces WHERE workspace_id = ?;").run(workspace_id).changes > 0;
  }

  /** 读取 Workspace 明文 JSON 数据库行。 */
  private decode(row: WorkspaceRow): LocalWorkspaceConfig {
    const raw = JSON.parse(row.config_json) as Record<string, unknown>;
    return {
      workspace_id: row.workspace_id,
      workspace_path: raw.source ? normalize_remote_root(String(raw.workspace_path)) : path.resolve(row.workspace_path),
      ...(raw.source ? { source: { kind: "ssh" as const, host: normalize_ssh_host((raw.source as { host: string }).host) } } : {}),
      name: String(raw.name || "").trim() || path.basename(row.workspace_path),
      ...(raw.ssh === undefined ? {} : { ssh: parse_workspace_ssh_authorization(raw.ssh) }),
      created_at: String(raw.created_at || row.created_at),
      updated_at: String(raw.updated_at || row.updated_at),
    };
  }
}

/** 规范化 Workspace ID。 */
export function normalize_workspace_id(input: string): string {
  const workspace_id = String(input || "").trim().toLowerCase();
  // 主会话 Workspace 使用 agent-main:<agent_id> 格式，因此允许冒号作为分隔符。
  if (!/^[a-z0-9][a-z0-9_:-]*$/u.test(workspace_id)) {
    throw new Error(`Invalid workspace_id: ${input}`);
  }
  return workspace_id;
}
