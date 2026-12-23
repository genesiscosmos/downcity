/**
 * 将本地 City 已拥有的 Block 导出为请求级能力。
 * 执行仍经过提供方 Block runtime，不复制 City 上下文到远端或跳过宿主装配。
 */
import { z } from "zod";
import type { PromptBlock, PromptBlockCallContext } from "@downcity/type";
import type { BlockDefinition } from "./types/BlockRuntime.js";
import type { BlockRuntimeHost, BlockCallSite } from "./types/BlockCallSite.js";

/**
 * 显式导出已有 Block；resolve_site 由调用方把远端身份映射到本地主体与资源权限。
 * instruction 是本轮使用指令，不自动执行 Block 的 City system hook。
 */
export function export_prompt_block(
  block: BlockDefinition,
  host: BlockRuntimeHost,
  resolve_site: (context: PromptBlockCallContext) => BlockCallSite,
  instruction?: string,
): PromptBlock {
  return {
    name: block.name, title: block.title, description: block.description, instruction,
    actions: Object.fromEntries(Object.entries(block.actions ?? {}).map(([name, action]) => [name, {
      description: action.description, returns: action.returns, access: action.access, examples: action.examples,
      input_schema: action.input_schema?.json_schema
        ?? (action.input_schema?.zod ? z.toJSONSchema(action.input_schema.zod) : { type: "object", properties: {}, additionalProperties: false }),
      timeout_ms: action.timeout_ms,
      execute: async (input, context) => {
        if (host.get_block(block.name) !== block) throw new Error("Exported Block is no longer registered in its host");
        const site = resolve_site(context);
        const result = await host.run_action({ block: block.name, action: name, payload: input, site: { ...site, abort_signal: context.abort_signal } });
        if (!result.success) throw new Error(result.error || result.message || "Block Action failed");
        if (result.messages?.length) throw new Error("Request-level Blocks do not support cross-host messages");
        return result.data ?? null;
      },
    }])),
  };
}
