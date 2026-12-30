/** 工作区标识的纯函数规则，浏览器和宿主均可使用，不依赖文件系统。 */
const main_prefix = 'agent-main:';

/** 保留整个私有命名空间；空后缀也不得被识别为普通项目。 */
export function agent_main_workspace_owner(id: string): string | undefined {
  return id.startsWith(main_prefix) ? id.slice(main_prefix.length) : undefined;
}

/** Agent 日常对话使用的稳定 Workspace 标识。 */
export function get_agent_main_workspace_id(agent_id: string): string {
  return main_prefix + agent_id;
}
