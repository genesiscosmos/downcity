/**
 * 可替换的参与唤醒策略。只读收件与配置，不能写共同事实、授权或推进扫描游标。
 * 投递先持久保存，再询问策略；observe/defer 不代表读过、接受或完成。
 */
import type { ParticipationPolicy } from "./types/ParticipationPolicy.js";

/** 首批默认规则，每接收端串行由 delivery claim 保证。 */
export const default_participation_policy: ParticipationPolicy = {
  decide: ({ case_state, participant, wake_count }) => {
    if (case_state.paused || case_state.archived) return { action: "defer", reason: "case_paused" };
    if (participant.state !== "active" || !participant.work_id) return { action: "defer", reason: "binding_pending" };
    if (!participant.auto_wake) return { action: "observe", reason: "automatic_wake_disabled" };
    if (wake_count >= participant.max_wakes) return { action: "defer", reason: "budget_exhausted" };
    return { action: "wake", reason: "eligible" };
  },
};
