/**
 * 最终请求预算与有界主动推进。输入是冻结 system、动态摘要、消息及已绑定工具的最终视图。
 * 只重新组装模型输入并推进 checkpoint，不执行任何工具；估算不冒充 Provider usage。
 */
import { omit_oldest_automatic_image } from "@/model/messages/AutomaticImageBudget.js";
import { build_model_step_call } from "@/model/ModelStepCall.js";
import { RequestTokenMeasurement, estimate_content_tokens } from "@/session/context/measurement/RequestMeasurement.js";
import type { RequestPrefixTracker } from "@/session/context/measurement/RequestPrefix.js";
import { input_pressure, preflight_decision } from "./ContextPolicy.js";
import type { SessionStepCheckpoint } from "@/types/session/SessionModelInput.js";
import type { SessionStepExecutionInput } from "@/types/session/SessionExecution.js";

/** 未配置输出上限时供输入预检使用的预留；不发送给模型，也不代表输出或费用上限。 */
const REQUEST_OUTPUT_RESERVE_TOKENS = 8192;
/** 协议及估算误差的最低预留。 */
export const REQUEST_SAFETY_TOKENS = 2048;
/** 每次模型请求前最多推进的次数；即使 Composer 一直返回 true 也会结束。 */
export const MAX_PREFLIGHT_ADVANCES = 8;

/** 普通请求、响应后压力和摘要请求共用预留公式，分别传入自己的窗口与输出上限。 */
export function context_budget(window: number | undefined, output_tokens = REQUEST_OUTPUT_RESERVE_TOKENS) {
  const safety_tokens = Math.max(REQUEST_SAFETY_TOKENS, Math.ceil((window ?? 0) * 0.05));
  const input_budget = window && window > 0 ? window - output_tokens - safety_tokens : null;
  return { context_window: window ?? null, output_tokens, safety_tokens, input_budget };
}

/** 最大消息或内容片段的规模与位置；仅含元信息，不含正文、参数或媒体数据。 */
type RequestBudgetItem = {
  /** 输入项类别，例如 user_message、assistant_text、tool_input 或 tool_result。 */
  category: string;
  /** 在当前派生 input.messages 中的位置，从 1 开始，不包含单独传入的 system。 */
  message_index: number;
  /** 消息角色，用于区分当前输入与 assistant、tool 等历史消息。 */
  role: SessionStepExecutionInput["messages"][number]["role"];
  /** 内容片段在 message.content 中的位置，从 1 开始；整条消息为 null。 */
  part_index: number | null;
  /** 工具输入或结果所属的工具名；普通消息为 null。 */
  tool_name: string | null;
  /** 工具输入或结果对应的调用 ID；普通消息为 null。 */
  tool_call_id: string | null;
  /** 对该消息或片段序列化后进行保守估算所得的 token 数。 */
  estimated_tokens: number;
};

/** 使用与实际发送完全相同的请求装配结果计算估算值与固定开销。 */
export function measure_request(input: SessionStepExecutionInput, tracker?: RequestPrefixTracker) {
  // 重试保留原始 ModelCall；其消息和输出约束比重绑后的派生输入更权威。
  const call = input.call ?? build_model_step_call(input.system, input.messages, input.tools);
  const window = input.context_window ?? input.model.context_window;
  // 单次同步计量共享消息序列化；跨请求只复用不可变 JSON 字符串的字符统计。
  const measurement = new RequestTokenMeasurement();
  const { token_estimate, request_bytes, fixed_tokens } = measurement.measure_call(call);
  const local_input_tokens = token_estimate.text_estimated_tokens + token_estimate.image_estimated_tokens;
  const match = tracker?.match(input, call, measurement);
  const incremental = match && {
    baseline_input_tokens: match.baseline_input_tokens,
    incremental_input_tokens: measurement.estimate_append(match.added),
  };
  const estimated_input_tokens = incremental
    ? incremental.baseline_input_tokens + incremental.incremental_input_tokens : local_input_tokens;
  const budget = context_budget(window, call.max_output_tokens);
  const input_budget_ratio = budget.input_budget && budget.input_budget > 0 ? estimated_input_tokens / budget.input_budget : null;
  let largest_tool_result_bytes = 0;
  // 图片按视觉启发式预留，编码大小单独记录；其它媒体仍按原文本估算处理。
  let largest_item: RequestBudgetItem | null = null;
  for (const [message_offset, message] of input.messages.entries()) {
    const has_tool_parts = message.content.some(part => part.type === "tool_call" || part.type === "tool_result");
    const message_item: RequestBudgetItem = {
      category: `${message.role}_message`, message_index: message_offset + 1, role: message.role,
      part_index: null, tool_name: null, tool_call_id: null,
      estimated_tokens: has_tool_parts ? 0 : measurement.estimate_message(message),
    };
    if (!has_tool_parts && (!largest_item || message_item.estimated_tokens > largest_item.estimated_tokens)) largest_item = message_item;
    for (const [part_offset, part] of message.content.entries()) {
      const is_tool = part.type === "tool_call" || part.type === "tool_result";
      if (has_tool_parts) {
        const part_item: RequestBudgetItem = {
          ...message_item, category: part.type === "tool_call" ? "tool_input" : part.type === "tool_result" ? "tool_result" : `${message.role}_${part.type}`,
          part_index: part_offset + 1, tool_name: is_tool ? part.tool_name : null,
          tool_call_id: is_tool ? part.tool_call_id : null,
          estimated_tokens: estimate_content_tokens(part),
        };
        if (!largest_item || part_item.estimated_tokens > largest_item.estimated_tokens) largest_item = part_item;
      }
      if (part.type === "tool_result") largest_tool_result_bytes = Math.max(largest_tool_result_bytes, Buffer.byteLength(JSON.stringify(part.content)));
    }
  }
  return { ...budget, estimated_input_tokens, fixed_tokens, input_budget_ratio,
    pressure: input_pressure(input_budget_ratio),
    estimate_source: incremental ? "provider_incremental" : "local_full", local_input_tokens, ...incremental,
    context_window_ratio: window && window > 0 ? estimated_input_tokens / window : null,
    request_bytes, largest_tool_result_bytes,
    ...token_estimate, largest_item } as const;
}

/** 生成超限终态；最大输入仅用于定位，不据此推断历史能否摘要。 */
function request_budget_error(reason: string, diagnostic: ReturnType<typeof measure_request>): Error {
  const { estimated_input_tokens, fixed_tokens, input_budget, largest_item } = diagnostic;
  const available_tokens = input_budget === null ? null : input_budget - fixed_tokens;
  const category = available_tokens !== null && available_tokens <= 0 ? "fixed_system_tools"
    : largest_item && available_tokens !== null && largest_item.estimated_tokens > available_tokens ? "single_input" : "total_request";
  const budget_ratio = input_budget && input_budget > 0 ? estimated_input_tokens / input_budget : null;
  return new Error(`Model request exceeds input budget: ${reason} (category=${category}, estimated_input_tokens=${estimated_input_tokens}, input_budget=${input_budget}, input_budget_ratio=${budget_ratio}, fixed_tokens=${fixed_tokens}, available_tokens=${available_tokens}, largest_item=${JSON.stringify(largest_item)})`);
}

/** 已知窗口时在发送前推进稳定历史并重新测量；窗口未知时保留诊断并直接发送。 */
export async function fit_request(input: {
  /** 仅限当前执行器的普通请求；摘要与候选投影各自全量计量。 */
  prefix_tracker?: RequestPrefixTracker;
  /** 本轮是否有待处理或已经处理的主动压缩。 */
  pressure_state?: SessionStepCheckpoint["pressure"];
  /** 每次推进后重新读取派生 checkpoint 并组装最终输入。 */
  resolve: () => Promise<SessionStepExecutionInput>;
  /** 通过 Session 既有动作生命周期推进稳定历史。 */
  advance: () => Promise<boolean>;
  /** 当前 Turn 的取消信号，取消后不能继续摘要或发送。 */
  signal: AbortSignal;
  /** 只输出规模元信息的诊断回调。 */
  report: (diagnostic: ReturnType<typeof measure_request> & {
    /** 当前请求前推进次数。 */
    advance_count: number;
    /** 预检最终决策，和执行器使用同一个结果。 */
    decision: ReturnType<typeof preflight_decision> | "fixed_over_limit";
  }) => Promise<void>;
}) {
  let previous_tokens = Infinity;
  for (let advance_count = 0; advance_count <= MAX_PREFLIGHT_ADVANCES; advance_count++) {
    input.signal.throwIfAborted();
    let step = await input.resolve();
    input.signal.throwIfAborted();
    let diagnostic = measure_request(step, input.prefix_tracker);
    // 可选图片先退为引用，再考虑历史摘要；避免自动图片使普通对话无法继续。
    while (diagnostic.pressure === "request_budget") {
      input.signal.throwIfAborted();
      const messages = omit_oldest_automatic_image(step.messages);
      if (!messages) break;
      step = { ...step, messages };
      diagnostic = measure_request(step, input.prefix_tracker);
    }
    const { input_budget, estimated_input_tokens, fixed_tokens } = diagnostic;
    const decision = input_budget !== null && fixed_tokens >= input_budget ? "fixed_over_limit"
      : preflight_decision(diagnostic.pressure, advance_count ? "handled" : input.pressure_state ?? "initial",
          diagnostic.estimate_source === "provider_incremental");
    await input.report({ ...diagnostic, advance_count, decision });
    input.signal.throwIfAborted();
    // 未声明窗口不代表超限；保留估算，由 Provider 校验实际上下文上限。
    if (input_budget === null) return { step, decision } as const;
    if (decision === "fixed_over_limit") throw request_budget_error("fixed system/tools exhaust the input budget", diagnostic);
    // 只携带最终可发送的占比，避免强制压缩前的超限估算再触发轮末维护。
    if (decision !== "request_budget") {
      return { decision, step: {
        ...step, input_budget,
        estimated_window_ratio: diagnostic.context_window_ratio ?? undefined,
        estimated_input_budget_ratio: diagnostic.input_budget_ratio ?? undefined,
      } } as const;
    }
    if (estimated_input_tokens >= previous_tokens) throw request_budget_error("context compaction made no request-budget progress", diagnostic);
    if (advance_count === MAX_PREFLIGHT_ADVANCES) throw request_budget_error("request-budget compaction limit reached", diagnostic);
    previous_tokens = estimated_input_tokens;
    input.signal.throwIfAborted();
    let advanced: boolean;
    try {
      advanced = await input.advance();
    } catch (error) {
      input.signal.throwIfAborted();
      if (error instanceof Error && "code" in error && error.code === "context_compaction_unavailable") {
        throw request_budget_error(error.message, diagnostic);
      }
      throw error;
    }
    input.signal.throwIfAborted();
    if (!advanced) throw request_budget_error("composer declined to advance the current history", diagnostic);
  }
  throw new Error("Request budgeting did not reach a terminal state");
}
