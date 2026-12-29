/** City 交互管理 RPC。IPC 由用户专属管理通道授权；网络只能操作获准 Agent 的 Session 交互。 */
import { interaction_page, interaction_query } from '../block/builtin/interaction/InteractionPage.js';
import { notice_schema, update_reference_schema } from '../block/builtin/interaction/InteractionSchema.js';
import { z } from 'zod';
import type { InteractionBlock, InteractionVisibility } from '../block/builtin/interaction/InteractionBlock.js';
import type { InteractionClient } from '../InteractionClient.js';
import { checked_result, RpcResultTooLarge, type Call } from './Kernel.js';
import type { Directory } from './Resources.js';

const identity = z.string().min(1).refine(value => value.trim() === value);
const envelope = z.strictObject({ input: z.unknown().optional() });
const answer = z.strictObject({
  interaction_id: identity,
  expected_request: z.string().optional(),
  response: z.strictObject({ type: identity, outcome: z.enum(['resolved', 'denied']), payload: z.json() }),
});

// 本机 Inbox 是完整快照。为管理通道 16 MiB 单帧中的 Windows 编码和信封留出空间。
const local_inbox_bytes = 8 * 1024 * 1024;

/** 省略未设置的可选对象属性，不改变缓存快照；数组中的无效值仍由 RPC 拒绝。 */
function inbox_fields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(inbox_fields);
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([, field]) => field !== undefined)
    .map(([key, field]) => [key, inbox_fields(field)]));
}

/** RPC 宿主额外持有分页前过滤能力；该方法不在公开方法清单内。 */
export type InteractionHost = InteractionClient & Pick<InteractionBlock, 'list_visible'>;

/** 目录由当前请求的授权回调产生。任何客户端字段都不能授予本地权限或指定回答目标的所有者。 */
export function bind_interaction(service: InteractionHost | undefined, scope: 'local' | Directory, visible?: InteractionVisibility): Call {
  async function dispatch(api: InteractionHost, method: string, input: unknown) {
    if (scope !== 'local' && !visible) throw Error('Interaction unavailable');
    if (scope === 'local') {
      if (method === 'summary') return api.summary();
      if (method === 'inbox') return api.inbox();
      if (method === 'notify') return api.notify(notice_schema.parse(input));
      if (method === 'mark_read' || method === 'dismiss') return api[method](update_reference_schema.parse(input));
    }
    if (method === 'list') {
      const query = interaction_query.parse(input === undefined ? {} : input);
      if (scope === 'local') return api.list(query);
      const agents = query.agent_id === undefined ? await scope.list_agents() : [await scope.get_agent(query.agent_id)];
      const pages = await Promise.all(agents.map(async agent => {
        if (!agent) throw Error('Agent unavailable');
        const page = await api.list_visible({ ...query, agent_id: agent.id }, visible!);
        if (page.items.some(item => item.kind !== 'session' || item.agent_id !== agent.id)) throw Error('Interaction unavailable');
        return page;
      }));
      return interaction_page(pages.flatMap(page => page.items), query, pages.some(page => !!page.next));
    }
    if (method !== 'get' && method !== 'cancel' && method !== 'respond' && method !== 'submit_private') {
      throw Error('Invalid interaction method');
    }
    const decision = method === 'respond' || method === 'submit_private' ? answer.parse(input) : undefined;
    const id = decision?.interaction_id ?? identity.parse(input);
    if (scope !== 'local' || method === 'get') {
      const item = await api.get(id);
      if (scope !== 'local' && (item.kind !== 'session' || !await scope.get_agent(item.agent_id) ||
        !(await visible!(item.agent_id, [item.reference])).has(item.reference.session_id))) {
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
    const projection = scope === 'local' && (request.method === 'inbox' || request.method === 'summary')
      ? request.method : undefined;
    let stage = 'request';
    try {
      const { input } = envelope.parse(request.args);
      stage = 'snapshot';
      const value = await dispatch(service, request.method, input);
      stage = 'result';
      return projection === 'inbox' ? checked_result(inbox_fields(value), local_inbox_bytes) : checked_result(value);
    } catch (error) {
      // 只有本机 Inbox 和角标 暴露固定阶段，不回显异常、私密答案或其他作用域的请求信息。
      if (projection) {
        if (stage === 'result' && error instanceof RpcResultTooLarge) stage = 'size';
        throw Error(`City interaction unavailable (${projection}:${stage})`);
      }
      throw Error('City interaction unavailable');
    }
  };
}
