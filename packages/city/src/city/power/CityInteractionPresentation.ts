/**
 * Messenger 审批的完整展示规则，由 City 投递准备与最终提交共同使用。
 * 不截断操作、不隐藏字段后继续批准；缺少实际输入、存在私密引用或超长时统一返回宿主。
 */
import type { Agent } from "@downcity/agent";
import type { SessionApprovalPayload, SessionInteractionRequest } from "@downcity/type";
import type { PowerInteractionReference } from "@/power/types/PowerInteraction.js";

/** 返回可完整审批的正文；undefined 表示只能使用原宿主审批界面。 */
export function approval_presentation(agent: Pick<Agent, "id" | "name">, reference: PowerInteractionReference,
  request: SessionInteractionRequest): string | undefined {
  if (request.type !== "approval" || !request.source.tool_name) return undefined;
  const payload = request.payload as unknown as SessionApprovalPayload;
  const complete = payload && (payload.operation === "tool" ? payload.validated_input !== undefined
    : ["exec", "start"].includes(payload.operation) && typeof payload.command === "string" && Boolean(payload.command.trim())
      && typeof payload.cwd === "string" && Boolean(payload.cwd.trim()));
  // Shell write 请求只保存 stdin 预览，不能证明用户看到完整写入和准确目标，继续使用宿主。
  if (!complete) return undefined;
  const text = `Agent: ${agent.name} (${agent.id})\nSession: ${reference.session_type}/${reference.session_id}\nTurn: ${reference.turn_id}\n\n${JSON.stringify(request, null, 2)}`;
  if (text.length > 3500 || /\[REDACTED\]|\$\{secrets\./.test(text)) return undefined;
  return text;
}
