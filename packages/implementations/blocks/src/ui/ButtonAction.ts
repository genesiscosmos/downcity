/**
 * UI Block 的按钮声明与激活入口。发布时过滤能力，点击时只执行正式消息中的静态快照。
 * 路由、工作区、审批和实际参数均不能由页面或沙箱内的状态替换。
 */
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { compile_iui } from "@downcity/ui/iui/compiler";
import type { BlockLifecycleContext } from "@downcity/city/block";
import { read_published_ui } from "./PublishedUI.js";

const identity = z.string().min(1).max(512);
// 保留 IPC 输入的原始键和值，避免解析器剔除未声明字段后误判为相同参数。
const button = z.strictObject({
  label: identity, block: identity, action: identity,
  input: z.custom(value => !!value && typeof value === "object" && !Array.isArray(value)),
});
const activation = z.object({
  agent_id: identity, session_type: z.enum(["chat", "work"]), session_id: identity,
  message_id: identity, part_id: identity, button,
}).strict();

/** 只激活已发布的 Block Action，不追加消息或唤醒模型。 */
export async function activate_button(host: BlockLifecycleContext, raw: unknown) {
  const actions = host.system.view_actions;
  if (!actions) throw new Error("Button actions unavailable");
  const { agent_id, session_type, session_id, message_id, part_id, button: requested } = activation.parse(raw);
  const scope = { agent_id, session_type, session_id };
  const { iui, tool_call_id, turn_id, disabled, invalid } = await read_published_ui(host, scope, message_id, part_id);
  if (!iui || tool_call_id || invalid || disabled.includes(requested.label)) throw new Error("Expected a native IUI view");
  const declared = compile_iui(iui).actions.find(entry => isDeepStrictEqual(entry, requested));
  if (!declared) throw new Error("Unknown IUI button");
  const { block, action, input } = declared;
  await actions.run({ ...scope, turn_id, block, action, input });
  return { completed: true };
}
