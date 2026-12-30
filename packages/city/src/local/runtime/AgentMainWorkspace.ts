/**
 * Agent 私有主 Workspace 的共用宿主装配。
 * 目录与标识跨产品一致；实例仅加入 City，不登记为用户项目。宿主负责具体运行能力。
 */
import path from "node:path";
import { mkdir } from "node:fs/promises";
import type { CityCore as City } from "../../city/runtime/CityCore.js";
import type { WorkspaceRuntime } from "@downcity/type";
import type { LocalWorkspaceConfig } from "../types/LocalConfig.js";
import { get_agent_main_workspace_id } from '../../workspace/WorkspaceIdentity.js';
export { agent_main_workspace_owner, get_agent_main_workspace_id } from '../../workspace/WorkspaceIdentity.js';

/** 私有目录沿用 Agent 存储的编码规则，不使用调用者 cwd。 */
export function get_agent_main_workspace_path(root_path: string, agent_id: string): string {
  return path.join(root_path, "agents", encodeURIComponent(agent_id), "main");
}

/** 并发装配共享同一 Promise，City 持有最终实例和释放责任。 */
export class AgentMainWorkspaces {
  /** 仅保存正在进行的装配，失败后允许重新请求。 */
  private readonly pending = new Map<string, Promise<WorkspaceRuntime>>();

  constructor(
    private readonly city: City,
    private readonly root_path: string,
    private readonly create_workspace: (config: LocalWorkspaceConfig) => Promise<WorkspaceRuntime>,
  ) {}

  /** 创建或取用 Agent 私有 Workspace，不写入项目 Repository。 */
  async require(agent_id: string): Promise<WorkspaceRuntime> {
    const workspace_id = get_agent_main_workspace_id(agent_id);
    const existing = this.city.workspaces.get(workspace_id);
    if (existing) return existing;
    const pending = this.pending.get(agent_id);
    if (pending) return await pending;
    const operation = this.create(agent_id);
    this.pending.set(agent_id, operation);
    try { return await operation; }
    finally { this.pending.delete(agent_id); }
  }

  private async create(agent_id: string): Promise<WorkspaceRuntime> {
    const workspace_path = get_agent_main_workspace_path(this.root_path, agent_id);
    await mkdir(workspace_path, { recursive: true, mode: 0o700 });
    return this.city.workspaces.add(await this.create_workspace({
      workspace_id: get_agent_main_workspace_id(agent_id), workspace_path,
      name: `${agent_id} main`, created_at: "", updated_at: "",
    }));
  }
}
