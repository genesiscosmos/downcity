/** 归档读取的路由和查询白名单。客户端、HTTP 绑定、RPC 注册共用，恢复和删除独立授权。 */
import type { RemoteAgentTransport } from '../../remote/RemoteTransport.js';

/** 参数类型来自传输契约，只有明示的分页与 Part 标识能进入查询。 */
const views = {
  archived_snapshot: { suffix: '' },
  archived_part: { suffix: '/part', query: (part_id, message_id) => ({ part_id, message_id }) },
  archived_messages: { suffix: '/messages', query: input => ({
    limit: input?.limit, before_sequence: input?.before_sequence, detail: input?.detail,
  }) },
  archived_configuration: { suffix: '/configuration' },
  archived_interactions: { suffix: '/interactions' },
  archived_context_usage: { suffix: '/context-usage' },
} as const satisfies {
  /** 只允许只读归档接口，首个参数固定为会话标识。 */
  [K in keyof RemoteAgentTransport as K extends `archived_${string}` ? K : never]: {
    /** 在宿主登记的固定路径。 */
    suffix: string;
    /** 只投影该读取接口接受的查询字段。 */
    query?: RemoteAgentTransport[K] extends (id: string, ...args: infer A) => unknown
      ? (...args: A) => Record<string, string | number | undefined> : never;
  };
};
export const archive_views = Object.values(views).map(view => view.suffix);

/** 共享读取协议。响应解包和关闭检查仍由持有连接的传输层执行。 */
export function archive_reader(read: (id: string, suffix: string) => Promise<unknown>) {
  return Object.fromEntries(Object.entries(views).map(([name, view]) => [name, async (id: string, ...args: unknown[]) => {
    if (!('query' in view)) return read(id, view.suffix);
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(Reflect.apply(view.query, undefined, args))) {
      if (value !== undefined) query.set(key, String(value));
    }
    return read(id, `${view.suffix}?${query}`);
  }])) as Pick<RemoteAgentTransport, keyof typeof views>;
}
