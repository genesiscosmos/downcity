/** 真人 UI 操作入口：核对正式 canonical 来源后复用 Session prompt 接收与调度。 */
import { compile_iui } from "@downcity/ui/iui/compiler";
import { read_published_ui } from "./PublishedUI.js";
import { repair_labels } from "./ViewProtocol.js";
import { z } from "zod";
import { validate_ui_action, type JsonValue } from "@downcity/type";
import type { BlockLifecycleContext } from "@downcity/city/block";

const identity = z.string().min(1).max(512);
const submission_schema = z.object({
  agent_id: identity, session_type: identity, session_id: identity,
  action: z.unknown(),
}).strict();

/** 输入路由由 Desktop 宿主绑定；页面数据不允许指定 actor、Turn 或调度策略。 */
export async function submit_ui_action(host: BlockLifecycleContext, raw: unknown) {
  if (new TextEncoder().encode(JSON.stringify(raw)).byteLength > 32 * 1024) throw new Error("UI submission exceeds 32 KiB");
  const input = submission_schema.parse(raw);
  const action = input.action;
  validate_ui_action(action);
  const { iui: source, invalid, tool_call_id } = await read_published_ui(host, input, action.source_message_id, action.source_part_id);
  if (source !== undefined) {
    // 只信任正式源码中的静态意图。动态 data 作为用户提供的 JSON，不参与路由。
    const { context } = action.payload;
    if ("form_values" in action.payload || !context || typeof context !== "object" || Array.isArray(context)) throw new Error("Button submit requires only a JSON object context");
    const repair = !tool_call_id && Object.values(repair_labels).includes(action.label) && !Object.keys(context).length;
    if (action.intent !== action.label || (!repair && (invalid || !compile_iui(source).submissions.includes(action.label)))) throw new Error("Unknown Button submit intent");
  }
  const receipt = await host.system.prompt_agent_session({
    actor: { kind: "user", user_id: "local" }, agent_id: input.agent_id, type: input.session_type,
    session_id: input.session_id, request_id: action.request_id,
    query: [{ type: "data", data_type: "ui_action", data_id: action.request_id, data: action as unknown as JsonValue }],
  });
  // 等待的是持久接收；finished 属于 Session 执行状态，不在此等待模型完成。
  return { accepted: true, session_id: receipt.session_id, turn_id: receipt.turn_id };
}
