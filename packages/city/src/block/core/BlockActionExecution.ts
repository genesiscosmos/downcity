/**
 * Block Action 统一执行流水线。
 *
 * 关键点（中文）
 * - Registry 负责解析 Action，本模块统一处理 payload、调用身份、审批、取消、超时与错误结果。
 * - 超时采用协作式取消：运行时触发 abort_signal，Action 必须把信号传给网络、轮询和长任务。
 * - 声明 `approval` 的动作在参数校验之后、执行之前统一请求审批，动作实现不自己读取审批模式。
 * - 环境组装交给 `BlockContextProvider`：本模块只负责「造出 call，然后请容器补齐环境」。
 * - Action 普通失败只返回业务结果，不修改 Block 生命周期状态。
 */

import { service_handlers, type ServiceCall } from "../authoring/ServiceCall.js";
import type { BlockAction, BlockActions, BlockActionResult } from "@/block/index.js";
import type { BlockCallSite, BlockRuntimeHost } from "@/block/index.js";
import { validate_session_view_content, type JsonValue } from "@downcity/type";
import { request_block_action_approval, requires_plan_approval } from "./BlockActionApproval.js";
import { assert_public_execution_input, redact_public_value } from "./BlockPrivateValues.js";

/** Action 超时写入 abort_signal.reason 的内部错误。 */
class BlockActionTimeoutError extends Error {
  constructor(
    readonly block_name: string,
    readonly action_name: string,
    readonly timeout_ms: number,
  ) {
    super(`Block action timed out after ${timeout_ms} ms: ${block_name}.${action_name}`);
    this.name = "BlockActionTimeoutError";
  }
}

/** Action 取消信号及其清理行为。 */
interface BlockActionAbortScope {
  /** 传给 Action 的统一取消信号。 */
  signal: AbortSignal;
  /** 清理上游监听与超时计时器。 */
  dispose(): void;
}

/** Action 执行流水线输入。 */
export interface ExecuteBlockActionInput {
  /** 容器运行时端口；用于组装本次调用的环境。 */
  host: BlockRuntimeHost;
  /** 当前 Block 稳定名称。 */
  block_name: string;
  /** 当前 Action 稳定名称。 */
  action_name: string;
  /** 当前 Action 定义。 */
  action: BlockActions[string];
  /** 未校验的调用 payload。 */
  payload: JsonValue;
  /** 本次调用的来源身份。 */
  site: BlockCallSite | ServiceCall;
}

/** 读取异常的稳定可读文本。 */
function error_message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 创建稳定失败结果。 */
function failure_result(message: string): BlockActionResult<JsonValue> {
  return { success: false, error: message, message };
}

/** 校验并解析 Action payload。 */
function parse_action_payload(
  input: ExecuteBlockActionInput,
): BlockActionResult<JsonValue> | { input: JsonValue } {
  const schema = input.action.input_schema?.zod;
  if (!schema) return { input: input.payload };
  const parsed = schema.safeParse(input.payload);
  if (parsed.success) return { input: parsed.data as JsonValue };
  return failure_result(
    `Invalid payload for ${input.block_name}.${input.action_name}: ${parsed.error.message}`,
  );
}

/** 解析 Action 的可选协作式超时。 */
function resolve_timeout_ms(action: BlockActions[string]): number | undefined {
  if (action.timeout_ms === undefined) return undefined;
  if (!Number.isInteger(action.timeout_ms) || action.timeout_ms <= 0) {
    throw new Error("Block action timeout_ms must be a positive integer");
  }
  return action.timeout_ms;
}

/** 合并上游取消和 Action 超时，并返回可清理的统一信号。 */
function create_abort_scope(input: {
  block_name: string;
  action_name: string;
  source_signal?: AbortSignal;
  timeout_ms?: number;
}): BlockActionAbortScope {
  if (!input.timeout_ms && input.source_signal) {
    return { signal: input.source_signal, dispose: () => undefined };
  }

  const controller = new AbortController();
  const abort_from_source = () => {
    if (!controller.signal.aborted) controller.abort(input.source_signal?.reason);
  };
  if (input.source_signal?.aborted) {
    abort_from_source();
  } else {
    input.source_signal?.addEventListener("abort", abort_from_source, { once: true });
  }

  const timeout_ms = input.timeout_ms;
  const timeout = timeout_ms
    ? setTimeout(() => {
        if (!controller.signal.aborted) {
          controller.abort(new BlockActionTimeoutError(
            input.block_name,
            input.action_name,
            timeout_ms,
          ));
        }
      }, timeout_ms)
    : undefined;

  return {
    signal: controller.signal,
    dispose: () => {
      input.source_signal?.removeEventListener("abort", abort_from_source);
      if (timeout) clearTimeout(timeout);
    },
  };
}

/** 运行一个已经解析到具体 Block 的 Action。 */
export async function execute_block_action(
  input: ExecuteBlockActionInput,
): Promise<BlockActionResult<JsonValue>> {
  // Shell owns its audited persistence and streaming path. Other actions can
  // persist arbitrary input or detached work, so their private input stays blocked.
  try {
    if (input.block_name !== "shell") assert_public_execution_input({
      block: input.block_name,
      action: input.action_name,
      payload: input.payload,
    }, input.site.interactions);
  } catch {
    return failure_result(
      "Private input is not supported by City Block execution yet; the call was blocked before execution.",
    );
  }
  const site = input.site;
  if ('caller_block' in site && (input.action.access !== 'read' || input.action.approval ||
    requires_plan_approval(input.action.execute) || !service_handlers.has(input.action.execute))) {
    return failure_result('block_agent_context_required');
  }
  const parsed_payload = parse_action_payload(input);
  if (!("input" in parsed_payload)) return redact_public_value(parsed_payload, input.site.interactions);

  let timeout_ms: number | undefined;
  try {
    timeout_ms = resolve_timeout_ms(input.action);
  } catch (error) {
    return failure_result(
      `${input.block_name}.${input.action_name}: ${error_message(error)}`,
    );
  }

  // 审批在参数校验之后：用户看到的是已经通过 schema 的真实输入，而不是原始入参。
  if (!('caller_block' in site) && input.action.approval && !requires_plan_approval(input.action.execute)) {
    const denied = await request_block_action_approval({
      block_name: input.block_name,
      action_name: input.action_name,
      description: input.action.description,
      // 审批展示使用独立快照，异步交互不能修改随后真正执行的输入。
      payload: structuredClone(parsed_payload.input),
      require_user: input.action.approval === "always",
      site,
    });
    if (denied) return denied;
  }

  const abort_scope = create_abort_scope({
    block_name: input.block_name,
    action_name: input.action_name,
    source_signal: input.site.abort_signal,
    timeout_ms,
  });

  try {
    if (abort_scope.signal.aborted) {
      return failure_result(
        error_message(abort_scope.signal.reason || "Block action cancelled"),
      );
    }
    let result: BlockActionResult;
    if ('caller_block' in site) {
      const handler = service_handlers.get(input.action.execute);
      if (!handler) return failure_result('block_agent_context_required');
      result = await handler(parsed_payload.input, { caller_block: site.caller_block, abort_signal: abort_scope.signal });
    } else {
      await input.host.check_action?.(input.block_name, input.action_name, site);
      abort_scope.signal.throwIfAborted();
      // 超时信号必须传给动作，因此以覆盖后的来源身份交给容器组装环境。
      const context = input.host.context_for(input.block_name, {
        ...site,
        abort_signal: abort_scope.signal,
      });
      // 仅在同一动作的 schema 校验与审批通过后恢复调用签名，不向目录暴露任意 JSON 调用能力。
      const invocation = {
        context,
        input: parsed_payload.input,
        block_name: input.block_name,
        action_name: input.action_name,
      } as Parameters<BlockAction["execute"]>[0];
      result = await (input.action.execute as BlockAction["execute"])(invocation);
    }
    // 动作已经返回结构化取消结果时保留其执行 ID 与回执；不能伪装为成功。
    if (abort_scope.signal.aborted && result.success) {
      return failure_result(
        error_message(abort_scope.signal.reason || "Block action cancelled"),
      );
    }
    for (const message of result.messages ?? []) {
      if (message.role !== "agent") continue;
      for (const part of message.parts) {
        if (part.type !== "view") continue;
        validate_session_view_content(part);
        if (!result.success || part.block_id !== input.block_name) {
          throw new Error("Block content must belong to the successful calling Block");
        }
      }
    }
    return redact_public_value(result, input.site.interactions);
  } catch (error) {
    return failure_result(redact_public_value(
      abort_scope.signal.aborted
        ? error_message(abort_scope.signal.reason || error)
        : error_message(error),
      input.site.interactions,
    ));
  } finally {
    abort_scope.dispose();
  }
}
