/** 受信 City 客户端的交互视图。仅复用管理连接，不通过模型可调用的 Block Action 分派。 */
import type { LocalHostClient } from '../local/resources/LocalHostClient.js';
import type { RemoteCity } from '../remote/RemoteCity.js';
import type { CityCore } from './runtime/CityCore.js';
import { rpc_operation, type Call } from './rpc/Kernel.js';

/** 客户端不持有宿主的创建和生命周期能力。 */
export type InteractionClient = Pick<CityCore['interaction'], 'inbox' | 'notify' | 'mark_read' | 'dismiss' | 'list' | 'get' | 'respond' | 'submit_private' | 'cancel'>;

/** 所有操作绑定同一个 City，私密回答不回退到普通响应，也不重试。 */
export function interaction_client(local: LocalHostClient | undefined, remote: RemoteCity | undefined): InteractionClient {
  const call: Call = async input => {
    if (local) return local.call(rpc_operation, input);
    if (remote) return remote.rpc(input);
    throw Error('City interaction connection unavailable');
  };
  async function invoke<K extends keyof InteractionClient>(method: K, ...args: Parameters<InteractionClient[K]>): Promise<Awaited<ReturnType<InteractionClient[K]>>> {
    const result = await call({ resource: 'interaction', id: 'city', method, args: { input: args[0] } });
    if (!result || typeof result !== 'object') throw Error('Invalid City interaction result');
    return ('value' in result ? result.value : undefined) as Awaited<ReturnType<InteractionClient[K]>>;
  }
  return {
    inbox: () => invoke('inbox'),
    notify: input => invoke('notify', input),
    mark_read: input => invoke('mark_read', input),
    dismiss: input => invoke('dismiss', input),
    list: input => invoke('list', input),
    get: id => invoke('get', id),
    respond: input => invoke('respond', input),
    submit_private: input => invoke('submit_private', input),
    cancel: id => invoke('cancel', id),
  };
}
