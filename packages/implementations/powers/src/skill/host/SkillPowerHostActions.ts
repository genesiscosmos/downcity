/** 共享目录只提供快照和读取；Agent 授权操作仅适用于 MCP。 */
import { read_skill_file } from "../runtime/SkillFile.js";
import fs from "fs-extra";
import type { McpRuntime } from "@/mcp/runtime/McpRuntime.js";
import path from "node:path";
import { createHash as create_hash } from "node:crypto";
import type { PowerJsonValue, PowerLifecycleContext } from "@downcity/city/power";
import { listSkills } from "@/skill/Action.js";
import { resolveSkillPowerOptions } from "@/skill/Config.js";
import { create_skill_root_context } from "@/skill/runtime/AgentRoot.js";
import type { SkillSummary } from "@/skill/types/SkillCommand.js";
import type {
  SkillPageAvailableItem,
  SkillPageReadInput,
  SkillPageSnapshot,
} from "@/skill/types/SkillPage.js";
export interface SkillPowerHostRuntime {
  /** 由 City 绑定的本地数据根。 */
  data_root_path: string;
  /** Owned MCP service supplying safe summaries and persisted Agent assignments. */
  mcp_runtime: McpRuntime;
}

/** 注册 Skill Power 的宿主管理 actions。 */
export function register_skill_power_host_actions(
  context: PowerLifecycleContext,
  runtime: SkillPowerHostRuntime,
): void {
  for (const assigned of [true, false]) {
    context.power.action({
      id: assigned ? "skill.mcp.assign" : "skill.mcp.unassign",
      run: async (input) => {
        const agent_id = read_required_string(input, "agent_id");
        const server_id = read_required_string(input, "server_id");
        if (!(await context.system.list_agents()).some((agent) => agent.agent_id === agent_id)) {
          throw new Error(`Unknown Agent: ${agent_id}`);
        }
        if (assigned && !(await runtime.mcp_runtime.snapshot_servers()).some((server) => server.id === server_id)) {
          throw new Error(`Unknown MCP server: ${server_id}`);
        }
        await runtime.mcp_runtime.assignments.set(agent_id, server_id, assigned);
        return as_json({ ...await create_snapshot(context, runtime), operation_success: true });
      },
    });
  }
  context.power.action({
    id: "skill.snapshot",
    run: async () => as_json(await create_snapshot(context, runtime)),
  });
  context.power.action({
    id: "skill.read_shared",
    run: async (input) => as_json(await read_discovered_skill(
      list_shared_skills(runtime), read_required_string(input, "skill_id"),
    )),
  });
  context.power.action({
    id: "skill.read",
    run: async (input) => as_json(await read_skill(context, runtime, read_read_input(input))),
  });
}

async function create_snapshot(
  context: PowerLifecycleContext,
  runtime: SkillPowerHostRuntime,
): Promise<SkillPageSnapshot> {
  const agents = await context.system.list_agents();
  const views = await Promise.all(agents.map(async (agent) => ({
    agent_id: agent.agent_id,
    name: agent.name,
    mcp_server_ids: await runtime.mcp_runtime.assignments.read(agent.agent_id),
  })));
  const available = list_shared_skills(runtime).map(to_available_item);
  return {
    success: true,
    agents: views,
    mcp_servers: (await runtime.mcp_runtime.snapshot_servers()).map((server) => ({
      ...server,
      linked_agent_ids: views.filter((view) => view.mcp_server_ids.includes(server.id)).map((view) => view.agent_id),
    })),
    available,
  };
}

/** 全局资源页不拼接任何项目目录；项目仅在当前会话按需读取。 */
function list_shared_skills(runtime: SkillPowerHostRuntime): SkillSummary[] {
  return listSkills({ scope: "all", context: create_skill_root_context(runtime), options: resolveSkillPowerOptions() }).skills;
}

async function read_skill(
  context: PowerLifecycleContext,
  runtime: SkillPowerHostRuntime,
  input: SkillPageReadInput,
) {
  const root = create_skill_root_context(runtime);
  const options = resolveSkillPowerOptions();
  const skills = listSkills({ scope: "city", context: root, options }).skills;
  const expected_path = input.expected_path;
  if (!expected_path) return await read_discovered_skill(list_shared_skills(runtime), input.skill_id);
  // 聊天入口可引用 lookup 的 home/project 来源；只在已有发现根中核对 ID 与路径。
  skills.push(...listSkills({ scope: "home", context: root, options }).skills);
  if (input.workspace_id) {
    const workspace = (await context.system.list_workspaces()).find(item => item.workspace_id === input.workspace_id);
    if (workspace && path.isAbsolute(workspace.workspace_path)) skills.push(...listSkills({ scope: "project", context: { ...root, workspace_path: workspace.workspace_path }, options }).skills);
  }
  const matches = skills.filter(skill => skill.id === input.skill_id && path.resolve(skill.skill_md_path) === path.resolve(expected_path));
  return await read_discovered_skill(matches, input.skill_id);
}

function to_available_item(
  skill: SkillSummary,
): SkillPageAvailableItem {
  return {
    ...resource_identity(skill),
    id: skill.id,
    name: skill.name,
    description: skill.description,
    source: skill.source,
  };
}
function resource_identity(skill: SkillSummary) {
  const canonical_path = fs.realpathSync(skill.directory_path);
  return {
    resource_id: create_hash("sha256").update(canonical_path).digest("hex"),
    source_path: skill.directory_path,
  };
}

/** Read only an exact discovered directory ID, never a renderer-provided path or fuzzy name. */
async function read_discovered_skill(skills: SkillSummary[], skill_id: string) {
  const target = skills.find((skill) => skill.id === skill_id);
  if (!target) return { success: false, error: `Skill not found: ${skill_id}` };
  try {
    return { success: true, content: read_skill_file(target.source, target.source_root, target.skill_md_path) };
  } catch (reason) {
    return { success: false, error: to_error_message(reason) };
  }
}

/** 读取对象中的必填字符串。 */
function read_required_string(input: PowerJsonValue | undefined, key: string): string {
  const value = read_record(input)[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`${key} is required`);
  return value.trim();
}

/** 要求输入为 Power JSON object。 */
function read_record(value: PowerJsonValue | undefined): Record<string, PowerJsonValue> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Power action input must be an object");
  }
  return value as Record<string, PowerJsonValue>;
}

/** 解析 read 输入。 */
function read_read_input(input: PowerJsonValue | undefined): SkillPageReadInput {
  const record = read_record(input);
  return {
    agent_id: read_required_string(input, "agent_id"),
    skill_id: read_required_string(input, "skill_id"),
    workspace_id: typeof record.workspace_id === "string" ? record.workspace_id : undefined,
    expected_path: typeof record.expected_path === "string" ? record.expected_path : undefined,
  };
}

function to_error_message(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

/** 把结构化协议显式收敛到 Power JSON 边界。 */
function as_json(value: unknown): PowerJsonValue {
  return value as PowerJsonValue;
}
