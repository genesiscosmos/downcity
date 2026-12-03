/**
 * Node 专用 HTTP 回环直连。不读取 HTTP_PROXY，不使用全局 dispatcher，不进行 DNS 解析。
 * hostname 仅为数值回环地址；HTTP 栈不自动跟随重定向，socket 实际目的地再次校验。
 */
import { request } from "node:http";
import { Readable } from "node:stream";

/** 仅供标准 Channel 明文回环调用；非 Node 运行时必须由可信宿主注入 fetch。 */
export async function loopback_fetch(url_text: string, init: RequestInit): Promise<Response> {
  const url = new URL(url_text);
  const hostname = url.hostname === "[::1]" ? "::1" : url.hostname;
  if (url.protocol !== "http:" || !["127.0.0.1", "::1"].includes(hostname)) throw new Error("Loopback connection required");
  return new Promise((resolve, reject) => {
    const req = request({ protocol: "http:", hostname, port: url.port, path: url.pathname,
      method: "POST", headers: Object.fromEntries(new Headers(init.headers)), agent: false,
      signal: init.signal ?? undefined,
    }, (res) => {
      const headers = new Headers();
      for (const [name, value] of Object.entries(res.headers)) {
        if (Array.isArray(value)) value.forEach((item) => headers.append(name, item));
        else if (value !== undefined) headers.set(name, value);
      }
      resolve(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, { status: res.statusCode ?? 502, headers }));
    });
    req.on("socket", (socket) => socket.once("connect", () => {
      if (socket.remoteAddress !== hostname) req.destroy(new Error("Loopback destination mismatch"));
    }));
    req.on("error", () => reject(new Error("Loopback connection failed")));
    req.end(init.body as string);
  });
}
