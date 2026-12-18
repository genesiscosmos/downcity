/** Workspace 工具写入与历史回读共享的小字段。只计已应用的编辑，不保留编辑内容。 */
import type { JsonObject, JsonValue, SessionAgentToolPart } from "@downcity/type";

function object(value?: JsonValue): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function lines(value?: JsonValue): number {
  if (typeof value !== "string" || !value) return 0;
  let count = 1;
  for (let i = 0; i < value.length; i++) if (value[i] === "\n") count++;
  return count;
}

/** 缺失结果与空列表分别表达，不把未知数量当作零。 */
export function workspace_tool_summary(part: Readonly<SessionAgentToolPart>): JsonObject {
  const input = object(part.input);
  const output = object(part.output);
  const facts: JsonObject = {};
  const target = part.tool_name === "grep" ? input.query ?? input.pattern
    : part.tool_name === "find" ? input.pattern ?? input.glob : input.file_path ?? input.path;
  if (typeof target === "string") facts.target = target.slice(0, 240);
  const path = output.file_path ?? input.file_path ?? input.path;
  if (typeof path === "string" && path.length <= 2048) facts.file_path = path;
  if (typeof output.success === "boolean") facts.success = output.success;
  if (output.success !== true) return facts;
  const items = part.tool_name === "grep" ? output.matches : output.files;
  if (Array.isArray(items)) { facts.count = items.length; facts.truncated = output.truncated === true; }
  if (part.tool_name === "write" && typeof output.lines_written === "number") {
    facts.additions = output.lines_written;
    facts.deletions = 0;
  }
  if (part.tool_name === "edit" && Array.isArray(output.details) && Array.isArray(input.edits)) {
    let additions = 0, deletions = 0;
    for (const entry of output.details) {
      const { status, index } = object(entry);
      if (status !== "applied" || typeof index !== "number") continue;
      const pair = object(input.edits[index]);
      additions += lines(pair.new_text);
      deletions += lines(pair.old_text);
    }
    if (additions || deletions) { facts.additions = additions; facts.deletions = deletions; }
  }
  return facts;
}
