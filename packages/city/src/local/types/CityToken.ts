/** City 访问凭据：Agent 范围和 City 级业务权限独立，均不授予本机管理权。 */
export const city_token_permissions = ['agents.create', 'blocks.list', 'workspaces.list', 'groups.list', 'town.services.catalog'] as const;
/** 仅允许宿主已实现的公开操作。 */
export type CityTokenPermission = typeof city_token_permissions[number];

/** 按资源明确授予的权限，独立于目录可见性。 */
export interface CityTokenGrants {
  /** 仅允许原子写入这些 SDK 作用域，不隐含读取。 */
  records_write?: string[];
  /** 可读取已登记项目的相对文件；不授予写入或 Work 创建。 */
  files?: string[];
  /** 精确授权的只读动作，仍需 Agent 与项目身份。 */
  actions?: Array<{
    /** 已安装的 Block 名称。 */ block: string;
    /** 允许的单个 Action 名称。 */ action: string;
  }>;
  /** 允许在其中创建 Work 的已登记非私有项目 ID，仍受 Agent 范围限制。 */
  workspaces: string[];
  /** 允许读取的 SDK records 应用作用域，仅精确匹配。 */
  records: string[];
}

/** 可访问的 Agent 范围。 */
export interface CityTokenScope {
  /** 显式允许全部现有和未来的 Agent；与 agent_ids 非空互斥。 */
  all_agents: boolean;
  /** 明确允许的稳定 Agent ID；指定范围时至少一个。 */
  agent_ids: string[];
}

/** 可安全展示的凭据摘要，不包含明文和哈希。 */
export interface CityTokenSummary extends CityTokenScope {
  /** 当前资源授权，未授权的资源类别为空数组。 */ grants: CityTokenGrants;
  /** 当前明确授予的 City 操作。 */ permissions: CityTokenPermission[];
  /** 记录标识，用于本机修改和撤销。 */
  token_id: string;
  /** 用户命名。 */
  name: string;
  /** 过期时刻，null 表示永不过期。 */
  expires_at: string | null;
  /** 最近通过身份认证的时刻，尚未使用为 null。 */
  last_used_at: string | null;
  /** 首次签发时刻。 */
  created_at: string;
  /** 最近配置修改时刻。 */
  updated_at: string;
}

/** 创建或修改时提交的完整配置。 */
export interface CityTokenConfig extends CityTokenScope {
  /** 新建默认无资源授权；更新省略则保留，提交时完整替换两类授权。 */ grants?: CityTokenGrants;
  /** 新建默认无附加权限；更新省略则保留，空数组明确清空。 */ permissions?: CityTokenPermission[];
  /** 非空名称。 */
  name: string;
  /** ISO8601 过期时刻；显式 null 表示永不过期。 */
  expires_at: string | null;
}

/** 只在创建时交给本机用户的明文凭据。 */
export interface IssuedCityToken extends CityTokenSummary {
  /** 一次性展示的 Bearer Token；数据库只保存其 SHA256 哈希。 */
  token: string;
}

/** 数据库内部行，不通过公开查询返回哈希。 */
export interface CityTokenRow {
  /** 记录主键。 */ token_id: string;
  /** 用户名称。 */ name: string;
  /** 是否允许所有 Agents，SQLite 布尔表示。 */ all_agents: number;
  /** 稳定 Agent ID 列表的 JSON。 */ agent_ids_json: string;
  /** 资源授权 JSON；旧只读数据库缺失此列时不授予任何资源。 */ grants_json?: string;
  /** 城市级操作白名单，旧只读数据库缺失时视为空。 */ permissions_json?: string;
  /** 明文的 SHA256 哈希。 */ token_hash: string;
  /** 过期时刻。 */ expires_at: string | null;
  /** 最近使用时刻。 */ last_used_at: string | null;
  /** 创建时刻。 */ created_at: string;
  /** 修改时刻。 */ updated_at: string;
}
