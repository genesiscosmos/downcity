/** 共享 JSON 传输。每次重连创建新接收器，调用方决定连接的生命周期和消息归属。 */
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import type { BlockJsonValue } from "../index.js";
import type { NetworkPort } from "./ProjectNetwork.js";

export async function listen_socket(signal: AbortSignal, open: () => ReturnType<NetworkPort["connect"]>,
  prepare: () => Promise<{
    /** 由宿主发送一次的订阅帧，null 表示不发送。 */
    frame: BlockJsonValue;
    /** 消息抵达时固定接收者，串行执行时检查连接是否已经失效。 */
    capture(): (message: BlockJsonValue, connection: AbortSignal) => Promise<void>;
  }>) {
  let delay = 1000;
  while (!signal.aborted) {
    try {
      const { frame, capture } = await prepare();
      signal.throwIfAborted();
      const socket = await open();
      if (signal.aborted) { socket.terminate(); return; }
      await new Promise<void>(resolve => {
        // 连接代次隔离：重连从空状态开始，关闭后迟到的 Worker 结果直接丢弃。
        const connection = new AbortController();
        let ended = false;
        let queued = 0;
        let pending = Promise.resolve();
        const close = () => {
          if (ended) return;
          ended = true;
          connection.abort();
          signal.removeEventListener("abort", close);
          socket.terminate();
          resolve();
        };
        signal.addEventListener("abort", close, { once: true });
        socket.once("close", close);
        socket.once("error", close);
        socket.once("open", () => {
          try {
            if (frame !== null && !ended) socket.send(JSON.stringify(frame), error => { if (error) close(); });
          } catch { close(); }
        });
        socket.on("message", (raw, binary) => {
          if (ended) return;
          if (binary || ++queued > 16) return close();
          const receive = capture();
          pending = pending.then(async () => {
            if (ended) return;
            const text = raw.toString();
            if (Buffer.byteLength(text) > 65536) return close();
            await receive(z.json().parse(JSON.parse(text)), connection.signal);
            if (!ended) delay = 1000;
          }).catch(close).finally(() => { queued--; });
        });
      });
    } catch { /* 禁止向模型暴露原始请求和响应。 */ }
    if (signal.aborted) return;
    await wait(delay, undefined, { signal, ref: false }).catch(() => undefined);
    delay = Math.min(60000, delay * 2);
  }
}
