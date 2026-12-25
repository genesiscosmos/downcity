/**
 * 群成员公开草稿只属于本次 Turn。每次请求独立跟踪供应商明确标记的正文段，
 * 不读取历史消息、未标记正文、推理或工具内容。完成消息由调用者单独处理。
 */
import type { ModelCall, ModelStreamEvent } from "@downcity/type";
import type { SessionTurnContext } from "@/types/turn/SessionTurnContext.js";
import type { AgentSessionTurnHandle } from "@/types/sdk/AgentSessionTurn.js";

/** 使用对象身份隔离连续执行，即使恢复请求使用相同 turn_id。 */
const answers = new WeakMap<SessionTurnContext, {
  /** 当前请求的唯一身份，拒绝上一次请求迟到的增量。 */
  request?: symbol;
  /** 只累计显式最终回答的正文，供撤回和跨段快照使用。 */
  text: string;
  /** 同步通知调用方，不等待外部异步工作。 */
  notify: (snapshot: string) => void;
  /** 撤回已发布的快照并解除取消监听。 */
  revoke: () => void;
}>();

/** 只由 SessionLoop 的新群成员输入建立，先于调用者注册 finished 监听。 */
export function open_public_answer(turn: SessionTurnContext, observer: (text: string) => void, finished: AgentSessionTurnHandle["finished"]): void {
  const signal = turn.lifecycle.abort_signal;
  if (signal.aborted || turn.input.has_pending()) return;
  const notify = (snapshot: string) => {
    try { void Promise.resolve(observer(snapshot)).catch(() => {}); }
    catch { /* 观察者失败不能影响模型提交和终态。 */ }
  };
  const revoke = () => close(false);
  const close = (keep: boolean) => {
    const answer = answers.get(turn);
    if (!answer) return;
    answers.delete(turn);
    signal.removeEventListener("abort", revoke);
    if (!keep && answer.text) notify("");
  };
  answers.set(turn, { text: "", notify, revoke });
  signal.addEventListener("abort", revoke, { once: true });
  void finished.then(result => close(result.success), revoke);
}

/** 只有对应 text_start 携带 final_answer 的段可见；不同请求允许复用 content_id。 */
export function start_public_answer(turn: SessionTurnContext) {
  const answer = answers.get(turn);
  if (!answer) return;
  if (answer.text || turn.input.has_pending()) {
    answer.revoke();
    return;
  }
  const request = answer.request = Symbol();
  const visible = new Set<string>();
  return (event: ModelStreamEvent) => {
    if (answers.get(turn)?.request !== request) return;
    if (turn.input.has_pending() || turn.lifecycle.abort_signal.aborted) return answer.revoke();
    switch (event.type) {
      case "text_start":
        if (event.phase === "final_answer") visible.add(event.content_id);
        break;
      case "text_delta":
        if (visible.has(event.content_id) && event.delta) {
          answer.text += event.delta;
          answer.notify(answer.text);
        }
        break;
      case "text_finish":
        visible.delete(event.content_id);
        break;
      case "model_finish":
        answer.request = undefined;
        if (answer.text && event.finish_reason !== "stop") answer.revoke();
        break;
      case "model_error":
        answer.revoke();
        break;
    }
  };
}

/** 补充输入及请求失败统一在来源处撤回。 */
export function revoke_public_answer(turn: SessionTurnContext): void {
  answers.get(turn)?.revoke();
}
