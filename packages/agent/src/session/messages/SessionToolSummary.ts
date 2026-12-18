/**
 * 工具摘要只服务阅读。白名单重建 Part，避免新增的 canonical 字段自动进入列表。
 * 展示扩展没有执行上下文；异常、循环引用或超限时回退为身份和状态，不中断工具提交。
 */
import type { JsonObject, SessionAgentToolPart, SessionToolSummarizer } from "@downcity/type";

/** 保持工具自定义的 JSON 语义，并断开对正文对象的引用。 */
export function tool_summary_facts(part: SessionAgentToolPart, summarize?: SessionToolSummarizer): JsonObject | undefined {
  try {
    const facts = summarize ? summarize(part) : part.summary;
    if (!facts || typeof facts !== "object" || Array.isArray(facts)) return;
    const encoded = JSON.stringify(facts);
    if (Buffer.byteLength(encoded) > 8192) return;
    const copy = JSON.parse(encoded);
    return copy && typeof copy === "object" && !Array.isArray(copy) ? copy : undefined;
  } catch { /* 摘要不可用时仍可精确读取原始 Part。 */ }
  return undefined;
}

/** 对分页、实时消息和增量更新采用相同的展示字段边界。 */
export function summarize_session_tool(part: SessionAgentToolPart, summarize?: SessionToolSummarizer): SessionAgentToolPart {
  const { part_id, sequence, step_id, tool_call_id, tool_name, state, title, interactions } = part;
  const summary = tool_summary_facts(part, summarize);
  return {
    type: "tool", detail: "summary", part_id, sequence, tool_call_id, tool_name, state,
    ...(step_id ? { step_id } : {}), ...(summary ? { summary } : {}),
    ...(title ? { title: title.slice(0, 240) } : {}), ...(interactions ? { interactions } : {}),
  };
}
