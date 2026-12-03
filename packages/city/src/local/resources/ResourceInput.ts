/** 不依赖仓储的资源参数预检，在获取写租约或创建 root 之前完成。 */
import { require_agent_id, require_workspace_id, require_resource_value } from "./ResourceError.js";

/** 只校验可确定的语法；资源存在性、CAS 与引用必须留在用例事务内检查。 */
export function validate_resource_input(method: string, input: Record<string, unknown>): void {
  if (method.startsWith("agent.")) {
    require_resource_value(input.approval_mode === undefined || input.approval_mode === "ask" || input.approval_mode === "always-allow", "approval_mode must be ask or always-allow");
    if (method === "agent.create") {
      require_resource_value(typeof input.name === "string" && input.name.trim(), "name is required");
      if (input.id !== undefined) require_agent_id(input.id);
    } else if (!["agent.list"].includes(method)) require_agent_id(input.id);
    require_resource_value(!(input.loaded && input.unloaded), "loaded and unloaded are mutually exclusive");
    require_resource_value(!(input.model !== undefined && input.unset_model), "model and unset_model are mutually exclusive");
  }
  if (["agent.deletion.execute", "agent.deletion.result"].includes(method) || (method === "agent.delete" && input.operation_id !== undefined)) {
    require_resource_value(typeof input.operation_id === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(input.operation_id), "operation_id must be a UUID v4");
  }
  if (input.if_incarnation !== undefined) require_resource_value(typeof input.if_incarnation === "string" && input.if_incarnation.length > 0, "if_incarnation must be an inspected Agent identity");
  if (method.startsWith("workspace.") && !["workspace.list", "workspace.register"].includes(method)) require_workspace_id(input.id, method === "workspace.get");
  if (method === "workspace.update") {
    require_resource_value(!(input.manager_agent_id !== undefined && input.unset_manager), "manager_agent_id and unset_manager are mutually exclusive");
    require_resource_value(input.unset_manager === undefined || typeof input.unset_manager === "boolean", "unset_manager must be a boolean");
    if (input.manager_agent_id !== undefined && input.manager_agent_id !== null) require_agent_id(input.manager_agent_id);
  }
  if (method === "workspace.register") {
    if (input.source !== undefined) {
      const source = input.source as Record<string, unknown> | null;
      require_resource_value(source && source.kind === "ssh" && typeof source.host === "string" && source.host.trim(), "SSH source requires kind=ssh and host");
    }
    require_resource_value(input.initialize_dependencies === undefined || typeof input.initialize_dependencies === "boolean", "initialize_dependencies must be a boolean");
    require_resource_value(input.initialize_dependencies !== true || input.source !== undefined, "Dependency initialization requires an SSH Workspace");
  }
  if (method.startsWith("session.")) {
    if (method !== "session.create" || input.type === "chat" || input.agent !== undefined) require_agent_id(input.agent);
    require_resource_value(input.type === undefined || input.type === "work" || input.type === "chat", "type must be chat or work");
    if (!["session.list", "session.create"].includes(method)) require_resource_value(typeof input.session_id === "string" && input.session_id.trim() && input.session_id.trim() === input.session_id, "A complete Session ID is required");
    if (method === "session.send") require_resource_value(typeof input.message === "string" && input.message.trim(), "message must not be empty");
    if (method === "session.create" && input.type === "chat") require_resource_value(input.workspace === undefined && input.workspace_path === undefined, "Chat uses the Agent private Workspace");
  }
  require_resource_value(!(input.workspace !== undefined && input.workspace_path !== undefined), "workspace and workspace-path are mutually exclusive");
  if (input.limit !== undefined) require_resource_value(Number.isSafeInteger(Number(input.limit)) && Number(input.limit) >= 1 && Number(input.limit) <= 200, "limit must be an integer from 1 to 200");
  if (input.before_sequence !== undefined) require_resource_value(Number.isSafeInteger(Number(input.before_sequence)) && Number(input.before_sequence) > 0, "before-sequence must be a positive integer");
}
