/** Downtown 调用与模型导入的本机协议。仅声明可传输的路径和位置参数，不导入宿主或持有连接。 */
import { named_methods } from '../../city/transport/MethodBinding.js';
import type { ArgumentNames } from './DirectoryQueries.js';
import type { DowntownRuntime } from '../../city/types/DowntownRuntime.js';

/** 目录、调用和流操作共享宿主固定的 Downtown。 */
export const town_models = 'downtown.models';
export const town_services = 'downtown.services';
export const town_calls = ['downtown.service', 'downtown.openapi', 'downtown.call.open', 'downtown.call.next', 'downtown.call.cancel'] as const;
export const town_capabilities = [town_models, town_services, ...town_calls] as const;
export const discovery = {
  [town_models]: (town: Pick<DowntownRuntime, 'models'>, refresh: boolean) => town.models.list({ refresh }),
  [town_services]: (town: Pick<DowntownRuntime, 'services'>) => town.services.list(),
};

/** 连接变更在宿主执行版本检查。SDK 不返回宿主内部使用的连接快照。 */
type ConnectionChanges = {
  /** 选择该来源下已登录的账号。 */
  select_account(downtown_id: string, account_id: string, revision?: number): Promise<void>;
  /** 注销该来源的当前账号。 */
  logout(downtown_id: string, revision?: number): Promise<void>;
  /** 修改本机连接名称。 */
  rename(downtown_id: string, name: string, revision?: number): Promise<void>;
  /** 停用连接，保留恢复入口。 */
  remove(downtown_id: string, revision?: number): Promise<void>;
  /** 恢复已停用连接。 */
  restore(downtown_id: string, revision?: number): Promise<void>;
  /** 永久删除要求用户确认的精确版本。 */
  delete_disabled(downtown_id: string, revision: number): Promise<void>;
};
const connection_changes = named_methods<ConnectionChanges>()({
  select_account: ['downtown_id', 'account_id', 'revision'], logout: ['downtown_id', 'revision'],
  rename: ['downtown_id', 'name', 'revision'], remove: ['downtown_id', 'revision'],
  restore: ['downtown_id', 'revision'], delete_disabled: ['downtown_id', 'revision'],
} satisfies { [K in keyof ConnectionChanges]: ArgumentNames<ConnectionChanges[K]> });

/** 由绑定表生成宿主握手的变更清单。 */
export const connection_paths = connection_changes.names.map(name => `model_imports.connections.${name}` as const);

/** 连接管理路径必须属于 LocalTownHost 明确声明的本机能力。 */
type TownPath = typeof import('../runtime/LocalTownHost.js').LOCAL_TOWN_CAPABILITIES[number];
export function connection_client(call: (path: TownPath, input: Record<string, unknown>, long: boolean) => Promise<unknown>) {
  return connection_changes.proxy(async (name, input) => {
    await call(`model_imports.connections.${name}`, input, name === 'select_account' || name === 'logout');
  });
}

/** 仅转发已声明的 Town 方法，连接事务与流仍由对应 Town 宿主管理。 */
export function bind_town(town?: import('./ManagementChannel.js').ResourceDispatcher): import('./ResourceRegistry.js').Binding[] {
  if (!town) return [];
  return (town.available_methods ?? town.capabilities ?? []).map(name => {
    if (!name.startsWith('model_imports.connections.') && !town_capabilities.some(path => path === name)) throw new Error(`Invalid local method: ${name}`);
    return [name, (input, signal) => town.dispatch(name, input, signal)];
  });
}
