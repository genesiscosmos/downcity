/** 共享技能目录快照与按需读取。 */
import { read_skill_file } from "../runtime/SkillFile.js";
import fs from "fs-extra";
import path from "node:path";
import { createHash as create_hash } from "node:crypto";
import type { BlockJsonValue, BlockLifecycleContext } from "@downcity/city/block";
import { listSkills } from "@/skill/Action.js";
import type { ResolvedSkillBlockOptions } from "@/skill/types/SkillBlock.js";
import { create_skill_root_context } from "@/skill/runtime/AgentRoot.js";
import type { SkillSummary } from "@/skill/types/SkillCommand.js";
import type {
  SkillPageAvailableItem,
  SkillPageReadInput,
  SkillPageSnapshot,
} from "@/skill/types/SkillPage.js";
export interface SkillBlockHostRuntime {
  /** 由 City 绑定的本地数据根。 */
  data_root_path: string;
  /** 模型与设置界面共用同一过滤策略。 */
  options: ResolvedSkillBlockOptions;
}

/** 注册 Skill Block 的宿主管理 actions。 */
export function register_skill_block_host_actions(
  context: BlockLifecycleContext,
  runtime: SkillBlockHostRuntime,
): void {
  context.block.action({
    id: "skills.snapshot",
    run: async () => as_json(await create_snapshot(runtime)),
  });
  context.block.action({
    id: "skills.read_shared",
    run: async (input) => as_json(await read_discovered_skill(
      list_shared_skills(runtime), read_required_string(input, "skill_id"),
    )),
  });
  context.block.action({
    id: "skills.read",
    run: async (input) => as_json(await read_skill(context, runtime, read_read_input(input))),
  });
}

async function create_snapshot(
  runtime: SkillBlockHostRuntime,
): Promise<SkillPageSnapshot> {
  const available = list_shared_skills(runtime).map(to_available_item);
  return {
    success: true,
    available,
  };
}

/** 全局资源页不拼接任何项目目录；项目仅在当前会话按需读取。 */
function list_shared_skills(runtime: SkillBlockHostRuntime): SkillSummary[] {
  return listSkills({ scope: "all", context: create_skill_root_context(runtime), options: runtime.options }).skills;
}

async function read_skill(
  context: BlockLifecycleContext,
  runtime: SkillBlockHostRuntime,
  input: SkillPageReadInput,
) {
  const root = create_skill_root_context(runtime);
  const options = runtime.options;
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
function read_required_string(input: BlockJsonValue | undefined, key: string): string {
  const value = read_record(input)[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`${key} is required`);
  return value.trim();
}

/** 要求输入为 Block JSON object。 */
function read_record(value: BlockJsonValue | undefined): Record<string, BlockJsonValue> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Block action input must be an object");
  }
  return value as Record<string, BlockJsonValue>;
}

/** 解析 read 输入。 */
function read_read_input(input: BlockJsonValue | undefined): SkillPageReadInput {
  const record = read_record(input);
  return {
    skill_id: read_required_string(input, "skill_id"),
    workspace_id: typeof record.workspace_id === "string" ? record.workspace_id : undefined,
    expected_path: typeof record.expected_path === "string" ? record.expected_path : undefined,
  };
}

function to_error_message(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

/** 把结构化协议显式收敛到 Block JSON 边界。 */
function as_json(value: unknown): BlockJsonValue {
  return value as BlockJsonValue;
}
