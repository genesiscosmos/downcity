/**
 * 默认 Group 用户轮的确定性成员选择。
 *
 * 双阈值决定候选人，JEV 的单人充分性判断决定是否收缩到一位；空闲输入无人达标时
 * 仍兜底一位。选择与审计验证共用规则，按双因子较低值排序，同分保留配置顺序。
 */
import type { DispatchMemberDecision } from "@/types/group/DispatchStrategy.js";

/** 根据原始因子重建最终选择，不依赖已有 selected 或 idle_fallback 字段。 */
export function select_user_dispatch_members(
  decisions: readonly DispatchMemberDecision[],
  require_response: boolean,
  single_sufficient: boolean,
): DispatchMemberDecision[] {
  const candidates = decisions.filter((decision) => decision.trigger === "user"
    && decision.relevance.true_probability > 0.5 && decision.response_need.true_probability > 0.5);
  const fallback_member_id = candidates.length === 0 && require_response ? find_best_member(decisions) : undefined;
  const single_member_id = single_sufficient ? find_best_member(candidates) : undefined;
  const candidate_ids = new Set(candidates.map((decision) => decision.agent_id));
  return decisions.map((decision) => {
    if (decision.trigger !== "user") return decision;
    // 原始模型因子保留；旧选择标记不能影响重新计算。
    const { idle_fallback: _idle_fallback, ...original } = decision;
    const is_fallback = decision.agent_id === fallback_member_id;
    return {
      ...original,
      selected: is_fallback || (single_sufficient
        ? decision.agent_id === single_member_id
        : candidate_ids.has(decision.agent_id)),
      ...(is_fallback ? { idle_fallback: true as const } : {}),
    };
  });
}

/** 在给定候选人中选取双因子较低值最高者；同分时保留传入的成员配置顺序。 */
function find_best_member(decisions: readonly DispatchMemberDecision[]): string | undefined {
  let best_member_id: string | undefined;
  let best_score = -1;
  for (const decision of decisions) {
    if (decision.trigger !== "user") continue;
    const score = Math.min(decision.relevance.true_probability, decision.response_need.true_probability);
    if (score > best_score) {
      best_score = score;
      best_member_id = decision.agent_id;
    }
  }
  return best_member_id;
}
