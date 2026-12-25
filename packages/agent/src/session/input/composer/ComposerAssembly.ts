/** 为内置 Composer 及手动压缩预览组装冻结的基础指令。 */
import type { AgentSessionSystemBlock } from "@/types/agent/SessionTypes.js";
import type { SessionComposeInput } from "@/types/session/SessionComposer.js";
import { build_session_system_blocks } from "@/session/input/SessionSystem.js";

/** 把当前 Step 生效的 instruction 与 Block 提供的指令片段 组装成 system blocks。 */
export async function build_composer_system_blocks(
  input: SessionComposeInput,
): Promise<AgentSessionSystemBlock[]> {
  return await build_session_system_blocks({
    agent_id: input.session.agent_id,
    project_root: input.session.project_root,
    session_id: input.session.session_id,
    created_at: input.session.created_at,
    timezone: input.session.timezone,
    get_instruction_system_blocks: () => [
      ...(input.state.instruction_system_blocks ?? []),
    ],
    get_block_system_fragments: async () => [
      ...(input.state.block_system_fragments ?? []),
    ],
  });
}
