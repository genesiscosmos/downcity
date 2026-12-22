/** 共享 Skill 仅从本次 City 和当前项目解析。MCP 仍按 Agent 隔离。 */
import os from "node:os";
import path from "node:path";
import type { SkillRootContext } from "./Paths.js";

/** 拒绝会逃出 Agent 目录的 agent_id。 */
export function assert_safe_agent_id(agent_id: string): void {
  const value = String(agent_id || "").trim();
  if (!value) throw new Error("agent_id is required for MCP assignments");
  if (value.includes("/") || value.includes("\\") || path.isAbsolute(value) || value === "..") {
    throw new Error(`Invalid agent_id: ${value}`);
  }
}

/** 不接受模型提供的根目录，也不把远程 URI 解析为宿主路径。 */
export function create_skill_root_context(input: {
  /** 当前 City 的宿主目录。 */
  data_root_path: string;
  /** 当前调用绑定的本地项目目录。 */
  workspace_path?: string;
}): SkillRootContext {
  return {
    city_skill_dir: path.isAbsolute(input.data_root_path) ? path.join(input.data_root_path, "skills") : "",
    ...(input.workspace_path && path.isAbsolute(input.workspace_path) ? { workspace_path: input.workspace_path } : {}),
    home_path: os.homedir(),
  };
}
