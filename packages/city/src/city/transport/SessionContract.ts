/**
 * Session 公开调用声明。Agent 由连接或 HTTP 路由绑定，Workspace 由宿主解析。
 * 管理通道保留原有历史读取和创建事务，不把执行器对象或管理字段序列化到 HTTP。
 */
import type { SessionMessage } from '@downcity/type';
import { z } from 'zod';
import { query } from './http/SdkQueries.js';

const session_type = z.enum(['chat', 'work']);
const session = z.object({
  id: z.string(), type: session_type, kind: z.string(), title: z.string().optional(),
  preview_text: z.string().optional(), created_at: z.number().optional(), updated_at: z.number().optional(),
  last_turn_finished_at: z.number().optional(), message_count: z.number(), model_label: z.string().optional(),
  workspace_id: z.string().optional(), executing: z.boolean().optional(), delegation_depth: z.number().optional(),
  parent_session_type: session_type.optional(), root_chat_session_id: z.string().optional(),
  group_id: z.string().optional(), group_session_id: z.string().optional(),
  parent: z.object({ agent_id: z.string(), session_id: z.string(), turn_id: z.string().optional(), call_id: z.string().optional() }).optional(),
});
const page = z.object({ items: z.array(session), total: z.number(), has_more: z.boolean(), next_cursor: z.string().optional() });

const info = z.object({ session: session.extend({ timezone: z.string().optional() }) });
const create = session.pick({ type: true, kind: true, title: true }).partial().strict();
const requested_type = z.string().trim().pipe(session_type);
const address = z.object({ session_id: z.string().trim().min(1).refine(id => id !== '.' && id !== '..'), type: requested_type.optional() });
const paging = z.object({ before_sequence: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().positive().max(200).optional() });
const message_page = z.object({
  items: z.array(z.custom<SessionMessage>(item => !!item && typeof item === 'object' && 'sequence' in item && Number.isSafeInteger(item.sequence))),
  total: z.number().int().nonnegative(), has_more: z.boolean(), start_sequence: z.number().optional(),
  end_sequence: z.number().optional(), next_before_sequence: z.number().optional(),
});
const collection = '/api/sdk/sessions';
const resource = `${collection}/:session_id`;
const event_path = `${resource}/events`;

/** 流只共享寻址约束；生命周期和取消由各传输持有。 */
export const session_contract = {
  list: { ipc: 'session.list', ...query(collection, z.object({
    type: requested_type.default('work'), kind: z.string().optional(), limit: paging.shape.limit,
    cursor: z.string().optional(), query: z.string().optional(),
  }), z.object({ page, sessions: z.array(session).optional() })) },
  get: { ipc: 'session.get', ...query(resource, address, info, 'Session unavailable') },
  create: { ipc: 'session.create', ...query(collection, create, info, 'Session unavailable', 'POST') },
  messages: { ipc: 'session.history', paging, ...query(`${resource}/messages`, address.extend(paging.shape), z.object({ messages: message_page })) },
  events: { ipc: 'session.watch', path: event_path, address,
    url(base: string, session_id: string, type?: string) {
      const target = address.parse({ session_id, type });
      const path = event_path.replace(':session_id', encodeURIComponent(target.session_id));
      return `${base}${path}${target.type ? `?type=${target.type}` : ''}`;
    }, },
} as const;
