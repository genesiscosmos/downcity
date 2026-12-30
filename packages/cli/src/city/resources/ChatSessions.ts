/** TUI 的目录/生命周期适配；目录和归档走 City SDK，流式 actor 保留 SDK 的安全交互协议。 */
import type { AgentSessions, RemoteAgentSession } from "@downcity/agent";
import { assert_session_identity, ResourceError } from "@downcity/city/local";
import { recoverable_chat_session } from "./TurnRecovery.js";
import { create_chat_session, ResourceClient, with_running_city } from "./ResourceClient.js";

/** 目录切换仅由显式 Session 配置承担，打开详情先核对持久化 Workspace。 */
export function resource_chat_sessions(client: ResourceClient, agent_id: string, sdk: AgentSessions<RemoteAgentSession>, workspace_id?: string, session_type = "work", session_kind?: string): AgentSessions<RemoteAgentSession> {
  const resolve_type = (type?: string) => {
    if (type && type !== session_type) throw new ResourceError("dependency_conflict", "Session type differs from this chat context", 4);
    if (session_type !== 'chat' && session_type !== 'work') throw new ResourceError('usage_error', 'Invalid Session type', 2);
    return session_type;
  };
  const default_kind = session_kind ?? (session_type === "work" ? "work" : undefined);
  const list = async (input: Parameters<AgentSessions<RemoteAgentSession>["list"]>[0], archived: boolean) => {
    if (workspace_id && input?.workspace_id && input.workspace_id !== workspace_id) throw new ResourceError("dependency_conflict", "Workspace differs from this chat context", 4);
    return with_running_city(client.root_path, city => city.agents.ref(agent_id).sessions.catalog({
      type: resolve_type(input?.type), workspace_id: workspace_id ?? input?.workspace_id, archived,
      kind: input?.kind ?? default_kind, query: input?.query, cursor: input?.cursor, limit: input?.limit ?? 50,
    }));
  };
  const open = async (id: string, type: string, kind?: string) => {
    const session = await sdk.get(id, type);
    assert_session_identity(session, id, type, workspace_id, kind);
    return recoverable_chat_session(session, client, agent_id);
  };
  const read_archived = async (id: string) => {
    const view = await sdk.read_archived(id);
    if (workspace_id && view.metadata.workspace_id !== workspace_id) throw new ResourceError("dependency_conflict", "Archived Session belongs to another Workspace", 4);
    resolve_type(view.metadata.type);
    return view;
  };
  return {
    create: async (input) => {
      const type = resolve_type(input?.type);
      if (!workspace_id) throw new ResourceError("usage_error", "Choose a registered Workspace before creating a Session", 2);
      const created = await create_chat_session(client.root_path, agent_id, type, workspace_id, input?.kind ?? session_kind);
      if (created.workspace_id !== workspace_id) throw new ResourceError("dependency_conflict", "Created Session Workspace differs from this chat context", 4);
      return open(created.id, created.type, created.kind);
    },
    get: (id, type) => open(id, resolve_type(type), session_kind),
    list: input => list(input, false),
    archived: async input => {
      const page = await list(input, true);
      return { ...page, items: page.items.map(item => {
        if (typeof item.archived_at !== 'number') throw new ResourceError('dependency_conflict', 'Missing archive version', 4);
        return { ...item, archived_at: item.archived_at };
      }) };
    },
    archive: input => with_running_city(client.root_path, city => city.agents.ref(agent_id).sessions.archive({
      ...input, type: resolve_type(input.type), workspace_id, kind: session_kind,
    })),
    read_archived,
    remove_archived: async id => {
      await read_archived(id);
      return sdk.remove_archived(id);
    },
    clean_archive: async () => { throw new ResourceError("capability_missing", "Permanent archive cleanup is not exposed by City resource management", 5); },
  };
}
