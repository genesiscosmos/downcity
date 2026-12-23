/**
 * Group 的默认混合决策：群视角检查分工和完成证据，成员视角仅判断自愿贡献。
 * 明确指派不经过意愿门槛；依赖前文的发言始终串行，每次重新读取共享消息。
 */
import type { DecisionDispatchStrategyOptions, DispatchDecision, DispatchInput, DispatchMemberProfile, GroupDecisionModel } from "@/types/group/DispatchStrategy.js";
import type { GroupProgress, HybridDecision, SpeakingIntent } from "@/types/group/GroupProgress.js";
import { DecisionBatch, DecisionBudgetExceeded, question } from "@/group/DecisionBatch.js";

const contribution_prompts = {
  answer: "有必要回答当前问题、回应问候或完成明确要求的交接",
  challenge: "有具体反例、错误或不同意见，可以改变当前结论",
  extend: "能补充此前没有、且确实影响判断的事实或约束",
  resolve: "能化解当前分歧或给出用户还在等的结论",
};
const contributions = Object.keys(contribution_prompts) as (keyof typeof contribution_prompts)[];

/** 每人一次轻量判断。保留两批、每批五人的上限，未配置的成员不占名额也不生成意愿。 */
async function collect_intents(batch: DecisionBatch, input: DispatchInput, progress: GroupProgress,
  candidates: readonly DispatchMemberProfile[], intents: SpeakingIntent[],
  member_model: DecisionDispatchStrategyOptions["member_model"]) {
  if (!member_model) return;
  const limit = 5;
  const queue = candidates.values();
  let failure: PromiseRejectedResult | undefined;
  for (let round = 0; round < 2; round++) {
    const pending: Array<{
      /** 本批候选人的可见范围和身份。 */
      member: DispatchMemberProfile;
      /** 仅用于本次调用的本人客户端。 */
      model: GroupDecisionModel;
    }> = [];
    for (const member of queue) {
      const { agent_id } = member;
      const model = member_model(agent_id);
      if (!model) continue;
      pending.push({ member, model });
      if (pending.length === limit) break;
    }
    if (!pending.length) break;
    // 不在剩余次数不足时发起注定无法完整采集的批次。
    batch.require_capacity(pending.length);
    const results = await Promise.allSettled(pending.map(async ({ member, model }) => {
      const { agent_id } = member;
      const score = await batch.ask_member(member, model, progress, contributions.map(kind =>
        question(["intent", agent_id, kind], `针对当前消息，你是否${contribution_prompts[kind]}？没有新贡献时全部为否。`)));
      const best = contributions.map(kind => ({ kind, value: score("intent", agent_id, kind) }))
        .sort((a, b) => b.value - a.value)[0]!;
      return { agent_id, ...best };
    }));
    input.abort_signal.throwIfAborted();
    // 按候选顺序处理，网络先后不影响同分结果。故障不冒充拒绝，也不否决其他人的有效意愿。
    let volunteer: string | undefined;
    let highest = 0;
    for (const result of results) {
      if (result.status === "rejected") {
        if (result.reason instanceof DecisionBudgetExceeded) throw result.reason;
        failure ??= result;
        continue;
      }
      const { agent_id, kind, value } = result.value;
      intents.push({ agent_id, reply_to: input.current_message.id, contribution: value ? kind : "pass" });
      if (value > highest) {
        highest = value;
        volunteer = agent_id;
      }
    }
    if (volunteer) return volunteer;
  }
  if (failure) throw failure.reason;
}

/** 已交付消息决定哪些人确实参与过；模型不能把尚未出现的回复计入进度。 */
export async function decide_hybrid_dispatch(input: DispatchInput, model: GroupDecisionModel,
  member_model?: DecisionDispatchStrategyOptions["member_model"]): Promise<DispatchDecision> {
  const batch = new DecisionBatch(input, model);
  const { current_message, members, pending_messages, history } = input;
  const user = input.trigger === "user";
  const latest = user ? current_message : history.filter(message => message.sender_type === "user").at(-1);
  const requests = pending_messages.filter(message => message.sender_type === "user");
  const all_messages = [...history, ...pending_messages];
  const old = input.progress;
  const intents: SpeakingIntent[] = [];
  let progress: GroupProgress = {
    requests: [...new Set([...(old?.requests ?? []), ...requests.map(item => item.id), ...(latest ? [latest.id] : [])])],
    evidence: old?.evidence ?? [], scope: old?.scope ?? [], excluded: old?.excluded ?? [],
    discussion: old?.discussion ?? false, order: old?.order ?? [], required: old?.required ?? [],
    stalled: old?.stalled ?? 0, calls: batch.calls, elapsed_ms: batch.elapsed_ms,
  };
  const decide = (action: HybridDecision["action"], member_ids: string[] = [], blocker?: string): DispatchDecision => ({
    member_ids, hybrid: { action, intents, ...(blocker ? { blocker } : {}),
      progress: { ...progress, calls: batch.calls, elapsed_ms: batch.elapsed_ms } },
  });
  if (!latest) return decide("complete");
  if (user && /^(?:(?:好的?|收到|谢谢)[，,。\s]*)?(?:停止|停|不用回[答复]?|无需回[答复]?|别回了|stop|no reply needed)[。！!.\s]*$/i.test(latest.text)) return decide("silent");

  const evidence = all_messages.filter(item => progress.evidence.includes(item.id) && item.sender_type === "agent");
  const participants = new Set(evidence.map(item => item.sender_id));
  const visible = members.filter(member => (member.visible_from ?? 0) < (latest.sequence ?? 1));
  try {
    const questions = user ? [
      question(["silent"], "用户是否明确要求停止交流或无需回复？仅停止某项工作、要求换人不代表不许回答。"),
      question(["discussion"], "用户是否需要针对他人观点的讨论、互评或协商，而非并列独立回答？继续上轮讨论也算。"),
      question(["parallel"], "是否明确要求多位成员各自独立回应？有先后依赖的步骤不能并行。"),
      question(["ordered"], "是否指定多名成员按顺序交接，例如甲提案、乙评审、甲修订？"),
      question(["restricted"], "是否明确仅限被指定的成员发言？例如只请某人、指定两位讨论。先请某人不等于仅限。"),
      ...(old || requests.length > 1 ? [question(["replace"], "最新一条用户消息是否改派、取消此前安排或另起新问题？补充条件不是另起。若是，以下判断仅针对新安排。")] : []),
    ] : [
      question(["complete"], "本次用户要求的交付是否有实际完成证据？若要求讨论应有相互回应，若要求推荐需有明确结论；计划、邀约、空泛附和不算完成。普通问题已充分回答就结束。"),
      question(["conclusion"], "用户是否明确要求结论或推荐，且已有足够依据但仍缺这项交付？不得仅为结束讨论而要求总结。"),
      question(["waiting"], "继续是否确实必须等待用户补充，且已经明确向用户提出问题？泛泛询问不算。"),
      question(["advanced"], "新增回复是否提供实质进展（答复、有效反例、补充事实或已完成的交接），而非重复或空泛承诺？"),
      question(["exchange"], "是否已有成员阅读并具体回应另一名成员提出的观点？同轮并列表态不算。"),
    ];
    for (const { agent_id } of visible) {
      const id = `成员 ${agent_id}`;
      if (user) {
        questions.push(question(["exclude",agent_id], `用户是否明确禁止${id}发言？`));
        questions.push(question(["reference",agent_id], `消息中对${id}的提及是否只是引用、转述或背景，并非邀请？`));
      }
      questions.push(question(["required",agent_id], user
        ? `用户是否明确指定${id}必须参与，含你俩、各自、继续的具体参与者？不要把一般相关性当指派。`
        : `现在是否有用户授权且依赖已满足的具体任务必须由${id}接手？例如必须回答的交接问题。已完成、泛泛邀请、重复表态均为否。`));
      questions.push(question(["lead",agent_id], `如需指派首位负责人或交付结论，按用户要求和分工是否应由${id}负责？至多选一位，不推测成员意愿。`));
    }
    const score = await batch.ask_group(progress, questions);
    const yes = (...id: string[]) => score(...id) > 0.5;
    if (user && yes("silent")) return decide("silent");
    const replacing = user && yes("replace");
    const exclusions = new Set(replacing ? [] : progress.excluded);
    const mentions = (replacing ? [latest] : requests).flatMap(item => item.mentions ?? []).map(item => item.agent_id)
      .filter(id => !yes("exclude", id) && !yes("reference", id));
    if (user) {
      for (const id of mentions) exclusions.delete(id);
      for (const { agent_id } of visible) if (yes("exclude", agent_id)) exclusions.add(agent_id);
    }
    const excluded = [...exclusions];
    const named = [...new Set(mentions.length ? mentions : visible.filter(({ agent_id }) =>
      yes("required", agent_id) && !yes("reference", agent_id) && !exclusions.has(agent_id)).map(member => member.agent_id))];
    const discussion = user ? yes("discussion") || (!replacing && progress.discussion) : progress.discussion;
    if (yes("restricted") && !named.length) return decide("blocked", [], "无法确认限定的发言人，请点名指定群成员。");
    const scope = user && yes("restricted") ? named : replacing ? [] : progress.scope;
    const allowed = visible.filter(({agent_id}) => !excluded.includes(agent_id) && (!scope.length || scope.includes(agent_id)));
    const allowed_ids = new Set(allowed.map(member => member.agent_id));
    const missing = mentions.find(id => !allowed_ids.has(id));
    if (missing) return decide("blocked", [], `指定成员当前无法参与：${missing}`);
    // 群指定的负责人仅用于分工，普通候选优先邀请尚未参与者，保留原有成员顺序。
    const ranked = [...allowed].sort((a, b) => Number(participants.has(a.agent_id)) - Number(participants.has(b.agent_id)));
    const lead = ranked.find(member => yes("lead", member.agent_id)) ?? ranked[0];
    let order = replacing ? [] : progress.order;
    let required = replacing ? [] : progress.required;
    if (user) {
      if (yes("ordered") && mentions.length > 1) order = mentions;
      else if (yes("ordered")) {
        // 纯文字分工没有可靠的点名顺序，只启动当前一步，后续由实际回复推进。
        const first = lead && named.includes(lead.agent_id) ? lead : ranked.find(member => named.includes(member.agent_id));
        if (first) order = [first.agent_id];
      } else {
        const additions = yes("parallel") && !named.length ? allowed.map(member => member.agent_id) : named;
        required = [...new Set([...required, ...additions])];
      }
      if (replacing) {
        progress = { ...progress, requests: [latest.id], evidence: [] };
        participants.clear();
      }
    }
    progress = { ...progress, scope, discussion, excluded, order, required,
      stalled: user || yes("advanced") ? 0 : progress.stalled + 1 };
    const unavailable = [...order, ...required].find(id => !allowed_ids.has(id));
    if (unavailable) return decide("blocked", [], `待回应成员当前不可用：${unavailable}`);
    if (!user && yes("waiting")) return decide("waiting");
    if (order.length) return decide("assigned", [order[0]!]);
    if (required.length) return decide("assigned", discussion || yes("ordered") ? [required[0]!] : [...required]);

    // 只有不同成员在不同快照中发生了实际交流，讨论才可能完成。
    const exchange = participants.size >= 2 && new Set(evidence.map(item => item.dispatch_id)).size >= 2 && yes("exchange");
    if (!user && yes("complete") && !yes("conclusion") && (!discussion || exchange)) return decide("complete");
    if (progress.stalled >= 2) return decide("paused", [], "连续两次没有新的进展，讨论已暂停。");
    if (!lead) return decide("blocked", [], "当前没有可以回应这条请求的成员。");
    if (!user) {
      const assigned = ranked.find(member => yes("required",member.agent_id));
      if (assigned) return decide("assigned", [assigned.agent_id]);
      if (yes("conclusion") && (!discussion || exchange)) return decide("assigned", [lead.agent_id]);
    }
    const candidates = ranked.filter(member => user || member.agent_id !== current_message.sender_id);
    const volunteer = await collect_intents(batch, input, progress, candidates, intents, member_model);
    if (volunteer) return decide("volunteer", [volunteer]);
    if (user) return decide("assigned", [lead.agent_id]);
    if (discussion && !exchange) {
      if (candidates.length) return decide("review", [candidates[0]!.agent_id]);
      return decide("blocked", [], "讨论还需要另一位能看到本次请求的成员。");
    }
    if (discussion && !yes("complete")) return decide("blocked", [], "讨论尚未完成，当前没有成员提出新的贡献。");
    return decide("complete");
  } catch (error) {
    if (error instanceof DecisionBudgetExceeded) return decide("paused", [], "当前请求达到决策预算，已暂停。请确认是否继续。");
    throw error;
  }
}
