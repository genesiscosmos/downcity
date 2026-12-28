/** City 交互管理 RPC。IPC 由用户专属管理通道授权；网络只能操作获准 Agent 的 Session 交互。 */
import { notice_schema, update_reference_schema } from '../block/builtin/interaction/InteractionSchema.js';
import { z } from 'zod';
import type { InteractionClient } from '../InteractionClient.js';
import { checked_result, type Call } from './Kernel.js';
import type { Directory } from './Resources.js';

const identity = z.string().min(1).refine(value => value.trim() === value);
const envelope = z.strictObject({ input: z.unknown().optional() });
const filter = z.strictObject({ agent_id: identity.optional(), session_id: identity.optional(), status: identity.optional() });
const answer = z.strictObject({
  interaction_id: identity,
  expected_request: z.string().optional(),
  response: z.strictObject({ type: identity, outcome: z.enum(['resolved', 'denied']), payload: z.json() }),
});

/** 目录由当前请求的授权回调产生。任何客户端字段都不能授予本地权限或指定回答目标的所有者。 */
export function bind_interaction(service: InteractionClient | undefined, scope: 'local' | Directory): Call {
  async function dispatch(api: InteractionClient, method: string, input: unknown) {
    if (scope === 'local') {
      if (method === 'inbox') return api.inbox();
      if (method === 'notify') return api.notify(notice_schema.parse(input));
      if (method === 'mark_read' || method === 'dismiss') return api[method](update_reference_schema.parse(input));
    }
    if (method === 'list') {
      const query = filter.parse(input === undefined ? {} : input);
      if (scope === 'local') return api.list(query);
      const agents = query.agent_id === undefined ? await scope.list_agents() : [await scope.get_agent(query.agent_id)];
      const pages = await Promise.all(agents.map(async agent => {
        if (!agent) throw Error('Agent unavailable');
        const items = await api.list({ ...query, agent_id: agent.id });
        return items.filter(item => item.kind === 'session' && item.agent_id === agent.id);
      }));
      return pages.flat().sort((a, b) => a.created_at - b.created_at || a.interaction_id.localeCompare(b.interaction_id));
    }
    if (method !== 'get' && method !== 'cancel' && method !== 'respond' && method !== 'submit_private') {
      throw Error('Invalid interaction method');
    }
    const decision = method === 'respond' || method === 'submit_private' ? answer.parse(input) : undefined;
    const id = decision?.interaction_id ?? identity.parse(input);
    if (scope !== 'local' || method === 'get') {
      const item = await api.get(id);
      if (scope !== 'local' && (item.kind !== 'session' || !await scope.get_agent(item.agent_id))) {
        throw Error('Interaction unavailable');
      }
      if (method === 'get') return item;
    }
    if (method === 'cancel') return api.cancel(id);
    if (!decision) throw Error('Invalid interaction answer');
    return method === 'respond' ? api.respond(decision) : api.submit_private(decision);
  }

  return async request => {
    if (!service || request.resource !== 'interaction' || request.id !== 'city') throw Error('City interaction access unavailable');
    try {
      const { input } = envelope.parse(request.args);
      return checked_result(await dispatch(service, request.method, input));
    } catch {
      // 不回显校验细节、私密答案或其他作用域内的请求是否存在。
      throw Error('City interaction unavailable');
    }
  };
}
