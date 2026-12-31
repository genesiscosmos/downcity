/**
 * 自建 City 的不可变服务绑定。模型引用携带的 Downtown ID 只用于校验归属。
 * 每个 City 单独持有请求门禁和来源视图，关闭时不修改账户，也不销毁宿主实例。
 */
import type { Downtown } from '@downcity/downtown';
import { create_downtown_id } from '../../town/DowntownId.js';
import { TownConnections, type ExecutionSource } from '../../town/TownConnections.js';
import { TownModels } from '../../town/TownModels.js';
import { DowntownServices } from './DowntownServices.js';
import type { TownOptions, TownRegistrationOptions } from '../../town/types/Town.js';
import type { DowntownRuntime } from '../types/DowntownRuntime.js';

export function bind_downtown(city_id: string, downtown: Downtown): DowntownRuntime {
  return open_binding(city_id, downtown).runtime;
}

/** 宿主独占原始服务查询入口，City 只获得 runtime。单目标绑定不接受连接列表或登录适配器。 */
export function open_binding(
  city_id: string, downtown: Downtown,
  options: Pick<TownOptions, 'image_jobs' | 'read_external_image_job' | 'on_model_success'> = {},
  identity: TownRegistrationOptions = {},
  model_routes?: ConstructorParameters<typeof TownModels>[2],
) {
  // 远端客户端默认以 URL 为 id；存储和模型引用沿用端点的稳定、不透明标识。
  const id = downtown.mode === 'remote' && downtown.id === downtown.url
    ? create_downtown_id(downtown.url) : downtown.id;
  const leases = new TownConnections(city_id, { downtown_id: id });
  leases.add(id, downtown, identity);
  const source: ExecutionSource = Object.freeze({
    list: leases.list.bind(leases), require: leases.require.bind(leases),
    assert_current: leases.assert_current.bind(leases), acquire: leases.acquire.bind(leases),
  });
  const models = new TownModels(source, options, model_routes);
  const runtime = Object.freeze({
    models,
    services: new DowntownServices(leases),
    close: async () => {
      try { await models.close(); }
      finally { await leases.close(); }
    },
  });
  return { runtime, get: leases.get.bind(leases) };
}
