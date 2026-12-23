/**
 * Agent Block：当前 City 内其它 Agent 的具名 block。
 *
 * 关键点（中文）
 * - 模型侧工具名是 `agent`；动作 id 由组名拼成，与拆分前完全一致：`agent.list`、`agent.create`。
 * - Agent 目录与工作服务由统一 BlockContext 句柄提供，协作认知边界是 City。
 * - list 负责发现，create 创建持久 Agent；持续规则由 hooks.* 管理，会话协作统一通过 Session Block。
 */

import { project_actions } from "../../../block/projects/ProjectActions.js";
import type { BlockProjects } from "../../../block/projects/BlockProjects.js";
import { hook_actions } from "../../../hooks/HookActions.js";
import type { ResolveChatHooks } from "../../../types/hooks/HookRuntime.js";
import type { CityCreateAgent } from "@/city/types/CityCreateAgent.js";
import { CityGroupBlock } from "@/city/block/builtin/CityGroupBlock.js";
import { AgentGroup } from "@/city/block/builtin/groups/AgentGroup.js";

/** Agent Block：发现当前 City 中可见的其它 Agent。 */
export class AgentBlock extends CityGroupBlock {
  readonly name = "agent";
  readonly title = "Agent";
  readonly description =
    "Discover agents by personal name, optional roles, and capabilities; create persistent agents with that identity. Use Session Block to start and interact with directly created Work Sessions across Agents.";

  constructor(resolve_hooks: ResolveChatHooks, programs: BlockProjects, create_agent?: CityCreateAgent) {
    super([new AgentGroup(create_agent)]);
    Object.assign(this.actions, hook_actions(resolve_hooks), project_actions(programs, resolve_hooks));
  }
}
