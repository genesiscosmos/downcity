/** chat 入口目标解析；已有 Session 使用持久化目录，路径只定位已登记项目。 */
import fs from "node:fs/promises";
import { select_chat_entry, select_workspace } from "./ChatEntrySelection.js";
import { create_chat_session, ResourceClient } from "./ResourceClient.js";
import type { WorkspaceListData, SessionGetData } from "./ResourceResults.js";
import { get_agent_main_workspace_id, get_agent_main_workspace_path, ResourceError } from "@downcity/city/local";

/** 共用 create/resolve 输入，命令和 TUI 均保持完整资源地址。 */
export interface ChatEntryInput {
  /** 完整 Agent ID。 */
  agent: string;
  /** 列表或命令入口已经解析的 Agent 名称。 */
  agent_name?: string;
  /** 会话来源分类；交互入口未指定时选择模式。 */
  type?: string;
  /** 创建用途或列表过滤；省略时列出所选类型的会话。 */
  kind?: string;
  /** 已有完整 Session ID，与 new_session 互斥。 */
  session_id?: string;
  /** 显式创建所选类型的新会话。 */
  new_session?: boolean;
  /** 稳定项目 ID。 */
  workspace?: string;
  /** 已登记项目真实路径，与 workspace 互斥。 */
  workspace_path?: string;
  /** 仅真实终端允许模式、项目与会话选择。 */
  interactive: boolean;
}

/** 不恢复 executor 的目标解析；只有明确创建请求才调用在线 create。 */
export async function resolve_chat_entry(client: ResourceClient, input: ChatEntryInput) {
  if (input.type && !["work", "chat"].includes(input.type)) throw new ResourceError("usage_error", "type must be chat or work", 2);
  if (input.kind !== undefined && !input.kind.trim()) throw new ResourceError("usage_error", "kind must be a non-empty string", 2);
  if (input.session_id && input.new_session) throw new ResourceError("usage_error", "session-id and new-session are mutually exclusive", 2);
  if (input.workspace && input.workspace_path) throw new ResourceError("usage_error", "workspace and workspace-path are mutually exclusive", 2);
  if (input.type === "chat" && (input.workspace || input.workspace_path)) throw new ResourceError("usage_error", "Chat uses the Agent private Workspace", 2);
  // 明确的 Chat 只使用私有目录，不需要枚举或探测用户项目。
  const workspaces = input.type === "chat" ? []
    : ((await client.call("workspace.list")).data as WorkspaceListData).items.filter((item) => item.registered);
  let workspace_id = input.workspace;
  if (input.workspace_path) {
    const real_path = await fs.realpath(input.workspace_path);
    workspace_id = workspaces.find((item) => item.workspace_path === real_path)?.workspace_id;
    if (!workspace_id) throw new ResourceError("workspace_missing", "Workspace path is not registered", 4);
  }
  let type = input.type ?? (workspace_id ? "work" : undefined);
  let kind = input.kind?.trim();
  let session_id = input.session_id;
  if (!session_id && !input.new_session) {
    if (!input.interactive) throw new ResourceError("usage_error", "Non-interactive chat requires session-id or new-session", 2);
    const selected = await select_chat_entry(client, { agent: input.agent, agent_name: input.agent_name, type, workspace: workspace_id, workspaces, kind });
    if (!selected) return;
    type = selected.type;
    workspace_id = selected.workspace;
    session_id = selected.session_id;
  }
  type ??= "chat";
  if (session_id) {
    const result = await client.call("session.get", { agent: input.agent, type, session_id });
    const session = (result.data as SessionGetData).session;
    if (session.archived) throw new ResourceError("dependency_conflict", "Archived history cannot execute", 4);
    if (workspace_id && workspace_id !== session.workspace_id) throw new ResourceError("dependency_conflict", "Workspace does not match the persisted Session directory", 4);
    if (kind !== undefined && kind !== session.kind) throw new ResourceError("dependency_conflict", "Session purpose does not match the selected Session", 4);
    workspace_id = session.workspace_id ?? undefined;
    kind = session.kind;
  } else {
    if (type === "work" && !workspace_id && input.interactive) workspace_id = await select_workspace(workspaces);
    if (type === "work" && !workspace_id) {
      if (input.interactive) return;
      throw new ResourceError("usage_error", "New Work requires an explicit registered Workspace", 2);
    }
    const session = await create_chat_session(client.root_path, input.agent, type, workspace_id, kind);
    session_id = session.id;
    workspace_id = session.workspace_id ?? undefined;
    kind = session.kind;
  }
  if (!session_id) throw new ResourceError("internal_error", "Resolved Session response has no ID", 1);
  if (type === "chat" && workspace_id === get_agent_main_workspace_id(input.agent)) {
    return { agent_id: input.agent, type, kind, session_id, workspace_id, project_root: get_agent_main_workspace_path(client.root_path, input.agent) };
  }
  if (type === "chat") throw new ResourceError("dependency_conflict", "Everyday Chat requires the Agent private Workspace; use Session resources to browse other Chat sources", 4);
  const workspace = workspaces.find((item) => item.workspace_id === workspace_id);
  if (!workspace) throw new ResourceError("workspace_missing", "Session Workspace is not registered; history remains available", 4);
  return { agent_id: input.agent, type, kind, session_id, workspace_id: workspace.workspace_id, project_root: workspace.workspace_path! };
}
