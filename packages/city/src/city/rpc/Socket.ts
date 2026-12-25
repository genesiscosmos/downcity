/** Node City 的单入口 WebSocket。并发调用按序号关联，断线拒绝未完成请求，不自动重放。 */
import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { max_bytes, type Call } from './Kernel.js';

const path = '/rpc';
const max_pending = 64;
const sequence = z.number().int().positive();
const frame = z.strictObject({ seq: sequence, input: z.unknown() });
const reply = z.strictObject({ seq: sequence, result: z.unknown().optional(), error: z.string().optional() });

/** 挂载到已有 HTTP 监听器，不单独占用端口。浏览器跨源升级默认关闭。 */
export function attach_rpc(server: Server, invoke: (request: Request, input: unknown) => Promise<unknown>) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: max_bytes, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== path || req.headers.origin || !req.headers.host) return socket.destroy();
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (typeof value === 'string') headers.set(name, value);
    }
    let request: Request;
    try { request = new Request(`http://${req.headers.host}${path}`, { headers }); }
    catch { return socket.destroy(); }
    sockets.handleUpgrade(req, socket, head, peer => {
      let pending = 0;
      peer.on('error', () => peer.terminate());
      peer.on('message', async (raw, binary) => {
        if (binary || pending >= max_pending || peer.bufferedAmount > max_bytes * 4) return peer.terminate();
        let seq: number | undefined;
        pending++;
        try {
          const message = frame.parse(JSON.parse(raw.toString()));
          seq = message.seq;
          const result = await invoke(request.clone(), message.input);
          if (peer.readyState === WebSocket.OPEN) peer.send(JSON.stringify({ seq, result }));
        } catch {
          if (!seq) peer.terminate();
          else if (peer.readyState === WebSocket.OPEN) peer.send(JSON.stringify({ seq, error: 'RPC request unavailable' }));
        } finally { pending--; }
      });
    });
  });
  return () => {
    for (const peer of sockets.clients) peer.terminate();
    sockets.close();
  };
}

/** 连接按需建立。同一 City 的所有资源复用连接；下一次独立请求可在断线后重新连接。 */
export function rpc_client(base: string, token: string | undefined, signal: AbortSignal): Call {
  const endpoint = base.replace(/^http/, 'ws') + path;
  let current: WebSocket | undefined;
  let counter = 0;
  const pending = new Map<number, (error?: Error, result?: unknown) => void>();
  function disconnect(peer: WebSocket) {
    if (peer !== current) return;
    current = undefined;
    for (const finish of pending.values()) finish(Error('RPC connection closed'));
    peer.terminate();
  }
  signal.addEventListener('abort', () => { if (current) disconnect(current); }, { once: true });
  function connect() {
    const peer = new WebSocket(endpoint, {
      headers: token ? { Authorization: `Bearer ${token}` } : {}, handshakeTimeout: 10000,
      maxPayload: max_bytes + 1024, perMessageDeflate: false,
    });
    current = peer;
    const queue = new Map<number, string>();
    peer.on('open', () => {
      for (const [seq, payload] of queue) if (pending.has(seq)) peer.send(payload);
      queue.clear();
    });
    peer.on('message', raw => {
      if (peer !== current) return;
      try {
        const { seq, error, result } = reply.parse(JSON.parse(raw.toString()));
        pending.get(seq)?.(error ? Error(error) : undefined, result);
      } catch { disconnect(peer); }
    });
    peer.on('error', () => disconnect(peer));
    peer.on('close', () => disconnect(peer));
    return { peer, queue };
  }
  let connection: ReturnType<typeof connect> | undefined;
  return async input => {
    signal.throwIfAborted();
    if (pending.size >= max_pending) throw Error('RPC queue full');
    const seq = ++counter;
    const payload = JSON.stringify({ seq, input });
    if (Buffer.byteLength(payload) > max_bytes) throw Error('RPC request too large');
    if (!current || !connection) connection = connect();
    const { peer, queue } = connection;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => pending.get(seq)?.(Error('RPC timeout')), 15000);
      pending.set(seq, (error, result) => {
        clearTimeout(timer);
        pending.delete(seq);
        queue.delete(seq);
        if (error) reject(error); else resolve(result);
      });
      if (peer.readyState === WebSocket.CONNECTING) queue.set(seq, payload);
      else if (peer.readyState === WebSocket.OPEN) peer.send(payload);
      else disconnect(peer);
    });
  };
}
