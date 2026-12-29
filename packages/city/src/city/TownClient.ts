/** Town 连接与目录的 SDK 绑定。账号操作只允许经本机通道执行。 */
import type { ResourceAccess } from './ResourceAccess.js';
import { model_requests, local_downtowns, login_operations, account_views, model_settings, model_queries } from '../local/resources/DirectoryQueries.js';
import { connection_client, town_models, town_services } from '../local/resources/TownMethods.js';
import type { TownConnection, TownAccount, TownConnectionInput, TownConnectionListOptions } from '../local/types/TownConnection.js';

export function town_client(access: ResourceAccess) {
  return {
    models: {
      ...model_requests.proxy(access.request),
      list: async (options: Pick<import('../town/types/TownModels.js').TownModelListOptions, 'refresh'> = {}) =>
        await access.query(town_models, { refresh: options.refresh }) as import('../town/types/TownModels.js').TownModelList,
    },
    services: {
      /** 只读服务目录，不含账号、配置和可执行入口。 */
      catalog: () => access.directory().list_services(),
      list: async () => await access.query(town_services) as import('../town/types/TownResources.js').TownServiceList,
    },
    local: local_downtowns.proxy(access.request),
    ...model_settings.proxy(access.query),
    ...model_queries.proxy(access.query),
    connections: {
      ...login_operations.proxy(access.request),
      ...account_views.proxy(access.request),
      ...connection_client((path, input, long) => long
        ? access.request(path, input) : access.query(path, input)),
      list: async (options: TownConnectionListOptions = {}): Promise<TownConnection[]> => {
        const result = await access.query('town.connection.list', {
          include_removed: options.include_removed === true,
        }) as { /** 按登记顺序返回的连接。 */ items: TownConnection[] };
        return result.items;
      },
      accounts: async (downtown_id: string): Promise<TownAccount[]> =>
        await access.query('town.connection.accounts', { downtown_id }) as TownAccount[],
      add: async ({ url, name }: TownConnectionInput): Promise<TownConnection> =>
        await access.query('town.connection.add', { url, name }) as TownConnection,
    },
  };
}
