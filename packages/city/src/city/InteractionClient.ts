/** 公开交互操作只声明一次。进程内保留原生结果，跨进程复用 City 的连接及调用生命周期。 */
import type { CityCore } from './runtime/CityCore.js';
import type { ResourceAccess } from './ResourceAccess.js';
import { ResourceError } from '../local/resources/ResourceError.js';
import { named_methods } from './transport/MethodBinding.js';

const operations = {
  summary: [], inbox: [], notify: ['input'], mark_read: ['input'], dismiss: ['input'],
  list: ['input'], get: ['input'], respond: ['input'], submit_private: ['input'], cancel: ['input'],
} as const;

/** 不公开宿主的生命周期、持久化及授权过滤函数。 */
export type InteractionClient = Pick<CityCore['interaction'], keyof typeof operations>;
const binding = named_methods<InteractionClient>()(operations);

/** 仅调用清单中的异步方法。连接关闭后由所属 City 拒绝后续请求。 */
export function interaction_client(access: ResourceAccess): InteractionClient {
  return binding.proxy((method, args) => access.resolve({
    direct: host => binding.invoke(host.interaction, method, args),
    published: async call => {
      const result = await call({ resource: 'interaction', id: 'city', method, args });
      if (!result || typeof result !== 'object') throw new ResourceError('resource_unavailable', 'Invalid City interaction result', 5);
      return 'value' in result ? result.value : undefined;
    },
  }));
}
