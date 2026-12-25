/** 工程网络出口：固定 TLS 端点和实际连接地址。只接受有界 JSON，不跟随重定向。 */
import { Resolver } from "node:dns/promises";
import { get } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { WebSocket } from "ws";
import { z } from "zod";
import type { BlockJsonValue } from "../index.js";

const excluded = new BlockList();
for (const cidr of ["0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16",
  "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16",
  "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/3", "168.63.129.16/32"]) {
  const [address, prefix] = cidr.split("/");
  excluded.addSubnet(address!, Number(prefix));
}

/** 端点使用显式路径，不允许嵌入参数、认证信息或地址字面量。 */
export function endpoint(protocol: "https:" | "wss:") {
  return z.strictObject({
    url: z.string().max(512).refine(value => {
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return url.protocol === protocol && !isIP(url.hostname) && /^[a-z0-9.-]+\.[a-z]{2,}$/u.test(url.hostname)
        && /^\/[a-zA-Z0-9/_.~-]*$/u.test(url.pathname) && value === `${protocol}//${url.hostname}${url.pathname}`;
    }, "Expected a fixed public TLS endpoint with an explicit path"),
    bearer: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u).optional(),
  });
}
export type ProjectEndpoint = z.infer<ReturnType<typeof endpoint>>;
const limit = 65536;

/** 宿主内部的最小连接契约。SDK 的声明不能把 ws 的 Node 全局类型带进浏览器。 */
interface ProjectSocket {
  /** 握手、关闭或错误只监听一次。 */
  once(event: "open" | "close" | "error", listener: () => void): void;
  /** 文本帧由宿主解析；二进制帧不会送入工程。 */
  on(event: "message", listener: (raw: { toString(): string }, binary: boolean) => void): void;
  /** 只在握手完成后发送一次订阅帧。 */
  send(text: string, done: (error?: Error) => void): void;
  /** 订阅结束或协议不匹配时立即关闭。 */
  terminate(): void;
}

/** 由宿主按已批准项目和固定目标解析请求凭据。 */
export type ProjectBearer = (block: string, version: string, url: string, alias: string) => string | undefined;

/** 仅宿主按工程、版本、目标和别名决定是否提供认证。Worker 不持有网络对象。 */
export class ProjectNetwork {
  constructor(private readonly bearer?: ProjectBearer) {}

  private async options(target: ProjectEndpoint, block: string, version: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const host = new URL(target.url).hostname;
    const token = target.bearer ? this.bearer?.(block, version, target.url, target.bearer) : undefined;
    if (target.bearer && (!token || !/^[a-zA-Z0-9._~+\/=-]{1,4096}$/u.test(token))) throw new Error("project_bearer_unavailable");
    const resolver = new Resolver({ timeout: 3000, tries: 2 });
    const cancel = () => resolver.cancel();
    signal.addEventListener("abort", cancel, { once: true });
    const addresses = await resolver.resolve4(host).finally(() => signal.removeEventListener("abort", cancel));
    signal.throwIfAborted();
    const address = addresses.find(ip => isIP(ip) === 4 && !excluded.check(ip));
    if (!address) throw new Error("project_address_denied");
    const lookup: LookupFunction = (_host, _options, done) => done(null, address, 4);
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    return { family: 4, servername: host, rejectUnauthorized: true, signal, headers, lookup };
  }

  /** 查询参数只取自宿主校验的动作输入。 */
  async get(target: ProjectEndpoint, block: string, version: string, input: BlockJsonValue, signal: AbortSignal): Promise<BlockJsonValue> {
    try {
      const url = new URL(target.url);
      for (const [key, value] of Object.entries(input ?? {})) url.searchParams.set(key, String(value));
      if (url.href.length > 4096) throw new Error();
      const options = await this.options(target, block, version, signal);
      return await new Promise<BlockJsonValue>((resolve, reject) => {
        const request = get(url, { ...options, agent: false }, response => {
          response.on("error", reject);
          if (response.statusCode !== 200) { response.destroy(); reject(); return; }
          const chunks: Buffer[] = [];
          let size = 0;
          response.on("data", (chunk: Buffer) => {
            if ((size += chunk.length) > limit) { response.destroy(); reject(); return; }
            chunks.push(chunk);
          });
          response.on("end", () => {
            try { resolve(z.json().parse(JSON.parse(Buffer.concat(chunks).toString()))); }
            catch { reject(); }
          });
        });
        request.on("error", reject);
        request.on("upgrade", (_response, socket) => { socket.destroy(); reject(); });
      });
    } catch { throw new Error("project_http_failed"); }
  }

  /** 长连接的生命周期由事件源管理。 */
  async connect(target: ProjectEndpoint, block: string, version: string, signal: AbortSignal): Promise<ProjectSocket> {
    try {
      const options = await this.options(target, block, version, signal);
      const socket = new WebSocket(target.url, { ...options, agent: false, followRedirects: false,
        perMessageDeflate: false, maxPayload: limit, handshakeTimeout: 10000 });
      socket.on("error", () => socket.terminate());
      return socket;
    } catch { throw new Error("project_websocket_failed"); }
  }
}
export type NetworkPort = Pick<ProjectNetwork, "get" | "connect">;
