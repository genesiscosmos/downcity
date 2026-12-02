/**
 * 本地 Group JSONL 的逆向有界读取。
 *
 * 游标记录排他的行首字节位置并绑定群与会话；追加不会改变已有游标。每次只读取
 * 足够组成一页和一个前瞻记录的 64 KiB 块，不建立全量索引、不读取完整日志。
 * 单条消息可能跨块，必须先拼齐原始字节再解码 UTF-8。调用方持有消息事务锁，
 * 因此不会观察到追加和 metadata 更新之间的中间状态。
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { FileSystem } from "@downcity/type";
import type { GroupMessage } from "@/types/group/Group.js";
import type { GroupMessagePageInput } from "@/types/group/GroupSessionStore.js";

/** 从受控本地文件中读取最近一页，结果保持持久追加顺序。 */
export async function read_group_message_page(files: FileSystem, file_path: string, group_id: string, session_id: string, message_count: number, input: GroupMessagePageInput) {
  const limit = input.limit ?? 64;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("Invalid Group message page limit");
  // LocalGroupSessionStore 使用 City 本地 StorageScope；真实路径仍须处于其根目录内。
  const root_path = await fs.realpath(files.root_path);
  const resolved_path = await fs.realpath(files.resolve_path(file_path));
  const relative_path = path.relative(root_path, resolved_path);
  if (relative_path === ".." || relative_path.startsWith(`..${path.sep}`) || path.isAbsolute(relative_path)) throw new Error("Group message file outside storage root");
  const file = await fs.open(resolved_path, "r");
  try {
    const size = (await file.stat()).size;
    let end = size;
    let sequence = message_count;
    if (input.before) {
      const cursor = JSON.parse(Buffer.from(input.before, "base64url").toString("utf8"));
      if (cursor.v !== 1 || cursor.group_id !== group_id || cursor.session_id !== session_id
        || !Number.isSafeInteger(cursor.before) || cursor.before < 0 || cursor.before > size
        || !Number.isSafeInteger(cursor.before_sequence) || cursor.before_sequence < 1 || cursor.before_sequence > message_count) throw new Error("Invalid Group message cursor");
      end = cursor.before;
      sequence = cursor.before_sequence - 1;
      if (end > 0) {
        const boundary = Buffer.alloc(1);
        await file.read(boundary, 0, 1, end - 1);
        if (boundary[0] !== 10) throw new Error("Invalid Group message cursor boundary");
      }
    }
    const rows: { /** 完整共享消息。 */ message: GroupMessage; /** 本条 JSONL 行的字节起点。 */ start: number }[] = [];
    let pending_chunks: Buffer[] = [];
    while (end > 0 && rows.length <= limit) {
      const start = Math.max(0, end - 65536);
      const chunk = Buffer.alloc(end - start);
      const { bytesRead: bytes_read } = await file.read(chunk, 0, chunk.length, start);
      if (bytes_read !== chunk.length) throw new Error("Group message file changed during page read");
      let line_end = chunk.length;
      for (let index = chunk.length - 1; index >= 0; index -= 1) {
        if (chunk[index] !== 10) continue;
        const line = Buffer.concat([chunk.subarray(index + 1, line_end), ...pending_chunks]).toString("utf8");
        pending_chunks = [];
        if (line.trim()) rows.push({ message: { ...parse_group_message(line, group_id), sequence: sequence-- }, start: start + index + 1 });
        line_end = index;
        if (rows.length > limit) break;
      }
      if (rows.length > limit) break;
      pending_chunks.unshift(chunk.subarray(0, line_end));
      end = start;
      if (end === 0) {
        const line = Buffer.concat(pending_chunks).toString("utf8");
        if (line.trim()) rows.push({ message: { ...parse_group_message(line, group_id), sequence: sequence-- }, start: 0 });
      }
    }
    const has_more = rows.length > limit;
    const page_rows = rows.slice(0, limit).reverse();
    return {
      messages: page_rows.map((row) => row.message),
      has_more,
      next_before: has_more ? Buffer.from(JSON.stringify({ v: 1, group_id, session_id, before: page_rows[0].start, before_sequence: page_rows[0].message.sequence })).toString("base64url") : undefined,
    };
  } finally { await file.close(); }
}

/** 防止跨群或损坏的持久记录进入页面。 */
function parse_group_message(line: string, group_id: string): GroupMessage {
  const message = JSON.parse(line) as GroupMessage;
  if (!message || message.group_id !== group_id || typeof message.id !== "string" || !message.id) throw new Error("Invalid Group message record");
  return message;
}
