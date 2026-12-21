/**
 * Agent Power：当前 City 内其它 Agent 的具名 power。
 *
 * 关键点（中文）
 * - 模型侧工具名是 `agent`；动作 id 由组名拼成，与拆分前完全一致：`agent.list`、`agent.create`。
 * - Agent 目录与工作服务由统一 PowerContext 句柄提供，协作认知边界是 City。
 * - list 负责发现，create 创建持久 Agent；持续规则由 hooks.* 管理，会话协作统一通过 Session Power。
 */

import { project_actions } from "../../../power/projects/ProjectActions.js";
import type { PowerProjects } from "../../../power/projects/PowerProjects.js";
import { hook_actions } from "../../../hooks/HookActions.js";
import type { ResolveChatHooks } from "../../../types/hooks/HookRuntime.js";
import type { CityCreateAgent } from "@/city/types/CityCreateAgent.js";
import { CityGroupPower } from "@/city/power/builtin/CityGroupPower.js";
import { AgentGroup } from "@/city/power/builtin/groups/AgentGroup.js";

/** Agent Power：发现当前 City 中可见的其它 Agent。 */
export class AgentPower extends CityGroupPower {
  readonly name = "agent";
  readonly title = "Agent";
  readonly description =
    "Discover agents by personal name, optional roles, and capabilities; create persistent agents with that identity. Use Session Power to start and interact with directly created Work Sessions across Agents.";

  constructor(resolve_hooks: ResolveChatHooks, programs: PowerProjects, create_agent?: CityCreateAgent) {
    super([new AgentGroup(create_agent)]);
    Object.assign(this.actions, hook_actions(resolve_hooks), project_actions(programs, resolve_hooks));
  }
}
