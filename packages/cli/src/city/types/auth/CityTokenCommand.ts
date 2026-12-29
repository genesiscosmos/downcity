/** City Token 命令参数；不包含从外部读取的明文凭据。 */
export interface CityTokenCommandOptions {
  /** 用户可读名称。 */ name?: string;
  /** 逗号分隔的稳定 Agent IDs。 */ agents?: string;
  /** 明确允许全部现有及未来 Agents。 */ allAgents?: boolean;
  /** 逗号分隔的 City 操作名；none 显式撤回全部额外权限。 */ permissions?: string;
  /** 允许创建 Work Session 的登记项目 ID 列表；none 清空。 */ workspaces?: string;
  /** 允许按项目读取根目录文件的 ID 列表。 */ files?: string;
  /** 允许写入的 Records scope 列表。 */ recordsWrite?: string;
  /** 精确的 block:action 列表。 */ actions?: string;
  /** 允许读取 Records 的 scope 列表；none 清空。 */ records?: string;
  /** ISO8601 到期时刻。 */ expiresAt?: string;
  /** 明确永不过期。 */ neverExpires?: boolean;
  /** 以 JSON 输出结果供脚本使用。 */ json?: boolean;
}
