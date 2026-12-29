/**
 * RemoteAgent 的跨平台会话门面。
 * 只持有 Transport，Node 与浏览器入口各自选择协议，不将 Node 网络依赖带入浏览器。
 */
import { SESSION_TYPE_WORK } from "@downcity/type";
import type { AgentArchiveSessionInput, AgentArchiveSessionsInput, AgentArchiveSessionResult, AgentArchiveSessionsResult, AgentCleanArchiveResult, AgentCreateSessionInput, AgentListSessionsInput, AgentSessionSummaryPage, AgentSessions, RemoteAgentSession } from "@downcity/agent";
import type { RemoteAgentBlockActionInput, RemoteAgentBlockActionResult } from "@/types/remote/RemoteAgentBlockAction.js";
import type { RemoteAgentTransport } from "./RemoteTransport.js";
import { RemoteSession } from "./RemoteSession.js";
import { RemoteAgentInteractions } from "./RemoteAgentInteractions.js";
import type { AgentInteractionCollection } from "@downcity/agent";

/** 不依赖本地 Agent 实现的远程 SDK。 */
export class RemoteAgentCore {
  readonly sessions: AgentSessions<RemoteAgentSession>;
  /** 与本地 Agent 相同的主体交互集合。 */
  readonly interactions: AgentInteractionCollection;
  private readonly interaction_collection: RemoteAgentInteractions;

  constructor(private readonly transport: RemoteAgentTransport) {
    this.sessions = new RemoteAgentSessions(transport);
    this.interaction_collection = new RemoteAgentInteractions(transport);
    this.interactions = this.interaction_collection;
  }

  /** 创建事务已返回完整身份，无需在提交后再发起可能失败的详情请求。 */
  committed_session(info: import('@downcity/agent').AgentSessionInfo) {
    return new RemoteSession(this.transport, info);
  }

  /** 已知会话地址时直接读取历史，不先查询摘要或创建事件泵。 */
  readonly read_messages: RemoteAgentTransport['messages'] = (id, type, input) =>
    this.transport.messages(id, type, input);

  /** 只有能证明恢复范围的远端传输才提供此能力。 */
  async restore_archive(id: string, archived_at: number, type: 'chat' | 'work') {
    if (!this.transport.restore_archive) throw new Error('session_archive_unavailable');
    return this.transport.restore_archive(id, archived_at, type);
  }

  /** 直接执行远程 runtime 已注册的 Block Action。 */
  async run_block_action(input: RemoteAgentBlockActionInput): Promise<RemoteAgentBlockActionResult> {
    const block = String(input.block || "").trim();
    const action = String(input.action || "").trim();
    if (!block) throw new Error("run_block_action requires a non-empty block");
    if (!action) throw new Error("run_block_action requires a non-empty action");
    return await this.transport.run_block_action({ block, action, ...(input.payload !== undefined ? { payload: input.payload } : {}) });
  }

  /** 释放 Transport 拥有的连接。 */
  async close(): Promise<void> {
    (this.sessions as RemoteAgentSessions).close();
    this.interaction_collection.close();
    await this.transport.close?.();
  }
}

/** 每个 SDK 实例拥有自己的创建监听器，Session 状态由服务端拥有。 */
class RemoteAgentSessions implements AgentSessions<RemoteAgentSession> {
  private closed = false;
  close(): void { this.closed = true; }
  private assert_open(): void { if (this.closed) throw new Error("session_storage_lease_released"); }
  private readonly creation_listeners = new Set<(session: RemoteAgentSession) => void | Promise<void>>();

  constructor(private readonly transport: RemoteAgentTransport) {}

  async create(input?: AgentCreateSessionInput): Promise<RemoteAgentSession> {
    const info = await this.transport.create_session(input);
    const session = new RemoteSession(this.transport, info);
    await Promise.allSettled([...this.creation_listeners].map(async (listener) => await listener(session)));
    return session;
  }

  on_created(listener: (session: RemoteAgentSession) => void | Promise<void>): () => void {
    this.creation_listeners.add(listener);
    return () => { this.creation_listeners.delete(listener); };
  }

  async get(session_id: string, type?: string): Promise<RemoteAgentSession> {
    return new RemoteSession(this.transport, await this.transport.get_info(session_id, type));
  }

  async list(input?: AgentListSessionsInput): Promise<AgentSessionSummaryPage> { return await this.transport.list_sessions(input); }
  async archive(input: AgentArchiveSessionInput): Promise<AgentArchiveSessionResult> { return await this.transport.archive_session(input); }
  async archived(input?: AgentArchiveSessionsInput): Promise<AgentArchiveSessionsResult> { return await this.transport.archive_sessions(input); }
  async read_archived(session_id: string): Promise<import("@downcity/agent").SessionReadView> {
    this.assert_open();
    const snapshot = await this.transport.archived_snapshot(session_id);
    if (snapshot.session_id !== session_id || !snapshot.archived) throw new Error("session_address_conflict");
    return { ...snapshot,
      part: async (part_id, message_id) => { this.assert_open(); return await this.transport.archived_part(session_id, part_id, message_id); },
      messages: async input => { this.assert_open(); return await this.transport.archived_messages(session_id, input); },
      configuration: async () => { this.assert_open(); return await this.transport.archived_configuration(session_id); },
      read_context_usage: async () => { this.assert_open(); return await this.transport.archived_context_usage(session_id); },
      interactions: async () => { this.assert_open(); return await this.transport.archived_interactions(session_id); },
    };
  }
  async remove_archived(session_id: string): Promise<boolean> { this.assert_open(); return await this.transport.remove_archived(session_id); }
  async clean_archive(): Promise<AgentCleanArchiveResult> { return await this.transport.clean_archive(); }
}
