/** 提交和图片反馈共用的正式来源。只读宿主存储，拒绝客户端预览和未发布的文本。 */
import type { BlockLifecycleContext } from "@downcity/city/block";
import { is_closed_iui_fence, iui_fence_source } from "@downcity/type";
import type { UIPublication } from "./types/Resources.js";
import { read_iui_content, read_ui_content } from "./ViewProtocol.js";

/** 从真实模型步骤恢复正文来源；历史工具视图沿用原调用标识。 */
export async function read_published_ui(
  host: BlockLifecycleContext,
  scope: Pick<UIPublication, "agent_id" | "session_type" | "session_id">,
  message_id: string,
  part_id: string,
) {
  const message = await host.system.read_agent_session_message({
    agent_id: scope.agent_id, type: scope.session_type, session_id: scope.session_id, message_id, max_bytes: 1024 * 1024,
  });
  if (message?.role !== "agent" || message.message_id !== message_id || message.session_id !== scope.session_id
    || typeof message.turn_id !== "string" || !message.turn_id || !Array.isArray(message.parts)) {
    throw new Error("Expected a canonical Agent message");
  }
  const part = message.parts.find(value => value && typeof value === "object" && !Array.isArray(value) && value.part_id === part_id);
  if (!part || typeof part !== "object" || Array.isArray(part) || part.type !== "view") throw new Error("Expected a published view");
  const iui = read_iui_content(part);
  const content = iui ?? read_ui_content(part);
  if (!content) throw new Error("Unsupported UI source");
  const tool_call_id = part.source_tool_call_id;
  if (tool_call_id === undefined) {
    const data = part.data;
    if (iui === undefined || typeof part.step_id !== "string" || !part.step_id
      || !data || typeof data !== "object" || Array.isArray(data) || typeof data.markdown !== "string"
      || !is_closed_iui_fence(data.markdown) || iui_fence_source(data.markdown) !== iui) {
      throw new Error("Invalid native IUI source");
    }
  } else if (typeof tool_call_id !== "string" || !tool_call_id.trim()) throw new Error("Invalid UI tool identity");
  const data = part.data;
  const policy = data && typeof data === "object" && !Array.isArray(data) ? data : {};
  const disabled = Array.isArray(policy.disabled) ? policy.disabled : [];
  return { turn_id: message.turn_id, tool_call_id, content, iui, disabled, invalid: policy.invalid === true };
}
