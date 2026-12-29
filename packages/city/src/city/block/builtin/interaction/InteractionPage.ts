/** Interaction 请求索引。只分页已授权的行，游标仅表示排序位置，不代表访问权限。 */
import { z } from 'zod';
import type { InteractionEntry } from './InteractionBlock.js';

const identity = z.string().min(1).refine(value => value.trim() === value);
export const interaction_query = z.strictObject({
  agent_id: identity.optional(), session_id: identity.optional(), status: identity.optional(),
  cursor: z.string().min(1).max(16384).optional(), limit: z.number().int().min(1).max(100).default(30),
});

/** 列表保留查询详情所需的地址和状态，避免把问题、工具参数或回复嵌入索引。 */
export function interaction_index(item: InteractionEntry) {
  const { interaction_id, created_at, status, kind } = item;
  return { interaction_id, created_at, status, kind,
    ...(item.kind === 'session' ? { agent_id: item.agent_id, session_id: item.reference.session_id } : {}) };
}

/** 同毫秒请求按稳定 ID 排序，即使上一页末项已处理也能继续。 */
export function interaction_page(rows: ReturnType<typeof interaction_index>[], query: z.output<typeof interaction_query>, more = false) {
  const [time, id] = query.cursor
    ? z.tuple([z.number().finite(), identity]).parse(JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')))
    : [-Infinity, ''];
  const remaining = rows.filter(row => row.created_at > time || (row.created_at === time && row.interaction_id > id));
  remaining.sort((a, b) => a.created_at - b.created_at || (a.interaction_id < b.interaction_id ? -1 : a.interaction_id > b.interaction_id ? 1 : 0));
  const items = remaining.slice(0, query.limit);
  const last = items.at(-1);
  const next = last && (more || remaining.length > items.length)
    ? Buffer.from(JSON.stringify([last.created_at, last.interaction_id])).toString('base64url') : null;
  return { items, next };
}
