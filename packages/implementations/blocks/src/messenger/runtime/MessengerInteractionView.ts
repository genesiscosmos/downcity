/**
 * 原 Session 交互的 Messenger 展示投影。
 * 文本按原题发送，选项保留原 value，按钮只携带题号与选项索引；secret 只提示回宿主。
 * 审批正文由 City 生成，只有当前授权私聊与完整操作展示才提供批准一次和拒绝。
 */
import type { SessionQuestionPayload } from "@downcity/type";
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
  const base: MessengerInteractionMessage = {
    chat_id: binding.chat_id, thread_id: binding.thread_id,
    reply_to_message_id: binding.reply_to_message_id, text: "", buttons: [],
  };
  if (binding.state === "closed") return { ...base, text: `此请求已结束（${binding.closed_reason || "不可响应"}）。请勿继续回复。` };
  if (binding.submission_state) return { ...base, text: "已提交此请求，请在原 Session 核对结果；不会重复提交。" };
  if (binding.state === "host") return { ...base, text: binding.approval_text || "请在原 Session 的宿主专用入口处理。私密内容请勿发送到聊天。" };
  if (item.interaction.request.type === "approval") {
    if (!binding.can_approve || !binding.approval_text || binding.mode !== "management") return { ...base, text: "请到原 Session 的宿主界面审批。" };
    return { ...base, text: binding.approval_text, buttons: [[
      { label: "批准一次", value: `mi:${binding.binding_id}:approve` },
      { label: "拒绝", value: `mi:${binding.binding_id}:deny` },
    ]] };
  }
  const question = public_questions(item)?.[binding.question_index];
  if (!question) return { ...base, text: "此请求已不可回答，请查看原 Session。" };
  base.text = question_text(binding, question);
  if (base.text.length > 3900) return { ...base, text: "完整问题超过聊天展示上限，请在原 Session 的宿主界面回答。", buttons: [] };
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

/** 整份问卷均能完整展示才允许从聊天回答，避免未展示正文的回复被当作答案。 */
export function questions_fit(binding: MessengerInteractionBinding, item: MessengerAgentInteraction): boolean {
  const questions = public_questions(item);
  return Boolean(questions?.length && questions.every((question) => question_text(binding, question).length <= 3900));
}

/** 问题展示和可回答性校验共用同一文本。 */
function question_text(binding: MessengerInteractionBinding, question: SessionQuestionPayload["questions"][number]): string {
  const context = `Agent: ${binding.agent_id}\nSession: ${binding.reference.session_type}/${binding.reference.session_id}`;
  const options = question.options?.map((option, index) => `${index + 1}. ${option.label}${option.description ? ` — ${option.description}` : ""}`).join("\n");
  return `${context}\n\n${question.question}${options ? `\n\n${options}` : ""}\n\n${question.type === "text" ? "请回复本条问题消息。" : question.type === "multi_select" ? "请选择选项，再点击提交。" : "请选择一个选项。"}`;
}
