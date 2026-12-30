/** Downtown 业务与本机导入管理的 SDK 绑定。账号操作只允许经本机通道执行。 */
import type { ResourceAccess } from './ResourceAccess.js';
import { model_requests, local_downtowns, login_operations, account_views, model_settings, model_queries } from '../local/resources/DirectoryQueries.js';
import { connection_client, town_models, town_services } from '../local/resources/TownMethods.js';
import type { TownConnection, TownAccount, TownConnectionInput, TownConnectionListOptions } from '../local/types/TownConnection.js';

import { ModelRequests } from '../local/resources/ModelRequests.js';
import type { DowntownRuntime } from './types/DowntownRuntime.js';

/** 所有者直达同一组模型用例；客户端使用已授权的传输，远端没有本机管理权。 */
export function downtown_client(access: ResourceAccess, owner: () => DowntownRuntime | undefined) {
  const requests = model_requests.proxy(access.request);
  const operations = () => {
    const runtime = owner();
    return runtime ? new ModelRequests(runtime.models) : requests;
  };
  return {
    ai: {
      list: async (options: Pick<import('../town/types/TownModels.js').TownModelListOptions, 'refresh'> = {}) => {
        const runtime = owner();
        if (runtime) return runtime.models.list(options);
        return await access.query(town_models, { refresh: options.refresh }) as import('../town/types/TownModels.js').TownModelList;
      },
      resolve: (...args: Parameters<ModelRequests['resolve']>) => operations().resolve(...args),
      text: (...args: Parameters<ModelRequests['text']>) => operations().text(...args),
      decision: (...args: Parameters<ModelRequests['decision']>) => operations().decision(...args),
    },
    services: {
      catalog: () => access.directory().list_services(),
      list: async () => {
        const runtime = owner();
        if (runtime) return runtime.services.list();
        return await access.query(town_services) as import('../town/types/TownResources.js').TownServiceList;
      },
    },
  };
}

/** 只有本机连接可维护模型导入、来源账户和本机偏好。 */
export function local_model_client(access: ResourceAccess) {
  return {
    local: local_downtowns.proxy(access.request),
    ...model_settings.proxy(access.query),
    ...model_queries.proxy(access.query),
    connections: {
      ...login_operations.proxy(access.request),
      ...account_views.proxy(access.request),
      ...connection_client((path, input, long) => long
        ? access.request(path, input) : access.query(path, input)),
      list: async (options: TownConnectionListOptions = {}): Promise<TownConnection[]> => {
        const result = await access.query('model_imports.connections.list', {
          include_removed: options.include_removed === true,
        }) as { /** 按登记顺序返回的连接。 */ items: TownConnection[] };
        return result.items;
      },
      accounts: async (downtown_id: string): Promise<TownAccount[]> =>
        await access.query('model_imports.connections.accounts', { downtown_id }) as TownAccount[],
      add: async ({ url, name }: TownConnectionInput): Promise<TownConnection> =>
        await access.query('model_imports.connections.add', { url, name }) as TownConnection,
    },
  };
}
