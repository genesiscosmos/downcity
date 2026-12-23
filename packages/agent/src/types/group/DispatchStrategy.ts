/** 群聊调度协议。默认策略将共享模型的群视角与成员视角分开，并由运行时校验投递。 */
import type { GroupMessage } from "@/types/group/Group.js";
import { decide_hybrid_dispatch } from "@/group/HybridDispatch.js";
import type { GroupProgress, HybridDecision } from "@/types/group/GroupProgress.js";

/** 本次成员选择的触发来源。 */
export type DispatchTrigger = "user" | "auto";

/** 判定需要的群聊身份与目标。 */
export interface DispatchGroupProfile {
  /** 当前 Group 的稳定标识。 */
  readonly group_id: string;
  /** 用户可见的群聊名称。 */
  readonly name: string;
  /** 群聊协作目标；省略时以用户消息为目标。 */
  readonly instruction?: string;
}

/** 判定需要的成员能力画像。 */
export interface DispatchMemberProfile {
  /** 加入时的消息序号边界，成员视角只能读取此序号之后的消息。 */
  readonly visible_from?: number;
  /** 成员 Agent 的稳定标识，也是选择结果引用的键。 */
  readonly agent_id: string;
  /** 成员的个人化姓名。 */
  readonly name: string;
  /** 可选身份与角色列表；去除首尾空白、空项和重复项，空列表表示无角色。 */
  readonly role?: string[];
  /** 成员擅长的工作，用于判断是否需要其回复。 */
  readonly description: string;
}

/** 一轮并行回复的成员集合。 */
export interface DispatchDecision {
  /** 默认策略的进度、意愿与选择依据；自定义策略可省略。 */
  readonly hybrid?: HybridDecision;
  /** 本轮需要回复的成员 ID；不重复，空数组表示结束本次协作。 */
  readonly member_ids: readonly string[];
  /** 采用因子筛选的自定义策略可附带逐成员判断，供运行时核对选择结果。 */
  readonly member_decisions?: readonly DispatchMemberDecision[];
  /** 因子筛选策略可声明是否只选最合适的达标成员。仅用于用户轮。 */
  readonly single_sufficient?: DispatchFactorDecision;
}

/** 布尔判断的审计事实；自动接力允许模型省略置信度。 */
export interface DispatchBooleanDecision {
  /** 模型对当前问题返回的原始布尔结论。 */
  readonly value: boolean;
  /** 所选 value 的置信度，范围为 0–1；模型未提供时省略。 */
  readonly probability?: number;
  /** 问题为 true 的概率：value 为 false 时取 1 - probability；无置信度时省略。 */
  readonly true_probability?: number;
}

/** 用户轮单个因子的完整判断，必须提供概率供确定性门槛使用。 */
export interface DispatchFactorDecision extends DispatchBooleanDecision {
  /** 模型对原始布尔结论的置信度，范围为 0–1。 */
  readonly probability: number;
  /** 还原后的 true 概率，必须严格大于 0.5 才通过该因子。 */
  readonly true_probability: number;
}

/** 逐成员的确定性选择记录；触发类型决定所需的审计因子。 */
export type DispatchMemberDecision = {
  /** 本次判定对应的群成员 ID。 */
  readonly agent_id: string;
  /** 用户消息触发，分别判断相关性和本轮回应需要。 */
  readonly trigger: "user";
  /** 当前话题与成员能力、身份或正在参与的对话是否相关。 */
  readonly relevance: DispatchFactorDecision;
  /** 用户此刻是否期待该成员回应，或该成员是否仍有必要回应。 */
  readonly response_need: DispatchFactorDecision;
  /** 双因子达标后按单人充分性判断筛选，或被空闲兜底选中时为 true；原始因子不因排序落选而改变。 */
  readonly selected: boolean;
  /** 仅在用户空闲输入且全员未达阈值时，为确定性兜底选中的成员标记 true。 */
  readonly idle_fallback?: true;
} | {
  /** 本次判定对应的群成员 ID。 */
  readonly agent_id: string;
  /** 成员回复触发，仅处理必要接力。 */
  readonly trigger: "auto";
  /** 是否有必要交接或明确未完成的已授权工作；按原始布尔结论执行。 */
  readonly continuation: DispatchBooleanDecision;
  /** 与 continuation.value 一致，不应用用户轮的概率门槛。 */
  readonly selected: boolean;
};

/** 一次成员选择所需的共享对话快照。 */
export interface DispatchInput {
  /** 当前请求最近一次有效的进度检查点。 */
  readonly progress?: GroupProgress;
  /** 当前群聊的身份与协作目标。 */
  readonly group: DispatchGroupProfile;
  /** 本次由用户消息还是完整的一轮成员回复触发。 */
  readonly trigger: DispatchTrigger;
  /** 本批包含群空闲时到达的用户消息，供自定义策略区分主动请求和执行期间的插话。 */
  readonly require_response?: boolean;
  /** 当前批次最新用户消息；自动轮次为批次最后一条成员消息。 */
  readonly current_message: GroupMessage;
  /** 当前新增批次之前的共享对话。 */
  readonly history: readonly GroupMessage[];
  /** 本次尚未判定的新增消息；自动判定时包含整轮回复。 */
  readonly pending_messages: readonly GroupMessage[];
  /** 当前可参与回复的全部成员。 */
  readonly members: readonly DispatchMemberProfile[];
  /** 停止群聊时取消当前决策调用。 */
  readonly abort_signal: AbortSignal;
}

/** 可替换的 Group 成员选择策略。 */
export interface DispatchStrategy {
  /** 根据共享对话选择本轮并行回复成员。 */
  decide_dispatch(input: DispatchInput): Promise<DispatchDecision> | DispatchDecision;
}

import type { DecisionModel as GroupDecisionModel } from "@downcity/type";
export type { DecisionInput as GroupDecisionInput, DecisionResult as GroupDecisionResult, DecisionModel as GroupDecisionModel } from "@downcity/type";

/** 决策策略的构造参数。 */
export interface DecisionDispatchStrategyOptions {
  /** 只判断用户要求、分工和完成情况的群决策客户端。 */
  readonly model?: GroupDecisionModel;
  /** 按候选成员 ID 解析本人意愿客户端；不可用时跳过该成员的意愿判断。 */
  readonly member_model?: (agent_id: string) => GroupDecisionModel | undefined;
}

/** 按群进度和成员发言意愿判断当前轮的成员集合。 */
export class DecisionDispatchStrategy implements DispatchStrategy {
  constructor(private readonly options: DecisionDispatchStrategyOptions = {}) {}

  async decide_dispatch(input: DispatchInput): Promise<DispatchDecision> {
    const { model, member_model } = this.options;
    if (!model) throw new Error("Group requires a configured decision model for dispatch");
    return await decide_hybrid_dispatch(input, model, member_model);
  }
}
