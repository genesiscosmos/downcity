/**
 * City SDK 的HTTP JSON 契约。客户端和服务端共享路径、参数校验及输出投影。
 * 身份和 Workspace 始终由宿主绑定，不能通过查询参数选择。
 */
import type { Hono } from 'hono';
import { z } from 'zod';

const envelope = z.object({ success: z.boolean(), error: z.string().optional() });

/** 模板中的字段作为路径参数，其余公开字段作为查询参数。 */
export function query<I extends z.ZodObject, O extends z.ZodObject>(path: string, input: I, output: O, unavailable = 'Agent unavailable', verb: 'GET' | 'POST' = 'GET') {
  return {
    path, verb, input, output,
    async call(base: string, init: RequestInit & { /** City 连接的共享 RPC 传输。 */ send?: (url: string, init: RequestInit) => Promise<Response> }, args: z.input<I>): Promise<z.output<O>> {
      const fields = new Map(Object.entries(input.parse(args)));
      const route = path.replace(/:(\w+)/g, (_, key: string) => {
        const value = fields.get(key);
        if (typeof value !== 'string' || !value || value === '.' || value === '..') throw new Error('Invalid SDK resource ID');
        fields.delete(key);
        return encodeURIComponent(value);
      });
      const search = new URLSearchParams();
      if (verb === 'POST') {
        const headers = new Headers(init.headers);
        headers.set('Content-Type', 'application/json');
        init = { ...init, method: verb, headers, body: JSON.stringify(Object.fromEntries(fields)) };
        fields.clear();
      }
      for (const [key, value] of fields) if (value !== undefined) search.set(key, String(value));
      const { send = fetch, ...options } = init;
      const result = await send(`${base}${route}${search.size ? `?${search}` : ''}`, options);
      const payload = await result.json();
      const status = envelope.parse(payload);
      if (!result.ok || !status.success) {
        throw Object.assign(new Error(status.error || `City HTTP ${result.status}`), { status: result.status });
      }
      return output.parse(payload);
    },
    bind(app: Hono, invoke: (args: z.output<I>, request: Request) => Promise<z.input<O> | null>) {
      app.on(verb, path, async context => {
        context.header('Cache-Control', 'private, no-store');
        const args = verb === 'POST' ? await context.req.json().catch(() => null) : context.req.query();
        if (!args || typeof args !== 'object' || Array.isArray(args)) return context.json({ success: false, error: 'Invalid SDK input' }, 400);
        const parsed = input.safeParse({ ...args, ...context.req.param() });
        if (!parsed.success) return context.json({ success: false, error: 'Invalid SDK input' }, 400);
        let data: z.input<O> | null;
        try {
          data = await invoke(parsed.data, context.req.raw);
        } catch {
          return context.json({ success: false, error: 'SDK request failed' }, 500);
        }
        if (data === null) return context.json({ success: false, error: unavailable }, 404);
        const result = output.safeParse(data);
        if (!result.success) return context.json({ success: false, error: 'Invalid SDK response' }, 500);
        return context.json({ success: true, ...result.data });
      });
    },
  };
}
