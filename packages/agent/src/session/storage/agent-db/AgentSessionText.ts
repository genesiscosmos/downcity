/**
 * canonical Session 正文的 SQLite 查询投影。
 *
 * 先在 SQL 中排除非正文 Part，再读取获准字段的长度、身份和连续小片段。
 * 工具 JSON 不经过解码、Worker 或 City；Input 身份只使用自身的可信 meta。
 * 分页固定消息与稳定 Part 水位，长正文按 Unicode 字符切分，公开范围使用 UTF-16。
 */
import type { SessionSqlValue } from "@/types/store/SessionSql.js";
import type { SessionText, SessionTextRead, SessionTextRow, SessionTextBoundary, SessionTextCursor, SessionTextPage, SessionTextPageInput } from "@/types/store/SessionText.js";
import type { SessionSqlOwner } from "./SessionSqlOwner.js";
import { AgentSessionCatalog } from "./AgentSessionCatalog.js";

/** 只在存储拥有者线程执行，不自行创建连接或维护另一份事实源。 */
export class AgentSessionText {
  constructor(private readonly owner: SessionSqlOwner) {}

  /** 精确读取指定正文；不会先读最近消息，也不会返回原始 Message 聚合。 */
  read(session_id: string, input: SessionTextRead): SessionText | null {
    const max_bytes = bounded(input.max_bytes, 256_000, 1_048_576);
    if (!input.message_id || input.field !== undefined && !/^(text|content\.\d+\.text)$/.test(input.field)) throw new Error("session_text_selector_invalid");
    const ranged = input.start_offset !== undefined || input.end_offset !== undefined;
    if (ranged && (input.excerpt !== undefined || !integer(input.start_offset) || !integer(input.end_offset)
      || input.end_offset! <= input.start_offset!)) throw new Error("session_text_range_invalid");
    if (ranged && input.end_offset! - input.start_offset! > max_bytes) throw new Error("session_text_budget_exceeded");
    if (input.excerpt !== undefined && (!input.excerpt || Buffer.byteLength(input.excerpt, "utf8") > max_bytes)) throw new Error("session_text_budget_exceeded");
    return this.owner.read(() => {
      const session_key = new AgentSessionCatalog(this.owner).by_session_id(session_id).session_key;
      const query = this.bodies(session_key, input.message_id, undefined, undefined, input.part_id);
      const filters = `${input.part_id ? " AND part_id = ?" : ""}${input.field ? " AND field = ?" : ""}`;
      const args: SessionSqlValue[] = [...query.args, ...(input.part_id ? [input.part_id] : []), ...(input.field ? [input.field] : [])];
      const rows = this.owner.database.prepare(`${query.sql} SELECT ${this.columns()} FROM bodies WHERE 1 = 1${filters} LIMIT 2`).all(...args) as unknown as SessionTextRow[];
      if (!rows.length) return null;
      if (rows.length !== 1) throw new Error("session_text_field_required");
      const row = rows[0]!;
      let start_byte = 0;
      let start_offset = 0;
      let length_bytes = row.text_bytes;
      if (input.excerpt !== undefined) {
        const found = this.owner.database.prepare(`${query.sql} SELECT instr(CAST(body AS BLOB), CAST(? AS BLOB)) AS position FROM bodies WHERE part_id = ? AND field = ?`)
          .get(...query.args, input.excerpt, row.part_id, row.field);
        start_byte = Number(found?.position ?? 0) - 1;
        if (start_byte < 0) throw new Error("session_text_excerpt_mismatch");
        start_offset = this.utf16_offset(session_key, row, start_byte);
        length_bytes = Buffer.byteLength(input.excerpt, "utf8");
      } else if (ranged) {
        [start_byte, length_bytes] = this.utf8_range(session_key, row, input.start_offset!, input.end_offset!);
        start_offset = input.start_offset!;
      }
      // 先在 SQL 投影中确认实际字节长度，超限正文不会进入 Worker 返回值。
      if (length_bytes > max_bytes) throw new Error("session_text_budget_exceeded");
      const text = this.chunk(session_key, row, start_byte, length_bytes);
      if (Buffer.byteLength(text, "utf8") > max_bytes) throw new Error("session_text_budget_exceeded");
      return this.capture(session_id, row, text, start_offset);
    });
  }

  /** 固定窗口逐正文分页；工具大消息既不占文本预算，也不会跨过存储边界。 */
  page(session_id: string, input: SessionTextPageInput = {}): SessionTextPage {
    const max_bytes = bounded(input.max_bytes, 65_536, 1_048_576);
    if (max_bytes < 4) throw new Error("session_text_budget_invalid");
    const limit = bounded(input.limit, 100, 100);
    const max_messages = bounded(input.max_messages, 30, 100);
    return this.owner.read(() => {
      const session_key = new AgentSessionCatalog(this.owner).by_session_id(session_id).session_key;
      const window = input.cursor?.window ?? this.window(session_key, max_messages, input.turn_id);
      const cursor: SessionTextCursor = input.cursor ? structuredClone(input.cursor) : {
        session_id, window, message_index: 0, part_sequence: 0, content_index: -1, byte_offset: 0, text_offset: 0,
      };
      this.validate_cursor(session_id, cursor);
      const items: SessionText[] = [];
      let bytes = 0;
      while (cursor.message_index < window.length) {
        const boundary = window[cursor.message_index]!;
        this.validate_boundary(session_key, boundary);
        const query = this.bodies(session_key, boundary.message_id, boundary.through_part_sequence, boundary.stable_part_sequence);
        const row = this.owner.database.prepare(`${query.sql} SELECT ${this.columns()} FROM bodies
          WHERE (part_sequence, content_index) >= (?, ?) ${input.user_only ? "AND role = 'user'" : ""}
          ORDER BY part_sequence, content_index LIMIT 1`)
          .get(...query.args, cursor.part_sequence, cursor.content_index) as unknown as SessionTextRow | undefined;
        if (!row) {
          cursor.message_index++;
          cursor.part_sequence = 0; cursor.content_index = -1; cursor.byte_offset = 0; cursor.text_offset = 0;
          continue;
        }
        if (row.part_sequence !== cursor.part_sequence || row.content_index !== cursor.content_index) {
          cursor.part_sequence = row.part_sequence; cursor.content_index = row.content_index;
          cursor.byte_offset = 0; cursor.text_offset = 0;
        }
        if (cursor.byte_offset > row.text_bytes || cursor.byte_offset > 0 && this.utf16_offset(session_key, row, cursor.byte_offset) !== cursor.text_offset) throw new Error("session_text_cursor_invalid");
        if (cursor.byte_offset >= row.text_bytes) {
          cursor.content_index++;
          cursor.byte_offset = 0; cursor.text_offset = 0;
          continue;
        }
        if (bytes === max_bytes || items.length >= limit) return { items, bytes, window, next_cursor: cursor };
        const text = this.chunk(session_key, row, cursor.byte_offset, Math.min(12_000, max_bytes - bytes));
        const used = Buffer.byteLength(text, "utf8");
        if (!text) return { items, bytes, window, next_cursor: cursor };
        items.push(this.capture(session_id, row, text, cursor.text_offset));
        bytes += used;
        cursor.byte_offset += used;
        cursor.text_offset += text.length;
      }
      return { items, bytes, window };
    });
  }

  /** SQL 只投影普通正文和真实用户 Input 子文本，禁止从工具输出推导身份。 */
  private bodies(session_key: number, message_id: string, through_part_sequence?: number, stable_part_sequence?: number, part_id?: string) {
    return {
      sql: `WITH body_parts AS MATERIALIZED (
        SELECT m.message_id, m.sequence AS message_sequence, m.turn_id, m.role AS message_role,
          CASE WHEN json_type(m.meta, '$.from.user_id') = 'text' AND length(trim(json_extract(m.meta, '$.from.user_id'))) > 0
            THEN json_extract(m.meta, '$.from.kind') END AS message_actor,
          p.part_id, p.sequence AS part_sequence, p.type, p.content
        FROM messages m JOIN message_parts p USING(session_key, message_id)
        WHERE m.session_key = ? AND m.message_id = ? AND p.type IN ('text', 'input')
          AND (m.role = 'user' OR p.type = 'input' OR p.sequence <= ${stable_part_sequence === undefined ? "m.stable_part_sequence" : "?"})
          ${through_part_sequence === undefined ? "" : "AND p.sequence <= ?"}
          ${part_id === undefined ? "" : "AND p.part_id = ?"}
      ), bodies AS (
        SELECT message_id, message_sequence, turn_id, part_id, part_sequence, -1 AS content_index,
          'text' AS field, message_role AS role, json_extract(content, '$.text') AS body
        FROM body_parts WHERE type = 'text' AND (message_role = 'agent' OR message_role = 'user' AND message_actor = 'user')
        UNION ALL
        SELECT p.message_id, p.message_sequence, p.turn_id, p.part_id, p.part_sequence, CAST(item.key AS INTEGER),
          'content.' || item.key || '.text', 'user', json_extract(item.value, '$.text')
        FROM body_parts p JOIN json_each(p.content, '$.content') item
        WHERE p.type = 'input' AND json_extract(p.content, '$.meta.from.kind') = 'user'
          AND json_type(p.content, '$.meta.from.user_id') = 'text' AND length(trim(json_extract(p.content, '$.meta.from.user_id'))) > 0
          AND json_extract(item.value, '$.type') = 'text'
      )`,
      args: [session_key, message_id, ...(stable_part_sequence === undefined ? [] : [stable_part_sequence]), ...(through_part_sequence === undefined ? [] : [through_part_sequence]), ...(part_id === undefined ? [] : [part_id])] as SessionSqlValue[],
    };
  }

  private columns(): string {
    return "message_id, message_sequence, turn_id, part_id, part_sequence, content_index, field, role, length(CAST(body AS BLOB)) AS text_bytes";
  }

  /** BLOB 范围读取保留 NUL；增量解码只返回完整 UTF-8 字符，不制造替换字符。 */
  private chunk(session_key: number, row: SessionTextRow, offset: number, length: number): string {
    const query = this.bodies(session_key, row.message_id, undefined, undefined, row.part_id);
    const result = this.owner.database.prepare(`${query.sql} SELECT substr(CAST(body AS BLOB), ?, ?) AS bytes FROM bodies WHERE part_id = ? AND field = ?`)
      .get(...query.args, offset + 1, length, row.part_id, row.field);
    if (!(result?.bytes instanceof Uint8Array)) throw new Error("session_text_changed");
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(result.bytes, { stream: true });
  }

  /** UTF-8 到公开 UTF-16 偏移的转换，分块累计避免装载长前缀。 */
  private utf16_offset(session_key: number, row: SessionTextRow, end_byte: number): number {
    let result = 0;
    for (let offset = 0; offset < end_byte;) {
      const text = this.chunk(session_key, row, offset, Math.min(4096, end_byte - offset));
      if (!text) throw new Error("session_text_range_invalid");
      result += text.length; offset += Buffer.byteLength(text, "utf8");
    }
    return result;
  }

  /** 验证 UTF-16 范围并转成 UTF-8 字节范围；不拆 surrogate pair、不默默截断。 */
  private utf8_range(session_key: number, row: SessionTextRow, start: number, end: number): [number, number] {
    let utf16 = 0;
    let bytes = 0;
    let start_byte: number | undefined;
    while (bytes < row.text_bytes) {
      const text = this.chunk(session_key, row, bytes, Math.min(4096, row.text_bytes - bytes));
      if (!text) throw new Error("session_text_range_invalid");
      for (const character of text) {
        if (utf16 === start) start_byte = bytes;
        if (utf16 === end && start_byte !== undefined) return [start_byte, bytes - start_byte];
        utf16 += character.length; bytes += Buffer.byteLength(character, "utf8");
        if (utf16 > start && start_byte === undefined || utf16 > end) throw new Error("session_text_range_invalid");
      }
    }
    if (utf16 === end && start_byte !== undefined) return [start_byte, bytes - start_byte];
    throw new Error("session_text_range_invalid");
  }

  private capture(session_id: string, row: SessionTextRow, text: string, start_offset: number): SessionText {
    return { session_id, message_id: row.message_id, message_sequence: row.message_sequence, turn_id: row.turn_id,
      part_id: row.part_id, part_sequence: row.part_sequence, field: row.field, role: row.role, text,
      start_offset, end_offset: start_offset + text.length };
  }

  private window(session_key: number, limit: number, turn_id?: string): SessionTextBoundary[] {
    return (this.owner.database.prepare(`SELECT m.message_id, m.sequence, m.revision,
      CASE WHEN m.role = 'agent' THEN m.stable_part_sequence ELSE
        COALESCE((SELECT MAX(p.sequence) FROM message_parts p WHERE p.session_key = m.session_key AND p.message_id = m.message_id), 0)
      END AS stable_part_sequence,
      CASE WHEN m.role = 'agent' THEN MAX(m.stable_part_sequence,
        COALESCE((SELECT MAX(p.sequence) FROM message_parts p WHERE p.session_key = m.session_key AND p.message_id = m.message_id AND p.type = 'input'), 0))
        ELSE COALESCE((SELECT MAX(p.sequence) FROM message_parts p WHERE p.session_key = m.session_key AND p.message_id = m.message_id), 0)
      END AS through_part_sequence FROM messages m WHERE m.session_key = ? ${turn_id ? "AND m.turn_id = ?" : ""}
      ORDER BY m.sequence DESC LIMIT ?`).all(session_key, ...(turn_id ? [turn_id] : []), limit) as unknown as SessionTextBoundary[]).reverse();
  }

  private validate_boundary(session_key: number, boundary: SessionTextBoundary): void {
    const row = this.owner.database.prepare("SELECT sequence, revision, role, stable_part_sequence FROM messages WHERE session_key = ? AND message_id = ?").get(session_key, boundary.message_id);
    if (Number(row?.sequence) !== boundary.sequence || row?.role === "user" && Number(row.revision) !== boundary.revision
      || row?.role === "agent" && (boundary.stable_part_sequence > Number(row.stable_part_sequence)
        || boundary.through_part_sequence > boundary.stable_part_sequence && Number(row.revision) !== boundary.revision)) throw new Error("session_text_window_changed");
  }

  private validate_cursor(session_id: string, cursor: SessionTextCursor): void {
    if (cursor.session_id !== session_id || !Array.isArray(cursor.window) || cursor.window.length > 100
      || ![cursor.message_index, cursor.part_sequence, cursor.byte_offset, cursor.text_offset].every(integer)
      || !Number.isSafeInteger(cursor.content_index) || cursor.content_index < -1 || cursor.message_index > cursor.window.length) throw new Error("session_text_cursor_invalid");
    let previous = 0;
    for (const boundary of cursor.window) {
      if (!boundary.message_id || !integer(boundary.sequence) || boundary.sequence <= previous || !integer(boundary.through_part_sequence) || !integer(boundary.stable_part_sequence) || boundary.stable_part_sequence > boundary.through_part_sequence || !integer(boundary.revision) || boundary.revision < 1) throw new Error("session_text_cursor_invalid");
      previous = boundary.sequence;
    }
  }
}

/** 所有限额显式校验，不默默扩大请求范围。 */
function bounded(value: number | undefined, fallback: number, maximum: number): number {
  const result = value ?? fallback;
  if (!integer(result) || result < 1 || result > maximum) throw new Error("session_text_budget_invalid");
  return result;
}
function integer(value: number | undefined): value is number { return Number.isSafeInteger(value) && value! >= 0; }
