/** 普通请求和压缩候选共用的协议投影；只处理已有指令与参考片段，不读取 Session。 */
import type { ModelMessage, SessionHookContextBlock, SessionSystemMessage } from "@downcity/type";
import type { AgentSessionSystemBlock } from "@/types/agent/SessionTypes.js";

/** 把 system blocks 投影为模型 system messages。 */
export function to_system_messages(
  blocks: readonly AgentSessionSystemBlock[],
): SessionSystemMessage[] {
  return blocks.map((block) => ({
    role: "system" as const,
    content: block.content,
  }));
}

/** 把低权限 Block 内容渲染为与用户原文分离的模型参考区。 */
export function render_block_context_fragments(
  blocks: readonly SessionHookContextBlock[],
): string {
  return blocks.map((block) => [
    `<extension-context extension="${escape_xml_attribute(block.source_block)}" name="${escape_xml_attribute(block.name)}" trust="reference">`,
    block.content,
    "</extension-context>",
  ].join("\n")).join("\n\n");
}

/** 动态参考独立追加在当前请求末尾，不回填已经发送的用户消息或拆分 Tool Step。 */
export function inject_block_context(
  messages: ModelMessage[],
  blocks: readonly SessionHookContextBlock[],
): ModelMessage[] {
  if (!blocks.length || !messages.some(message => message.role === "user")) return messages;
  return [...messages, { role: "user", content: [{ type: "text", text: render_block_context_fragments(blocks) }] }];
}

/** 转义模型上下文标签属性，避免 Block 名称破坏边界。 */
function escape_xml_attribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("\"", "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
