/**
 * UI Block 的按钮声明与激活入口。发布时过滤能力，点击时只执行正式消息中的静态快照。
 * 路由、工作区、审批和实际参数均不能由页面或沙箱内的状态替换。
 */
import { z } from "zod";
import { compile_iui } from "@downcity/ui/iui/compiler";
import type { BlockLifecycleContext } from "@downcity/city/block";
import { read_published_ui } from "./PublishedUI.js";

const identity = z.string().min(1).max(512);
const text = z.string().min(1).max(1024).refine(value => !!value.trim() && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value));
const button = z.discriminatedUnion("block", [
  z.object({ label: identity, block: z.literal("ui"), action: z.literal("show_item_in_folder"),
    input: z.object({ path: text }).strict() }).strict(),
  z.object({ label: identity, block: z.literal("shell"), action: z.literal("exec"),
    input: z.object({ cmd: text.refine(value => value.length <= 512 && value === value.trim()), target: z.enum(["sandbox", "host"]).optional(), reason: text.optional() }).strict() }).strict(),
]);
const activation = z.object({
  agent_id: identity, session_type: z.enum(["chat", "work"]), session_id: identity,
  message_id: identity, part_id: identity, button,
}).strict();

/** 不支持的动作保留原始文本，不转换成向 Agent 发送请求的 Submit。 */
export function supports_button(value: unknown) {
  return button.safeParse(value).success;
}

/** 独立于 Submit，不追加消息或唤醒模型。 */
export async function activate_button(host: BlockLifecycleContext, raw: unknown) {
  const actions = host.system.view_actions;
  if (!actions) throw new Error("Button actions unavailable");
  const { agent_id, session_type, session_id, message_id, part_id, button: requested } = activation.parse(raw);
  const scope = { agent_id, session_type, session_id };
  const { iui, tool_call_id, turn_id } = await read_published_ui(host, scope, message_id, part_id);
  if (!iui || tool_call_id) throw new Error("Expected a native IUI view");
  const declared = compile_iui(iui).actions.find(entry => entry.label === requested.label && entry.block === requested.block
    && entry.action === requested.action && Object.keys(entry.input).length === Object.keys(requested.input).length
    && Object.entries(requested.input).every(([key, value]) => entry.input[key] === value));
  if (!declared) throw new Error("Unknown IUI button");
  await actions.run({ ...scope, turn_id, block: declared.block, action: declared.action, input: declared.input });
  return { completed: true };
}
