/**
 * 有界、按需消费的 SSE framing。每次只解码至多 16 KiB，严格拒绝非法 UTF-8；
 * 单帧 1 MiB、单次响应 16 MiB，覆盖工具参数与 opaque item 的累计内存边界。
 */
import type { UpstreamSSEFrame } from "../../../types/StandardAIProtocol.js";
import { stream_error } from "./Codec.js";

/** 在消费方索取下一帧时才继续读取；清理由 transport 唯一拥有。 */
export async function* read_sse_frames(reader: ReadableStreamDefaultReader<Uint8Array>): AsyncGenerator<UpstreamSSEFrame> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  let pending_cr = false;
  let total_bytes = 0;
  let frames = 0;
  while (true) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try { chunk = await reader.read(); }
    catch (error) {
      const message = error instanceof Error && error.message.trim() ? error.message : "Model provider stream could not be read to completion";
      throw stream_error("transport_error", message, "read");
    }
    if (!chunk.done) {
      total_bytes += chunk.value.byteLength;
      if (total_bytes > 16 * 1024 * 1024) throw stream_error("provider_error", "Model provider stream exceeds cumulative size limit");
    }
    const bytes = chunk.done ? new Uint8Array() : chunk.value;
    for (let offset = 0; offset < bytes.byteLength || chunk.done && offset === 0; offset += 16 * 1024) {
      let text: string;
      try { text = chunk.done ? decoder.decode() : decoder.decode(bytes.subarray(offset, offset + 16 * 1024), { stream: true }); }
      catch { throw stream_error("provider_error", "Model provider returned invalid UTF-8"); }
      if (pending_cr) { text = "\r" + text; pending_cr = false; }
      if (!chunk.done && text.endsWith("\r")) { text = text.slice(0, -1); pending_cr = true; }
      buffer += text.replace(/\r\n|\r/gu, "\n");
      let boundary: number;
      while ((boundary = buffer.indexOf("\n\n")) >= 0) {
        if (boundary > 1024 * 1024) throw stream_error("provider_error", "Model provider SSE frame exceeds size limit");
        const block = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
        let event = ""; const data: string[] = [];
        for (const line of block.split("\n")) {
          if (line === "data") data.push("");
          else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /u, ""));
          else if (line.startsWith("event:")) event = line.slice(6).replace(/^ /u, "");
        }
        if (++frames > 100_000) throw stream_error("provider_error", "Model provider stream exceeds event limit");
        if (data.length) yield { event, data: data.join("\n") };
      }
      if (buffer.length > 1024 * 1024) throw stream_error("provider_error", "Model provider SSE frame exceeds size limit");
      if (chunk.done) break;
    }
    if (chunk.done) {
      if (buffer.trim()) throw stream_error("transport_error", "Model provider stream ended with an incomplete SSE event", "read");
      return;
    }
  }
}
