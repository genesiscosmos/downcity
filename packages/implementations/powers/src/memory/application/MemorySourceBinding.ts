/** 语义任务的内部计算材料捕获与敏感文本检查；普通记录写入不依赖此模块。 */
import type { SessionText } from "@downcity/agent/session";
import type { MemorySource } from "../types/MemoryRecord.js";
import { canonical_memory_json, memory_hash } from "../storage/MemoryRecordStore.js";
import { assert_memory_text_safe } from "../runtime/MemorySensitiveText.js";

/** 把已获准捕获文本固化为来源；调用方仅为可信宿主模块。 */
export function capture_memory_source(input: Omit<MemorySource, "source_id" | "content_hash" | "captured_at">, text: string): MemorySource {
  assert_memory_text_safe(text);
  if (input.excerpt !== undefined) assert_memory_text_safe(input.excerpt);
  const content_hash = `sha256:${memory_hash(text)}`;
  return { ...input, source_id: `src_${memory_hash(canonical_memory_json([input.source_type, input.role, input.locator, content_hash]))}`,
    content_hash, captured_at: new Date().toISOString() };
}
/** 将宿主认证的独立正文范围固化；不解析 Message、工具 Part 或模型提供的角色。 */
export function capture_session_text(agent_id: string, session_type: string, session_id: string, body: SessionText): MemorySource {
  if (body.session_id !== session_id || !body.message_id || !body.part_id || !["user", "agent"].includes(body.role)
    || !/^(text|content\.\d+\.text)$/.test(body.field)
    || !Number.isSafeInteger(body.start_offset) || body.start_offset < 0 || body.end_offset !== body.start_offset + body.text.length) throw new Error("SOURCE_IDENTITY_OR_RANGE_INVALID");
  if (!body.text || Array.from(body.text).length > 12_000) throw new Error("SOURCE_BUDGET_EXCEEDED: select a bounded continuous excerpt");
  return capture_memory_source({ source_type: "session_message", role: body.role, excerpt: body.text, locator: {
    agent_id, session_type, session_id, message_id: body.message_id, part_id: body.part_id,
    field: body.field, start_offset: body.start_offset, end_offset: body.end_offset,
  }, note: "Captured a continuous canonical user/agent body text range" }, body.text);
}

/** 连续分页不能把跨片段的凭据模式拆开；仅合并同字段的相邻范围用于检查。 */
export function assert_contiguous_sources_safe(sources: MemorySource[]): void {
  let key = "";
  let end_offset = 0;
  let text = "";
  for (const source of sources) {
    const locator = source.locator;
    if (source.source_type !== "session_message" || !locator || !("message_id" in locator)) continue;
    const next_key = canonical_memory_json([locator.agent_id, locator.session_id, locator.message_id, locator.part_id, locator.field]);
    if (next_key !== key || locator.start_offset !== end_offset) {
      assert_memory_text_safe(text);
      text = "";
    }
    text += source.excerpt ?? "";
    key = next_key; end_offset = locator.end_offset;
  }
  assert_memory_text_safe(text);
}
