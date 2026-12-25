/** 本机 Session 工具读取边界。摘要与按版本展开的详情在进入管理通道之前过滤。 */
import { createHash as create_hash } from 'node:crypto';
import { project_tool_result } from '@downcity/agent';
import type { JsonObject, JsonValue, SessionAgentToolPart } from '@downcity/type';
import { shell_send_display } from '../../block/renderer/ShellDisplay.js';
import { workspace_tool_summary } from '../../workspace/tool/ToolSummary.js';

/** 仅允许展示字段通过管理连接。 */
type ToolDetail = Pick<SessionAgentToolPart, 'type' | 'part_id' | 'sequence' | 'tool_name' | 'tool_call_id' | 'state' | 'input' | 'output' | 'error' | 'interactions'>;

function object(value?: JsonValue): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

/** 终态沿用已校验的结果引用，不哈希完整输出；其他 Part 的更新不会使当前详情失效。 */
export function tool_version(part: SessionAgentToolPart): string {
  return create_hash("sha256").update(JSON.stringify([part.part_id, part.sequence, part.tool_call_id, part.tool_name,
    part.state, part.result_ref, part.input, part.error, part.interactions?.map(item => [item.interaction_id, item.status])])).digest("base64url");
}

/** 已安装的官方 Block 使用与 Renderer 完全相同的 describe，不在主进程运行外部插件。 */
export function session_tool_summary(part: Readonly<SessionAgentToolPart>, describe?: (part: Readonly<SessionAgentToolPart>) => JsonObject): JsonObject {
  const input = object(part.input);
  const output = object(part.output);
  const facts: JsonObject = { version: tool_version(part), input_characters: part.input_text?.length ?? 0 };
  if (typeof output.success === "boolean") facts.success = output.success;
  if (typeof output.status === "string") facts.status = output.status.slice(0, 64);
  if (typeof input.action === "string") facts.action = input.action.slice(0, 128);
  if (["read", "write", "edit", "grep", "find"].includes(part.tool_name)) {
    return { ...workspace_tool_summary(part), ...facts };
  }
  if (part.tool_name === "ask_user" && typeof input.title === "string") facts.target = input.title.slice(0, 240);
  const description = describe?.(part);
  if (description) Object.assign(facts, description);
  else if (part.summary) facts.tool = part.summary;
  // 资源描述或插件摘要超限时仍保留精确读取版本和失败状态。
  if (Buffer.byteLength(JSON.stringify(facts)) > 8192) {
    delete facts.tool;
    delete facts.zh;
    delete facts.en;
  }
  return facts;
}

/** 限制嵌套宽度、深度与单字符串长度，整体还须满足 IPC 字节上限。 */
function bounded(value: JsonValue, depth = 0): JsonValue {
  if (typeof value === "string") return value.length > 48_000 ? value.slice(0, 48_000) + "…" : value;
  if (!value || typeof value !== "object") return value;
  if (depth >= 12) return "…";
  if (Array.isArray(value)) return value.slice(0, 100).map(item => bounded(item, depth + 1));
  return Object.fromEntries(Object.entries(value).slice(0, 100).map(([key, item]) => [key, bounded(item, depth + 1)]));
}

/** 仅复制详情所用字段。stdin 永不越过 IPC，先处理回显再截断。 */
export function session_tool_detail(part: SessionAgentToolPart): ToolDetail {
  const { type, part_id, sequence, tool_name, tool_call_id, state, interactions } = part;
  const detail: ToolDetail = { type, part_id, sequence, tool_name, tool_call_id, state, interactions };
  const input = object(part.input);
  if (tool_name === "shell" && input.action === "session_send") {
    Object.assign(detail, shell_send_display(part));
  } else {
    if (part.input !== undefined) detail.input = bounded(project_tool_result(part.input));
    const secret = tool_name === "ask_user" && [input.questions, ...(interactions ?? []).map(item => object(item.request.payload).questions)]
      .some(questions => Array.isArray(questions) && questions.some(item => object(item).type === "secret"));
    if (!secret && part.output !== undefined) detail.output = bounded(project_tool_result(part.output));
    if (!secret && part.error !== undefined) detail.error = part.error.slice(0, 48_000);
  }
  if (Buffer.byteLength(JSON.stringify(detail)) > 512 * 1024) throw new Error("session_tool_detail_too_large");
  return detail;
}
