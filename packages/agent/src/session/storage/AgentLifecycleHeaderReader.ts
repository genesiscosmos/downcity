/** 只读日志的首行生命周期证据；最多读取 16 KiB，不解析或回退到完整消息快照。 */
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import type { AgentLifecycleHeader } from "../../types/agent/AgentLifecycleHeader.js";
import { AGENT_LIFECYCLE_HEADER_BYTES } from "../../agent/AgentLifecycleHeader.js";

/** 旧格式与损坏头均是明确证据缺口，不等价于空闲。 */
export async function read_agent_lifecycle_header(file_path: string, kind: AgentLifecycleHeader["kind"], expected_record_id?: string): Promise<AgentLifecycleHeader> {
  const handle = await fs.open(file_path, "r");
  try {
    const prefix = Buffer.alloc(AGENT_LIFECYCLE_HEADER_BYTES);
    const { bytesRead: bytes_read } = await handle.read(prefix, 0, prefix.length, 0);
    const text = prefix.subarray(0, bytes_read).toString("utf8");
    const end = text.indexOf("\n");
    if (end < 0 || !text.startsWith('{"lifecycle_header":')) throw new Error("lifecycle_header_missing");
    const line = text.slice(0, end);
    if (!line.endsWith(",")) throw new Error("lifecycle_header_invalid");
    const header = (JSON.parse(`${line.slice(0, -1)}}`) as { lifecycle_header: AgentLifecycleHeader }).lifecycle_header;
    if (header?.version !== 1 || header.kind !== kind || typeof header.pending !== "boolean" || !valid_id(header.record_id)
      || !Array.isArray(header.agent_ids) || !header.agent_ids.every(valid_id)
      || (kind === "completion" && (!valid_id(header.session_id) || !valid_id(header.turn_id)))
      || (kind === "completion" && header.record_id !== `completion:${header.session_id}:${header.turn_id}`)
      || (expected_record_id !== undefined && header.record_id !== expected_record_id)) throw new Error("lifecycle_header_invalid");
    return header;
  } finally { await handle.close(); }
}

/** 同一个稳定哈希地址供预检及目标 Turn 的精确查询使用。 */
export function lifecycle_record_key(record_id: string): string { return createHash("sha256").update(record_id).digest("hex"); }
function valid_id(value: unknown): value is string { return typeof value === "string" && value.trim().length > 0; }
