/** 宿主装配 Agent 生命周期与已注册 Power 的窄报告端口；不解释各 Power 私有数据。 */
import path from "node:path";
import { read_agent_lifecycle_references } from "@downcity/agent";
import { ResourceError } from "./ResourceError.js";
import type { City } from "../../city/runtime/City.js";
import { read_local_shell_agent_references } from "../../shell/session/ShellAgentReferences.js";
import type { AgentRepository } from "../repositories/AgentRepository.js";
import type { AgentDeletionFinding, AgentDeletionOwner } from "./types/AgentDeletion.js";

/** 只遍历各 Agent 的委派/完成日志；canonical 小字段仅查询目标 Agent 自身。 */
export function create_agent_lifecycle_owner(root_path: string, agents: AgentRepository, city?: City): AgentDeletionOwner {
  return {
    id: "agent_lifecycle",
    inspect: async (target_agent_id) => {
      const findings: AgentDeletionFinding[] = [];
      for (const config of await agents.list_summaries()) {
        for (const reference of await read_agent_lifecycle_references(path.join(root_path, "agents", config.agent_id), config.agent_id, target_agent_id)) {
          findings.push({ owner: "agent_lifecycle", status: reference.kind.startsWith("unknown_") ? "unknown" : "blocked", kind: reference.kind, details: { ...reference } });
        }
      }
      const runtime = city?.agents.get(target_agent_id);
      if (runtime?.sessions.has_live_execution()) findings.push({ owner: "agent_lifecycle", status: "blocked", kind: "live_execution", details: { agent_id: target_agent_id } });
      return findings;
    },
    ...(city ? { guard: async (agent_id: string) => city.agents.get(agent_id)?.sessions.guard_idle() ?? (() => {}) } : {}),
  };
}

/** 动态实例每次查询都从 City 当前集合取得，新 Power 通过声明端口参与报告。 */
export function collect_power_agent_owners(city: City): AgentDeletionOwner[] {
  return [{
    id: "power_owners",
    inspect: async (agent_id) => {
      const findings: AgentDeletionFinding[] = [];
      for (const snapshot of city.powers.snapshots()) {
        const power = city.powers.get(snapshot.name);
        if (!power) {
          findings.push({ owner: snapshot.name, status: "unknown", kind: "owner_unavailable", details: {} });
          continue;
        }
        if (power.agent_resources) findings.push(...await power.agent_resources.inspect(agent_id));
      }
      return findings;
    },
    guard: async (agent_id) => {
      const releases: (() => void)[] = [city.powers.guard_membership()];
      try {
        for (const snapshot of city.powers.snapshots()) {
          const owner = city.powers.get(snapshot.name)?.agent_resources;
          if (owner?.guard) releases.push(await owner.guard(agent_id));
          // Power 已接受的后台工作可能尚未创建 Session；先报告忙碌，再允许外层关闭 Session 入口。
          if (owner) {
            const findings = await owner.inspect(agent_id);
            if (findings.length) throw new ResourceError(findings.some(finding => finding.status === "unknown") ? "needs_review" : "dependency_conflict", "Power still owns Agent resources", 4, false, { findings });
          }
        }
      } catch (error) { for (const release of releases.reverse()) release(); throw error; }
      return () => { for (const release of releases.reverse()) release(); };
    },
  }];
}

/** Shell 自己报告已加载与离线 scope；宿主只做公开报告适配。 */
export function create_shell_agent_owner(root_path: string, city?: City): AgentDeletionOwner {
  return {
    id: "shell",
    inspect: async (agent_id) => {
      const findings: AgentDeletionFinding[] = [];
      const live_workspaces = new Set<string>();
      for (const workspace of city?.workspaces.list() ?? []) {
        const shell = workspace.shell;
        if (!shell) continue;
        live_workspaces.add(workspace.id);
        if (!shell.inspect_agent_resources) {
          findings.push({ owner: "shell", status: "unknown", kind: "shell_evidence_unavailable", details: { workspace_id: workspace.id } });
          continue;
        }
        for (const reference of await shell.inspect_agent_resources(agent_id)) findings.push({ owner: "shell", status: reference.kind === "shell_unknown_process" ? "unknown" : "blocked", kind: reference.kind, details: { workspace_id: workspace.id, ...reference } });
      }
      for (const reference of await read_local_shell_agent_references(root_path, agent_id)) {
        if (live_workspaces.has(reference.workspace_id)) continue;
        findings.push({ owner: "shell", status: reference.kind === "shell_unknown_process" ? "unknown" : "blocked", kind: reference.kind, details: { ...reference } });
      }
      return findings;
    },
    ...(city ? { guard: async (agent_id: string) => {
      const releases: (() => void)[] = [];
      try {
        for (const workspace of city.workspaces.list()) if (workspace.shell) {
          if (!workspace.shell.guard_agent_resources) throw new Error("needs_review: Shell admission guard unavailable");
          releases.push(workspace.shell.guard_agent_resources(agent_id));
        }
      } catch (error) { for (const release of releases.reverse()) release(); throw error; }
      return () => { for (const release of releases.reverse()) release(); };
    } } : {}),
  };
}
