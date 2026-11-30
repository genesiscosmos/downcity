/**
 * 原 Session 交互的 Messenger 展示投影。
 * 文本按原题发送，选项保留原 value，按钮只携带题号与选项索引；secret 只提示回宿主。
 * 审批没有可靠的外部宿主身份映射，因此展示实际操作且明确要求在宿主决定。
 */
import type { SessionQuestionPayload, SessionApprovalPayload } from "@downcity/type";
import type { MessengerAgentInteraction, MessengerInteractionMessage } from "@/messenger/types/MessengerInteraction.js";
import type { MessengerInteractionBinding } from "@/messenger/types/MessengerInteractionBinding.js";

/** 提取可回答的问题；包含私密题时整张表单留在原私密界面。 */
export function public_questions(item: MessengerAgentInteraction): SessionQuestionPayload["questions"] | undefined {
  if (item.interaction.request.type !== "question") return undefined;
  const payload = item.interaction.request.payload as unknown as SessionQuestionPayload;
  if (!Array.isArray(payload?.questions) || !payload.questions.length || payload.questions.some((question) =>
    !question.question_id || typeof question.question !== "string" || !["text", "single_select", "multi_select"].includes(question.type)
    || (question.type !== "text" && (!question.options?.length || question.options.some((option) => !option.value || !option.label))))) return undefined;
  return payload.questions;
}

/** 构造当前题目或宿主提示；不会把私密问题正文送往聊天。 */
export function interaction_view(binding: MessengerInteractionBinding, item: MessengerAgentInteraction): MessengerInteractionMessage {
  const request = item.interaction.request;
  const base: MessengerInteractionMessage = {
    chat_id: binding.chat_id, thread_id: binding.thread_id,
    reply_to_message_id: binding.reply_to_message_id, text: "", buttons: [],
  };
  if (binding.state === "closed") return { ...base, text: `此请求已结束（${binding.closed_reason || "不可响应"}）。请勿继续回复。` };
  if (binding.state === "host") {
    if (request.type === "approval") {
      const payload = request.payload as unknown as SessionApprovalPayload;
      const detail = JSON.stringify({ tool: request.source.tool_name, operation: payload.operation,
        command: payload.command, cwd: payload.cwd, reason: payload.reason, validated_input: payload.validated_input }, null, 2);
      const text = `需要工具审批。外部聊天身份尚未绑定宿主审批权限，请在原 Session 的宿主界面批准或拒绝。\n\n${detail}`;
      return { ...base, text: [...text].length <= 3900 ? text : "需要工具审批。完整操作内容超过聊天展示上限，请到原 Session 的宿主审批界面核对并批准或拒绝。" };
    }
    return { ...base, text: "此请求需要在原 Session 的宿主界面回答；密钥或密码请使用原私密输入界面。请勿发送到聊天中。" };
  }
  const question = public_questions(item)?.[binding.question_index];
  if (!question) return { ...base, text: "此请求已不可回答，请查看原 Session。" };
  base.text = `${question.question}\n\n${question.type === "text" ? "请回复本条问题消息。" : question.type === "multi_select" ? "请选择选项，再点击提交。" : "请选择一个选项。"}`;
  const callback = (action: string) => `mi:${binding.binding_id}:${binding.question_index}:${action}`;
  if (question.type !== "text") {
    base.buttons = question.options!.map((option, index) => [{
      label: `${binding.selected.includes(option.value) ? "✓ " : ""}${option.label}`,
      value: callback(String(index)),
    }]);
    if (question.type === "multi_select") base.buttons.push([{ label: "提交", value: callback("submit") }]);
  }
  return base;
}
