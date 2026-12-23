/** 共享 Skill 仅从本次 City 和当前项目解析。 */
import os from "node:os";
import path from "node:path";
import type { SkillRootContext } from "./Paths.js";

/** 不接受模型提供的根目录，也不把远程 URI 解析为宿主路径。 */
export function create_skill_root_context(input: {
  /** 当前 City 的宿主目录。 */
  data_root_path: string;
  /** 当前调用绑定的本地项目目录。 */
  workspace_path?: string;
}): SkillRootContext {
  return {
    city_skill_dir: path.isAbsolute(input.data_root_path) ? path.join(input.data_root_path, "blocks", "skills", "skills") : "",
    ...(input.workspace_path && path.isAbsolute(input.workspace_path) ? { workspace_path: input.workspace_path } : {}),
    home_path: os.homedir(),
  };
}
