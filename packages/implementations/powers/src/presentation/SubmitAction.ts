/** 真人 Presentation 操作入口：核对正式 canonical 来源后复用 Session prompt 接收与调度。 */
import { z } from "zod";
import { validate_presentation_action, type JsonValue } from "@downcity/type";
import type { PowerLifecycleContext } from "@downcity/city/power";

const identity = z.string().min(1).max(512);
const submission_schema = z.object({
  agent_id: identity, session_type: identity, session_id: identity,
  action: z.unknown(),
}).strict();

/** 输入路由由 Desktop 宿主绑定；页面数据不允许指定 actor、Turn 或调度策略。 */
export async function submit_presentation_action(host: PowerLifecycleContext, raw: unknown) {
  if (new TextEncoder().encode(JSON.stringify(raw)).byteLength > 32 * 1024) throw new Error("Presentation submission exceeds 32 KiB");
  const input = submission_schema.parse(raw);
  const action = input.action;
  validate_presentation_action(action);
  const message = await host.system.read_agent_session_message({ agent_id: input.agent_id, type: input.session_type, session_id: input.session_id, message_id: action.source_message_id, max_bytes: 512 * 1024 });
  const parts = message?.parts;
  const part = Array.isArray(parts) ? parts.find(value => value && typeof value === "object" && !Array.isArray(value) && value.part_id === action.source_part_id) : undefined;
  if (message?.role !== "agent" || !part || typeof part !== "object" || Array.isArray(part) || part.type !== "view" || part.power_id !== "presentation" || part.schema_version !== 2 || typeof part.source_tool_call_id !== "string") throw new Error("Action requires a canonical published Presentation view");
  const data = part.data;
  if (!data || typeof data !== "object" || Array.isArray(data) || data.format !== "openui-lang" || data.catalog_id !== "downcity.presentation.openui.v1" || typeof data.content !== "string") throw new Error("Unsupported Presentation source");
  const receipt = await host.system.prompt_agent_session({
    actor: { kind: "user", user_id: "local" }, agent_id: input.agent_id, type: input.session_type,
    session_id: input.session_id, request_id: action.request_id,
    query: [{ type: "data", data_type: "presentation_action", data_id: action.request_id, data: action as unknown as JsonValue }],
  });
  // 等待的是持久接收；finished 属于 Session 执行状态，不在此等待模型完成。
  return { accepted: true, session_id: receipt.session_id, turn_id: receipt.turn_id };
}
