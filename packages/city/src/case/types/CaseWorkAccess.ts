/** Case 适配器借用的最小 Agent/Workspace 宿主能力；不包含跨主体控制或权限写入。 */
import type { Agent } from "@downcity/agent";
import type { WorkspaceRuntime } from "@downcity/type";

export interface CaseWorkAccess {
  /** 只返回宿主已登记、生命周期有效的 Agent。 */
  get_agent(agent_id: string): Agent | null;
  /** 校验最新资源门禁并解析同 ID 的 Workspace。 */
  enter_workspace(agent_id: string, workspace_id: string): Promise<WorkspaceRuntime>;
}
