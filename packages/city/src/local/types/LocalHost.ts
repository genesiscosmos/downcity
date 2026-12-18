/** 本地宿主的数据依赖和发行入口注入的实现。 */
import type { SandboxProvider } from '@downcity/type/shell';
import type { CityHost, CityHttpRuntimeOptions } from '../../index.js';
import type { LocalPowerRegistration } from './LocalPower.js';
import type { LocalWorkspaceSshAuthorization } from './WorkspaceSsh.js';

/** 一座本地 City 的持久资源。 */
export interface LocalCityData {
  /** 扩展目录与管理服务。 */ power_sources: import('../powers/LocalPowerPlatform.js').LocalPowerPlatform;
  /** 规范数据目录。 */ root_path: string;
  /** 共享数据库连接。 */ database: import('../database/LocalDatabase.js').LocalDatabase;
  /** Agent 配置仓储。 */ agents: import('../repositories/AgentRepository.js').AgentRepository;
  /** 群组登记。 */ groups: import('../repositories/GroupRepository.js').GroupRepository;
  /** 项目登记。 */ workspaces: import('../repositories/WorkspaceRepository.js').WorkspaceRepository;
  /** Power 配置。 */ powers: import('../repositories/PowerRepository.js').PowerRepository;
  /** 本机平台设置。 */ settings: import('../repositories/LocalSettingRepository.js').LocalSettingRepository;
  /** HTTP 令牌与授权范围。 */ city_tokens: import('../repositories/CityTokenRepository.js').CityTokenRepository;
  /** 持久服务连接。 */ town_connections: import('../repositories/TownConnectionRepository.js').TownConnectionRepository;
}

/** 只有发行入口知道具体 Power、隔离后端和可选的网络网关。 */
export interface LocalHostOptions {
  /** 创建官方 Power，构造时不得访问尚未完成装配的 City。 */
  create_builtin_power_registrations(input: {
    /** 当前数据目录。 */ platform_root_path: string;
    /** 运行时访问当前 City。 */ get_city: () => CityHost;
  }): LocalPowerRegistration[];
  /** 删除前检查 Power 对 Agent 的引用。 */
  read_power_agent_references(root: string, id: string): Promise<Record<string, unknown>[]>;
  /** 配置写入前检查 Agent 身份。 */
  read_power_configuration_agent_ids(root: string, power_id: string, config: Record<string, unknown>): readonly string[];
  /** 每个项目仅使用已验证的 SSH 授权。 */
  create_sandbox_provider(ssh?: Pick<LocalWorkspaceSshAuthorization, 'socket_path' | 'known_hosts_path'>): SandboxProvider;
  /** 独立进程由入口处理信号，宿主本身不退出调用进程。 */
  shutdown(): void;
  /** 未设置时仅监听当前用户的管理通道。 */
  network?: {
    /** HTTP 监听地址。 */ host: string;
    /** HTTP 监听端口。 */ http_port: number;
    /** 本机 RPC 端口。 */ rpc_port: number;
    /** 启动方为守护进程分配的身份。 */ instance_id?: string;
    /** 发布 HTTP 时必须提供授权策略。 */
    http(data: LocalCityData, get_city: () => CityHost): CityHttpRuntimeOptions & Required<Pick<CityHttpRuntimeOptions, 'authorize_agent'>>;
  };
}
