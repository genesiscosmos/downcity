/**
 * City SDK 的流式 RPC 绑定。按公开契约生成双向索引，线上只发送资源、动作和数据。
 * 宿主复用 Agent HTTP 的事务、授权和 NDJSON 生命周期，不接受客户端给出的 URL。
 */
import { rpc_request } from './Kernel.js';
import { sdk_methods } from './Manifest.js';
import { archive_views } from './ArchiveViews.js';
import type { Hono } from 'hono';
import { z } from 'zod';
import { session_contract } from '../transport/SessionContract.js';

const identity = z.string().min(1).max(512).regex(/^[^/%\\\0]+$/).refine(id => id !== '.' && id !== '..');
const address = rpc_request.extend({
  id: identity,
  args: z.strictObject({ params: z.record(z.string(), identity), query: z.string().max(16384) }),
});
const operations = new Map<string, ReturnType<typeof operation>>();

/** 只允许固定模板及单段身份参数。路由顺序不参与线上协议。 */
function operation(resource: string, method: string, path: string, verb = 'GET') {
  const keys: string[] = [];
  const pattern = path.replace(/:(\w+)/g, (_, key: string) => { keys.push(key); return '([^/]+)'; });
  return { resource, method, path, verb, keys, matcher: new RegExp(`^${pattern}$`) };
}
function register(...args: Parameters<typeof operation>) {
  const item = operation(...args);
  const key = `${item.resource}.${item.method}`;
  if (operations.has(key)) throw Error(`Duplicate SDK operation: ${key}`);
  operations.set(key, item);
}
for (const [method, spec] of Object.entries(session_contract)) {
  register('sessions', method, spec.path, 'verb' in spec ? spec.verb : 'GET');
}
for (const [resource, method, path, verb] of sdk_methods) register(resource, method, path, verb);
for (const suffix of archive_views) {
  register('archives', suffix.slice(1).replaceAll('-', '_') || 'get', `/api/sdk/archived-sessions/:session_id${suffix}`);
}

/** 请求体原样流转，避免附件二次编码；连接取消直接传给原流。 */
export function sdk_fetch(root: string, agent_id: string) {
  const base = `${root}/agents/${encodeURIComponent(identity.parse(agent_id))}`;
  return async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (!url.startsWith(`${base}/`)) throw Error('Invalid SDK target');
    const target = new URL(url);
    const path = target.pathname.slice(new URL(base).pathname.replace(/\/$/, '').length);
    for (const item of operations.values()) {
      if (item.verb !== (init.method ?? 'GET')) continue;
      const match = item.matcher.exec(path);
      if (!match) continue;
      const params = Object.fromEntries(item.keys.map((key, index) => [key, decodeURIComponent(match[index + 1]!)]));
      const request = address.parse({ resource: item.resource, method: item.method, id: agent_id, args: { params, query: target.search } });
      const headers = new Headers(init.headers);
      headers.set('X-Downcity-Rpc', encodeURIComponent(JSON.stringify(request)));
      return fetch(`${root}/rpc`, { ...init, method: 'POST', headers, redirect: 'error' });
    }
    throw Error('Unknown SDK operation');
  };
}

/** Agent 调用必须携带 Agent 身份并经过原路由逐次授权。 */
export function register_sdk_rpc(app: Hono, sdk: Hono) {
  app.post('/rpc', async context => {
    const raw = context.req.raw;
    const invalid = () => context.json({ success: false, error: 'Invalid RPC request' }, 400);
    let request: z.infer<typeof address>;
    try { request = address.parse(JSON.parse(decodeURIComponent(raw.headers.get('X-Downcity-Rpc') ?? ''))); }
    catch { return invalid(); }
    const { resource, method, id, args } = request;
    const item = operations.get(`${resource}.${method}`);
    if (!item || item.resource !== resource || item.method !== method) return invalid();
    if (item.keys.length !== Object.keys(args.params).length || item.keys.some(key => !Object.hasOwn(args.params, key))) return invalid();
    const target = new URL(raw.url);
    target.pathname = `/agents/${encodeURIComponent(id)}` + item.path.replace(/:(\w+)/g, (_, key: string) => encodeURIComponent(args.params[key]!));
    target.search = args.query;
    const headers = new Headers(raw.headers);
    headers.delete('X-Downcity-Rpc');
    if (item.verb === 'GET') {
      if (raw.body) return invalid();
      headers.delete('content-length');
      headers.delete('transfer-encoding');
    }
    const inner = new Request(target, { method: item.verb, headers, signal: raw.signal,
      ...(raw.body ? { body: raw.body, duplex: 'half' as const } : {}) });
    return sdk.fetch(inner);
  });
}
