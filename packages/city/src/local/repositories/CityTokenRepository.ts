/**
 * City Token 唯一持久化与授权规则，CLI/Desktop 可共用。
 * 摘要查询不含哈希，明文只在签发时返回；请求执行时重新读取有效授权范围。
 */
import { agent_main_workspace_owner } from "../../workspace/WorkspaceIdentity.js";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { z } from 'zod';
import { scope_name } from '../../city/rpc/Resources.js';
import type { CityTokenGrants } from '../types/CityToken.js';
import type { LocalDatabase } from "../database/LocalDatabase.js";
import { city_token_permissions, type CityTokenPermission } from "../types/CityToken.js";
import type { CityTokenConfig, CityTokenRow, CityTokenSummary, IssuedCityToken } from "../types/CityToken.js";

/** 读写共用严格结构；项目是否仍登记在授权使用时单独判断。 */
const grants_schema = z.strictObject({
  workspaces: z.array(z.string().regex(/^[^\s\0]+$/).refine(id => agent_main_workspace_owner(id) === undefined)),
  records: z.array(scope_name),
  records_write: z.array(scope_name).optional(),
  files: z.array(z.string().regex(/^[a-z0-9][a-z0-9_:-]*$/).refine(id => agent_main_workspace_owner(id) === undefined)).optional(),
  actions: z.array(z.strictObject({ block: z.string().regex(/^[a-zA-Z0-9_.-]{1,128}$/), action: z.string().regex(/^[a-zA-Z0-9_.-]{1,128}$/) })).optional(),
});

/** 在外部连接拥有的 SQLite 上管理 City 凭据。 */
export class CityTokenRepository {
  constructor(private readonly database: LocalDatabase) {}

  /** 只返回可展示摘要。 */
  list(): CityTokenSummary[] {
    return (this.database.prepare("SELECT * FROM city_tokens ORDER BY created_at DESC").all() as unknown as CityTokenRow[]).map(decode_summary);
  }

  /** 获取可展示配置，用于交互式编辑。 */
  get(token_id: string): CityTokenSummary {
    const row = this.database.prepare("SELECT * FROM city_tokens WHERE token_id = ?").get(token_id) as unknown as CityTokenRow | undefined;
    if (!row) throw new Error("City Token not found");
    return decode_summary(row);
  }

  private registered(workspace_id: string): boolean {
    return !!this.database.prepare('SELECT 1 FROM workspaces WHERE workspace_id = ?').get(workspace_id);
  }

  /** 只校验显式提交的授权，省略时由 SQL 保留当前值。 */
  private encode_grants(input: CityTokenGrants): string {
    const grants = grants_schema.parse(input);
    for (const id of [...grants.workspaces, ...grants.files ?? []]) {
      if (!this.registered(id)) throw new Error(`Workspace not registered: ${id}`);
    }
    return JSON.stringify({ ...grants, workspaces: [...new Set(grants.workspaces)], records: [...new Set(grants.records)] });
  }

  /** 签发后只返回一次随机明文，其他 API 无法恢复。 */
  create(input: CityTokenConfig): IssuedCityToken {
    const config = normalize_config(input);
    const token = `dc_city_${randomBytes(32).toString("base64url")}`;
    const now = new Date().toISOString();
    const token_id = randomUUID();
    this.database.prepare(`INSERT INTO city_tokens
      (token_id, name, all_agents, agent_ids_json, permissions_json, grants_json, token_hash, expires_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(token_id, config.name, Number(config.all_agents), JSON.stringify(config.agent_ids), JSON.stringify(config.permissions),
        this.encode_grants(input.grants === undefined ? { workspaces: [], records: [] } : input.grants), hash_token(token), config.expires_at, now, now);
    return { ...this.get(token_id), token };
  }

  /** 修改授权不会轮换明文；执行中的请求通过重新授权感知变更。 */
  update(token_id: string, input: CityTokenConfig): CityTokenSummary {
    const current = this.get(token_id);
    const config = normalize_config(input, current.permissions);
    this.database.prepare("UPDATE city_tokens SET name = ?, all_agents = ?, agent_ids_json = ?, permissions_json = ?, grants_json = COALESCE(?, grants_json), expires_at = ?, updated_at = ? WHERE token_id = ?")
      .run(config.name, Number(config.all_agents), JSON.stringify(config.agent_ids), JSON.stringify(config.permissions),
        input.grants === undefined ? null : this.encode_grants(input.grants), config.expires_at, new Date().toISOString(), token_id);
    return this.get(token_id);
  }

  /** 原子替换同一授权的密钥，保留名称、范围、有效期与使用记录；过期授权须先编辑。 */
  regenerate(token_id: string): IssuedCityToken {
    return this.database.transaction(() => {
      const summary = this.get(token_id);
      if (summary.expires_at && Date.parse(summary.expires_at) <= Date.now()) {
        throw new Error("Update the expiry before regenerating this City Code");
      }
      const token = `dc_city_${randomBytes(32).toString("base64url")}`;
      const updated_at = new Date().toISOString();
      // 预检和替换共用短事务；异常或提交失败会回滚，旧凭据保持有效。
      this.database.prepare("UPDATE city_tokens SET token_hash = ?, updated_at = ? WHERE token_id = ?")
        .run(hash_token(token), updated_at, token_id);
      return { ...summary, updated_at, token };
    });
  }

  /** 撤销后不能再通过身份校验。 */
  remove(token_id: string): void {
    if (!this.database.prepare("DELETE FROM city_tokens WHERE token_id = ?").run(token_id).changes) throw new Error("City Token not found");
  }

  /** 认证 City 凭据，结果只有范围和摘要，不返回哈希或明文。 */
  authenticate(header: string | undefined): CityTokenSummary {
    const match = /^Bearer\s+(\S+)$/i.exec(header ?? "");
    if (!match) throw new Error("Missing City bearer token");
    const row = this.database.prepare("SELECT * FROM city_tokens WHERE token_hash = ?").get(hash_token(match[1]!)) as unknown as CityTokenRow | undefined;
    if (!row || (row.expires_at && Date.parse(row.expires_at) <= Date.now())) throw new Error("Invalid or expired City Token");
    this.database.prepare("UPDATE city_tokens SET last_used_at = ? WHERE token_id = ?").run(new Date().toISOString(), row.token_id);
    return decode_summary(row);
  }

  /** 两种本机启动入口使用相同的 City 权限策略，目录只认证一次。 */
  http_permissions(): Pick<import('../../city/transport/types/CityHttpRuntime.js').CityHttpRuntimeOptions, 'describe_access' | 'authenticate_directory' | 'authorize_agent_create' | 'authorize_directory' | 'authorize_workspace_use' | 'authorized_projects' | 'authorize_records' | 'authorize_records_write' | 'authorize_action'> {
    return {
      describe_access: request => {
        const token = this.authenticate(request.headers.get('authorization') ?? undefined);
        return { ...token.grants, ...(token.grants.files ? { files: token.grants.files.filter(id => this.registered(id)) } : {}), permissions: token.permissions, workspaces: token.grants.workspaces.filter(id => this.registered(id)), records: token.grants.records };
      },
      authenticate_directory: request => { this.authenticate(request.headers.get('authorization') ?? undefined); },
      authorized_projects: (request, agent_id) => {
        const token = this.authorize(request.headers.get('authorization') ?? undefined, agent_id);
        return token.grants.workspaces.filter(id => this.registered(id));
      },
      authorize_workspace_use: ({ request, workspace_id, agent_id }) => {
        try {
          const token = this.authorize(request.headers.get('authorization') ?? undefined, agent_id);
          return token.grants.workspaces.includes(workspace_id) && this.registered(workspace_id);
        } catch { return false; }
      },
      authorize_action: (request, block, action, agent, project) => {
        const { grants } = this.authorize(request.headers.get('authorization') ?? undefined, agent);
        return this.registered(project) && grants.workspaces.includes(project)
          && grants.actions?.some(item => item.block === block && item.action === action) === true;
      },
      authorize_records_write: ({ request, scope }) => this.authenticate(request.headers.get('authorization') ?? undefined)
        .grants.records_write?.includes(scope) === true,
      authorize_records: ({ request, scope }) => {
        try {
          const token = this.authenticate(request.headers.get('authorization') ?? undefined);
          return token.grants.records.includes(scope);
        } catch { return false; }
      },
      authorize_agent_create: ({ request }) => this.allows(request, 'agents.create'),
      authorize_directory: (request, operation) => this.allows(request, operation),
    };
  }

  /** 每次 RPC 读取当前授权，不能保存长连接握手时的结果。 */
  allows(request: Request, permission: CityTokenPermission): boolean {
    try { return this.authenticate(request.headers.get('authorization') ?? undefined).permissions.includes(permission); }
    catch { return false; }
  }

  /** 包括长连接在内，每次调用检查当前存储中的 Agent 范围及到期时间。 */
  authorize(header: string | undefined, agent_id: string): CityTokenSummary {
    const summary = this.authenticate(header);
    if (!summary.all_agents && !summary.agent_ids.includes(agent_id)) throw new Error("City Token does not allow this Agent");
    return summary;
  }
}

/** 不接受隐式全部授权或空指定范围。 */
function normalize_config(input: CityTokenConfig, previous: CityTokenPermission[] = []) {
  const name = input.name.trim();
  if (!name) throw new Error("Token name is required");
  const agent_ids = [...new Set(input.agent_ids.map((id) => id.trim()).filter(Boolean))].sort();
  if (typeof input.all_agents !== "boolean" || (input.all_agents ? agent_ids.length > 0 : agent_ids.length === 0)) throw new Error("Choose either all Agents or a nonempty Agent list");
  let expires_at: string | null = null;
  if (input.expires_at !== null) {
    const date = new Date(input.expires_at);
    if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) throw new Error("Expiry must be a future ISO8601 date");
    expires_at = date.toISOString();
  }
  const permissions = normalize_permissions(input.permissions === undefined ? previous : input.permissions);
  return { name, all_agents: input.all_agents, agent_ids, expires_at, permissions };
}

/** 写入和读取均限制在相同白名单，拒绝拼写错误和非数组输入。 */
function normalize_permissions(value: unknown): CityTokenPermission[] {
  if (!Array.isArray(value) || value.some(item => !city_token_permissions.includes(item))) {
    throw new Error('Invalid City Token permissions');
  }
  return city_token_permissions.filter(item => value.includes(item));
}

function hash_token(token: string): string { return createHash("sha256").update(token).digest("hex"); }

/** 内部存储投影到公开摘要。 */
function decode_summary(row: CityTokenRow): CityTokenSummary {
  const grants = row.grants_json === undefined ? { workspaces: [], records: [] } : grants_schema.parse(JSON.parse(row.grants_json));
  return { grants, permissions: normalize_permissions(JSON.parse(row.permissions_json ?? "[]")), token_id: row.token_id, name: row.name, all_agents: row.all_agents === 1, agent_ids: JSON.parse(row.agent_ids_json), expires_at: row.expires_at, last_used_at: row.last_used_at, created_at: row.created_at, updated_at: row.updated_at };
}
