/**
 * Downcity 模型 Step 执行模块。
 *
 * 模块直接消费 `ModelStreamEvent`、生成 canonical Assistant Parts，并执行本 Step 的工具调用。
 * 按需将正文围栏切成独立的文本流，校验后再提交为正式 View Part。
 */

import { IUIStream, is_iui_start, publish_iui_parts } from "./IUIStream.js";
import {
  read_model_error,
  type ModelError,
  type ModelCall,
  type ModelClient,
  type ModelFinishReason,
  type ModelJsonValue,
  type ModelMessage,
  type ModelStreamEvent,
  type ModelUsage,
} from "@downcity/type";
import type { BoundAgentTool, ToolCallSite } from "@/types/tool/BoundAgentTool.js";
import { build_model_step_call } from "./ModelStepCall.js";
import type { SessionSystemMessage } from "@downcity/type";
import type { SessionAssistantOutput } from "@/types/turn/SessionAssistantOutput.js";
import type {
  SessionAgentMessagePart,
  SessionAgentToolPart,
} from "@downcity/type";
import { consume_model_stream, type ModelStreamDiagnostic } from "@/model/ModelStreamConsumer.js";
import { ModelStreamFailure } from "./ModelStreamFailure.js";
import { validate_tool_input } from "@/model/ToolInputValidation.js";
import { is_lookup_tool } from "./results/LookupTool.js";
import { ModelResponseCommitFailure } from "./ModelResponseCommitFailure.js";
import { ResultSaveFailure } from "./results/ResultSaveFailure.js";
import { project_tool_result } from "./messages/ToolResultProjection.js";
import { tool_part_id } from "./results/ResultReference.js";
import { RESULT_TOKENS, result_tokens } from "./results/ResultDisclosure.js";

/** 单个工具调用的执行事实。 */
export interface ModelStepToolCall {
  /** 工具调用 ID。 */
  tool_call_id: string;
  /** 工具名称。 */
  tool_name: string;
  /** 已解析工具输入。 */
  input: ModelJsonValue;
  /** 模型生成的工具输入无法解析时记录的错误。 */
  input_error?: string;
}

/** 单个工具结果的执行事实。 */
export interface ModelStepToolResult extends ModelStepToolCall {
  /** 工具执行是否成功。 */
  success: boolean;
  /** 工具返回或错误信息；完整业务结果。 */
  output: unknown;
  /** 保存成功后的 canonical Tool Part，包含实际披露视图。 */
  saved_part?: SessionAgentToolPart;
}

/** Agent 内部单个模型 Step 的稳定结果。 */
export interface ModelStepResult {
  /** 聚合后的普通文本。 */
  text: string;
  /** 标准完成原因。 */
  finish_reason: ModelFinishReason;
  /** Provider 返回的累计 usage。 */
  usage?: ModelUsage;
  /** 当前 Step 的工具调用。 */
  tool_calls: ModelStepToolCall[];
  /** 当前 Step 的工具结果。 */
  tool_results: ModelStepToolResult[];
  /** 供诊断代码读取的内容事实。 */
  content: Array<Record<string, unknown>>;
}

/** 执行一个模型 Step 的输入。 */
export interface RunModelStepInput {
  /** Session 为当前请求提供的原生 Markdown 界面发布入口。 */
  resolve_iui?: import("@/types/session/SessionExecution.js").SessionStepExecutionInput["resolve_iui"];
  /** 工具循环达到上限的专用收尾允许空响应，由上层返回上限错误。 */
  allow_empty_response?: boolean;
  /** 当前 Step 的模型客户端。 */
  model: ModelClient;
  /** 当前 System 消息。 */
  system: SessionSystemMessage[];
  /** 当前模型上下文。 */
  messages: ModelMessage[];
  /** 当前可用工具运行时；上下文已在包装层绑定。 */
  tools: Record<string, BoundAgentTool>;
  /** 当前取消信号。 */
  abort_signal: AbortSignal;
  /** 仅约束模型请求的恢复信号；工具执行继续使用原始 turn 取消信号。 */
  model_abort_signal?: AbortSignal;
  /** canonical Assistant 输出端口。 */
  assistant_output?: SessionAssistantOutput;
  /** 已经固定的完整请求；重试复用此值，不重新解析工具定义。 */
  call?: ModelCall;
  /** 接收通过协议校验的事件，用于隔离保存尝试草稿。 */
  on_event?: (event: ModelStreamEvent) => void;
  /** 完整流校验后读取此请求冻结计量，随响应在同一事务提交。 */
  response_context_usage?: () => Omit<import("@downcity/type").SessionContextUsage, "commit_order"> | undefined;
  /** 完整模型响应可靠提交之后、任何工具执行之前调用。 */
  on_response_committed?: () => Promise<void>;
  /** 可选模型流阶段诊断；只传递时序和事件类型，不包含请求正文。 */
  on_diagnostic?: (diagnostic: ModelStreamDiagnostic) => void | Promise<void>;
}

/** 执行一个 Downcity 模型 Step 并收敛工具结果。 */
export async function run_model_step(input: RunModelStepInput): Promise<{
  /** 当前 Step 的 canonical Assistant Parts。 */
  assistant_parts: SessionAgentMessagePart[];
  /** 当前 Step 的运行结果。 */
  step_result: ModelStepResult;
}> {
  const call: ModelCall = input.call ?? build_model_step_call(input.system, input.messages, input.tools);
  const collector = new StepEventCollector();
  const stream = input.resolve_iui ? new IUIStream() : undefined;
  await consume_model_stream(
    input.model,
    call,
    input.model_abort_signal ?? input.abort_signal,
    () => collector.has_partial_output(),
    async (event) => {
      for (const segment of stream?.accept(event) ?? [event]) {
        await input.assistant_output?.write_model_event(segment);
        collector.accept(segment);
      }
      input.on_event?.(event);
    },
    input.on_diagnostic,
  );
  input.model_abort_signal?.throwIfAborted();
  input.abort_signal.throwIfAborted();
  const collected = collector.finish();
  if (collected.finish_reason === "unknown" || (!input.allow_empty_response && !collected.text.trim() && collected.tool_calls.length === 0)) {
    throw new ModelStreamFailure(describe_unusable_response(collected, call.max_output_tokens), collector.has_partial_output());
  }
  if (input.resolve_iui) {
    await publish_iui_parts(collected.assistant_parts, input.resolve_iui, input.abort_signal, collected.finish_reason);
  }
  // 完整流先可靠提交，再允许任何工具开始执行；保存失败不进入请求自动重试。
  if (input.assistant_output) {
    try { await input.assistant_output.finish_step(collected.assistant_parts, input.response_context_usage?.()); }
    catch (error) { throw new ModelResponseCommitFailure(error); }
  }
  await input.on_response_committed?.();
  input.abort_signal.throwIfAborted();
  const tool_results = await execute_tools(
    collected.tool_calls,
    input,
    call.messages,
  );
  const assistant_parts = append_tool_results(
    collected.assistant_parts,
    tool_results,
  );
  return {
    assistant_parts,
    step_result: {
      text: collected.text,
      finish_reason: collected.finish_reason,
      ...(collected.usage ? { usage: collected.usage } : {}),
      tool_calls: collected.tool_calls,
      tool_results,
      content: collected.tool_calls.map((tool_call) => ({
        type: "tool-call",
        ...tool_call,
      })),
    },
  };
}

/** 仅根据收到的事件描述响应，不把未报告用量或推理误认为零或推断出的根因。 */
function describe_unusable_response(collected: ReturnType<StepEventCollector["finish"]>, max_output_tokens?: number): ModelError {
  const reasoning_observed = collected.assistant_parts.some(part => part.type === "reasoning"
    && (part.text.trim().length > 0 || part.reasoning_signature || part.provider_metadata));
  const output_summary = collected.text.trim() ? "text observed"
    : collected.tool_calls.length ? "tool calls observed"
    : reasoning_observed ? "reasoning-only output; no text or tool calls"
      : "no text or tool calls; no reasoning content observed";
  const summary = collected.finish_reason === "unknown" ? "Model returned an unknown finish reason"
    : collected.finish_reason === "length" ? "Model reached the output limit without text or tool calls"
      : "Model returned no usable text or tool calls";
  const usage = Object.entries(collected.usage ?? {}).filter(([key, value]) =>
    ["input_tokens", "output_tokens", "total_tokens", "cached_input_tokens", "cache_write_tokens", "reasoning_tokens"].includes(key)
      && Number.isSafeInteger(value) && value >= 0).map(([key, value]) => `${key}=${value}`).join(", ");
  const request_id = read_model_error({ code: "provider_error", request_id: collected.request_id })!.request_id;
  const budget = typeof max_output_tokens === "number" && Number.isSafeInteger(max_output_tokens) && max_output_tokens > 0 ? max_output_tokens : "not_configured";
  const retryable = collected.finish_reason !== "length";
  return read_model_error({
    code: "provider_error", error_source: "agent", error_phase: "validate", retryable, request_id,
    message: `[agent/validate] ${summary}; finish_reason=${collected.finish_reason}; ${output_summary}; tool_calls=${collected.tool_calls.length}; max_output_tokens=${budget}; usage: ${usage || "unreported"}; request_id=${request_id ?? "unavailable"}`,
  })!;
}

/**
 * 模型事件聚合器。
 *
 * 内容块在 start 时按 content_id 登记并固定顺序；delta 与 finish 只更新原块。
 * 多个内容块允许交错结束，最终快照仍须与 canonical Writer 的开始顺序一致。
 */
class StepEventCollector {
  private readonly parts_by_content_id = new Map<string, SessionAgentMessagePart>();
  private readonly tool_by_content_id = new Map<string, ModelStepToolCall>();
  private request_id?: string;
  private usage?: ModelUsage;
  private finish_reason?: ModelFinishReason;
  private text = "";

  /** 当前调用是否已经产生不可安全重复的模型输出。 */
  has_partial_output(): boolean {
    return this.text.length > 0 ||
      [...this.parts_by_content_id.values()].some((part) => part.type !== "text");
  }

  /** 消费单个标准模型事件。 */
  accept(event: ModelStreamEvent): void {
    if (event.type === "model_start") {
      this.request_id = event.request_id;
    } else if (event.type === "text_start" || event.type === "reasoning_start") {
      const type = event.type === "text_start" ? "text" : "reasoning";
      this.parts_by_content_id.set(event.content_id, {
        part_id: `${type}:${event.content_id}`,
        sequence: this.parts_by_content_id.size + 1,
        ...(is_iui_start(event)
          ? { type: "text" as const, preview: "iui" as const } : { type }),
        text: "",
        state: "streaming",
      });
    } else if (event.type === "text_delta" || event.type === "reasoning_delta") {
      const type = event.type === "text_delta" ? "text" : "reasoning";
      const part = this.require_text_part(event.content_id, type);
      part.text += event.delta;
      if (event.type === "text_delta") this.text += event.delta;
    } else if (event.type === "text_finish" || event.type === "reasoning_finish") {
      const type = event.type === "text_finish" ? "text" : "reasoning";
      const part = this.require_text_part(event.content_id, type);
      part.state = "done";
      if (event.type === "reasoning_finish" && part.type === "reasoning" && event.signature) {
        part.reasoning_signature = event.signature;
      }
      if (event.type === "reasoning_finish" && part.type === "reasoning" && event.provider_metadata) part.provider_metadata = event.provider_metadata;
    } else if (event.type === "tool_call_start") {
      this.tool_by_content_id.set(event.content_id, {
        tool_call_id: event.tool_call_id,
        tool_name: event.tool_name,
        input: {},
      });
      this.parts_by_content_id.set(event.content_id, {
        part_id: tool_part_id(event.tool_call_id),
        sequence: this.parts_by_content_id.size + 1,
        type: "tool",
        tool_call_id: event.tool_call_id,
        tool_name: event.tool_name,
        state: "input-streaming",
      });
    } else if (event.type === "tool_call_finish") {
      const tool = this.tool_by_content_id.get(event.content_id);
      const part = this.parts_by_content_id.get(event.content_id);
      if (!tool || part?.type !== "tool") {
        throw new Error(`Model Step Tool Part not found: ${event.content_id}`);
      }
      tool.input = event.input;
      if (event.input_error) tool.input_error = event.input_error;
      part.input = event.input;
      if (event.provider_metadata) part.provider_metadata = event.provider_metadata;
      part.state = "ready";
    } else if (event.type === "model_usage") {
      this.usage = event.usage;
    } else if (event.type === "model_finish") {
      this.finish_reason = event.finish_reason;
    }
  }

  /** 返回完整 Step 聚合结果。 */
  finish(): {
    /** 已收集的 canonical 内容块，不含工具执行结果。 */
    assistant_parts: SessionAgentMessagePart[];
    /** 实际收到的标准完成原因。 */
    finish_reason: ModelFinishReason;
    /** model_start 的流标识；来源不一定是供应商。 */
    request_id?: string;
    /** 实际报告的累计用量，缺失字段保持未知。 */
    usage?: ModelUsage;
    /** 已聚合的普通文本。 */
    text: string;
    /** 模型产生的工具调用。 */
    tool_calls: ModelStepToolCall[];
  } {
    if (!this.finish_reason) throw new Error("Model stream ended without model_finish");
    return {
      assistant_parts: [...this.parts_by_content_id.values()],
      finish_reason: this.finish_reason,
      ...(this.request_id ? { request_id: this.request_id } : {}),
      ...(this.usage ? { usage: this.usage } : {}),
      text: this.text,
      tool_calls: [...this.tool_by_content_id.values()],
    };
  }

  /** 读取由 start 创建的正文或推理块，后续事件不得改变类型与位置。 */
  private require_text_part(
    content_id: string,
    type: "text" | "reasoning",
  ): Extract<SessionAgentMessagePart, { type: "text" | "reasoning" }> {
    const part = this.parts_by_content_id.get(content_id);
    if (!part || (part.type !== "text" && part.type !== "reasoning") || part.type !== type) {
      throw new Error(`Model Step ${type} Part not found: ${content_id}`);
    }
    return part;
  }
}

/** 执行当前 Step 中的全部工具调用。 */
async function execute_tools(
  calls: ModelStepToolCall[],
  input: RunModelStepInput,
  messages: ModelMessage[],
): Promise<ModelStepToolResult[]> {
  const results: ModelStepToolResult[] = [];
  for (const call of calls) {
    input.abort_signal.throwIfAborted();
    const tool = input.tools[call.tool_name];
    const result = await execute_tool(call, input, messages);
    try {
      const saved = await input.assistant_output?.write_tool_result({
        tool_call_id: result.tool_call_id, tool_name: result.tool_name,
        summarize: tool?.summarize,
        succeeded: result.success, output: result.output, disclosed: result.success && is_lookup_tool(tool),
      });
      if (saved) result.saved_part = saved;
      else if (result_tokens(project_tool_result(result.output)) > RESULT_TOKENS) {
        throw new Error("canonical result storage unavailable");
      }
    } catch (error) {
      // 持久化错误在业务执行 catch 之外：操作已发生，禁止自动重新执行。
      throw new ResultSaveFailure(error);
    }
    results.push(result);
    // 已执行操作先保存快照，再响应取消；同一批次后续工具不得继续执行。
    input.abort_signal.throwIfAborted();
  }
  return results;
}

/** 执行一次业务工具，保存和披露由外层串行收口，绝不纳入业务重试。 */
async function execute_tool(call: ModelStepToolCall, input: RunModelStepInput, messages: ModelMessage[]): Promise<ModelStepToolResult> {
  if (call.input_error) return { ...call, success: false, output: { error: call.input_error } };
  const tool = input.tools[call.tool_name];
  if (!tool || typeof tool.execute !== "function") {
    return { ...call, success: false, output: { error: `Unknown tool: ${call.tool_name}` } };
  }
  try {
    const site: ToolCallSite = { tool_call_id: call.tool_call_id, messages, abort_signal: input.abort_signal };
    const prepared = tool.prepare_input
      ? await tool.prepare_input(call.input, site)
      : { public_input: call.input, execution_input: call.input };
    const validated = validate_tool_input({ tool, tool_name: call.tool_name, input: prepared.execution_input });
    if ("error" in validated) {
      return { ...call, success: false, output: { error: tool.redact_output?.(validated.error) ?? validated.error } };
    }
    input.abort_signal.throwIfAborted();
    const output = await tool.execute(validated.input, site);
    return { ...call, input: prepared.public_input, success: !is_structured_tool_failure(output), output };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ...call, success: false, output: { error: tool.redact_output?.(message) ?? message } };
  }
}

/** 识别 Tool 正常返回的结构化失败，避免把业务失败标记成执行成功。 */
function is_structured_tool_failure(output: unknown): boolean {
  if (!output || typeof output !== "object" || Array.isArray(output)) return false;
  return (output as { success?: unknown }).success === false;
}

/** 将任意工具输出限制为可传输 JSON。 */
function to_model_json_value(value: unknown): ModelJsonValue {
  if (value === undefined) return null;
  return JSON.parse(JSON.stringify(value)) as ModelJsonValue;
}

/** 把工具结果合并到 canonical Tool Parts。 */
function append_tool_results(
  parts: SessionAgentMessagePart[],
  results: ModelStepToolResult[],
): SessionAgentMessagePart[] {
  if (results.length === 0) return parts;
  const result_by_id = new Map(results.map((result) => [result.tool_call_id, result]));
  return parts.map((part) => {
    if (part.type !== "tool") return part;
    const result = result_by_id.get(part.tool_call_id);
    if (!result) return part;
    if (result.saved_part) return { ...result.saved_part, part_id: part.part_id, sequence: part.sequence };
    return result.success
      ? {
          ...part,
          state: "completed",
          output: to_model_json_value(result.output),
        } satisfies SessionAgentToolPart
      : {
          ...part,
          state: "failed",
          output: to_model_json_value(result.output),
          error: read_tool_error(result.output),
        } satisfies SessionAgentToolPart;
  });
}

/** 从结构化工具失败结果中提取可展示错误文本。 */
function read_tool_error(value: unknown): string {
  if (value && typeof value === "object") {
    const result = value as { error?: unknown; message?: unknown; output?: unknown };
    for (const candidate of [result.error, result.message, result.output]) {
      if (typeof candidate === "string" && candidate.trim()) return candidate;
    }
  }
  return "Tool execution failed";
}
