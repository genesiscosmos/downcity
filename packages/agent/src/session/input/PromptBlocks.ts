/**
 * 请求级 Block 的描述校验、Action 执行与 Turn 作用域。
 * 描述采用 JSON 快照；函数留在提供方，不进入 Session 的长期工具注册表。
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AgentTool, ModelJsonValue, PromptBlock, SessionHookContextBlock } from "@downcity/type";
import type { SessionTurnContext } from "@/types/turn/SessionTurnContext.js";

const scopes = new WeakMap<SessionTurnContext, readonly PromptBlock[]>();
const scope_cleanups = new WeakMap<SessionTurnContext, () => void>();
import { describe_prompt_blocks, execute_prompt_block } from "@/block/PromptBlockExecution.js";
export { describe_prompt_blocks, snapshot_prompt_blocks, execute_prompt_block } from "@/block/PromptBlockExecution.js";

/** 只在首条 Prompt 接收时设置本轮作用域。 */
export function set_turn_prompt_blocks(context: SessionTurnContext, blocks: readonly PromptBlock[]): void {
  scopes.set(context, blocks);
  const removers = blocks.map((block) => {
    const signal = block.abort_signal;
    const abort = () => context.lifecycle.abort(signal?.reason ?? new Error("Caller Block unavailable"));
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
    return () => signal?.removeEventListener("abort", abort);
  });
  scope_cleanups.set(context, () => removers.forEach((remove) => remove()));
}

/** Turn 完成后主动解除函数引用。 */
export function clear_turn_prompt_blocks(context: SessionTurnContext): void {
  scope_cleanups.get(context)?.();
  scope_cleanups.delete(context);
  scopes.delete(context);
}

/** 复制提供方描述；不暴露或保留原 Turn。 */
export function read_turn_prompt_blocks(context: SessionTurnContext): readonly PromptBlock[] {
  return [...(scopes.get(context) ?? [])];
}

/** 把本轮 Block 编译为独立模型工具，并保留现有 Action 发现语义。 */
export function compose_prompt_block_tools(context: SessionTurnContext): Record<string, AgentTool> {
  return Object.fromEntries((scopes.get(context) ?? []).map((block) => [block.name, {
    description: `${block.description}\nCall without action to list Actions.`,
    input_schema: z.object({ action: z.string().optional(), args: z.json().optional() }),
    execute: async (payload: {
      /** 省略时查询动作描述。 */ action?: string;
      /** 目标 Action 的 JSON 参数。 */ args?: ModelJsonValue;
    }, site) => {
      if (!payload.action) return describe_prompt_blocks([block])[0]!.actions;
      if (!site.turn_id || !site.abort_signal) throw new Error("Block execution requires a live Turn context");
      return await execute_prompt_block(block, payload.action, payload.args, {
        agent_id: site.agent_id, session_id: site.session_id,
        turn_id: site.turn_id, tool_call_id: site.tool_call_id!,
        call_id: randomUUID(), abort_signal: site.abort_signal,
      });
    },
  } satisfies AgentTool]));
}

/** 本轮指令动态组装，不写入 Session 冻结 system。 */
export function prompt_block_context_fragments(context: SessionTurnContext): SessionHookContextBlock[] {
  return (scopes.get(context) ?? []).map((block) => ({
    source_block: block.name,
    name: "caller_block",
    trust_level: "reference",
    content: `${block.description}${block.instruction ? `\n${block.instruction}` : ""}`,
  }));
}
