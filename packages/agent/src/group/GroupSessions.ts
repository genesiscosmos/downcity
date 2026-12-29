/** GroupSessions：Group 所拥有的可恢复群聊上下文集合。 */

import { nanoid } from "nanoid";
import { GroupSession } from "@/group/GroupSession.js";
import { membership_checkpoint } from "@/group/MembershipCheckpoint.js";
import type { Group } from "@/group/Group.js";
import type { WorkspaceRuntime } from "@downcity/type";
import { archive_time } from "@/group/storage/LocalGroupSessionStore.js";
import type { GroupMessagePage, GroupMessagePageInput, GroupSessionHistoryMeta } from "@/types/group/GroupSessionStore.js";
import type {
  GroupSession as GroupSessionContract,
  ArchivedGroupSessionSummary,
  GroupArchiveEntry,
  GroupSessionArchiveListInput,
  GroupSessionArchiveResult,
  GroupSessionCleanArchiveResult,
  GroupSessionCreateInput,
  GroupSessionGetInput,
  GroupSessionListInput,
  GroupSessionSummary,
  GroupEvent,
  GroupSessions as GroupSessionsContract,
} from "@/types/group/GroupSession.js";

/** Group 的群聊上下文集合。 */
export class GroupSessions implements GroupSessionsContract {
  private readonly group: Group;
  /** 审批、停止与失败重试只面向存活的实例，不因过期操作重新装配群聊。 */
  peek(session_id: string): GroupSessionContract | undefined {
    return this.sessions_by_id.get(session_id);
  }

  /** 历史分页不启动会话，重启后失去运行时绑定的错误只供查看。 */
  can_retry_member(session_id: string, message_id: string): boolean {
    return this.sessions_by_id.get(session_id)?.can_retry_member(message_id) ?? false;
  }

  private readonly sessions_by_id = new Map<string, GroupSession>();
  /** 仅串行化目录与定义变更，防止加载中的会话在名单切换时被遗漏。 */
  private directory_tail = Promise.resolve();

  private mutate_directory<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.directory_tail.then(operation);
    this.directory_tail = result.then(() => undefined, () => undefined);
    return result;
  }

  /** 集合事实观察器覆盖已恢复和未来加载的实例，不依赖页面订阅。 */
  private readonly event_listeners = new Set<(session_id: string, event: GroupEvent) => void | Promise<void>>();
  private readonly removal_listeners = new Set<(session_id: string, reason: "archived" | "removed") => void | Promise<void>>();
  /** 活动和归档目录发生变化的事实，不携带通知策略。 */
  private readonly directory_listeners = new Set<() => void | Promise<void>>();
  private readonly event_releases = new Map<string, () => void>();

  /** 订阅集合中的原始运行事件；不在 Agent 层解释通知业务规则。 */
  on_event(listener: (session_id: string, event: GroupEvent) => void | Promise<void>): () => void {
    this.event_listeners.add(listener);
    return () => { this.event_listeners.delete(listener); };
  }

  /** 成功归档或删除后通知 City，供其维护目标生命周期。 */
  on_removed(listener: (session_id: string, reason: "archived" | "removed") => void | Promise<void>): () => void {
    this.removal_listeners.add(listener);
    return () => { this.removal_listeners.delete(listener); };
  }

  /** 观察创建和归档清空等目录变化；返回精确释放函数。 */
  on_directory_changed(listener: () => void | Promise<void>): () => void {
    this.directory_listeners.add(listener);
    return () => { this.directory_listeners.delete(listener); };
  }

  private async notify_directory_changed(): Promise<void> {
    await Promise.allSettled([...this.directory_listeners].map((listener) => listener()));
  }

  private cache_session(session: GroupSession): void {
    this.sessions_by_id.set(session.id, session);
    this.event_releases.get(session.id)?.();
    this.event_releases.set(session.id, session.subscribe(async (event) => {
      await Promise.all([...this.event_listeners].map((listener) => listener(session.id, event)));
    }));
  }

  private release_session(session_id: string): void {
    this.event_releases.get(session_id)?.();
    this.event_releases.delete(session_id);
    this.sessions_by_id.delete(session_id);
  }

  /** 监听器可能重新打开会话，必须在目录变更完成后调用。 */
  private async notify_removed(session_id: string, reason: "archived" | "removed"): Promise<void> {
    await Promise.all([...this.removal_listeners].map((listener) => listener(session_id, reason)));
  }

  constructor(group: Group) {
    this.group = group;
  }

  /** 原位同步全部会话；在新名单对后续打开操作可见前写好历史边界。 */
  async update_definition(
    next: Pick<Group, "name" | "instruction" | "members">,
    publish: () => void,
  ): Promise<void> {
    await this.mutate_directory(async () => {
      const old_ids = this.group.members.map(member => member.id);
      const next_ids = next.members.map(member => member.id);
      const previous = new Set(old_ids);
      const undo: Array<() => Promise<unknown>> = [];
      try {
        if (previous.size !== next_ids.length || next_ids.some(id => !previous.has(id))) {
          const store = this.group.get_session_store();
          for (const area of ["active", "archived"] as const) {
            const entries = area === "active" ? await store.list_session_metadata() : await store.list_archived_session_metadata();
            for (const metadata of entries) {
              if (area === "active" && this.sessions_by_id.has(metadata.session_id)) continue;
              const data = store.session(metadata.session_id, area);
              const { member_visible_from, member_session_ids } = metadata;
              await data.update_metadata(membership_checkpoint(metadata, old_ids, next_ids, metadata.message_count));
              undo.push(() => data.update_metadata({ member_visible_from, member_session_ids }));
            }
          }
        }
        for (const session of this.sessions_by_id.values()) {
          await session.update_definition(next);
          undo.push(() => session.update_definition(this.group));
        }
        publish();
      } catch (error) {
        const results = await Promise.allSettled(undo.map(restore => restore()));
        const failures = results.flatMap(result => result.status === "rejected" ? [result.reason] : []);
        if (failures.length) throw new AggregateError([error, ...failures], "Group definition rollback failed");
        throw error;
      }
    });
  }

  /** 打开固定自身会话；并发请求共享初始化，且必须使用同一个 Workspace。 */
  async self(input?: GroupSessionCreateInput): Promise<GroupSessionContract> {
    const { session, created } = await this.mutate_directory(async () => {
      const existing = await this.open(this.group.id, input);
      if (existing) return { session: existing, created: false };
      return { session: await this.initialize_session(this.group.id, input), created: true };
    });
    if (created) await this.notify_directory_changed();
    return session;
  }

  /** 创建一个新的群聊上下文，session_id 由内部生成。 */
  async create(input?: GroupSessionCreateInput): Promise<GroupSessionContract> {
    const session = await this.mutate_directory(() => this.initialize_session(`group-session-${Date.now()}-${nanoid(8)}`, input));
    await this.notify_directory_changed();
    return session;
  }

  /** 恢复当前 Group 的一个群聊上下文。 */
  async get(session_id: string, input?: GroupSessionGetInput): Promise<GroupSessionContract | null> {
    return this.mutate_directory(() => this.open(session_id, input));
  }

  private async open(session_id: string, input?: GroupSessionGetInput): Promise<GroupSessionContract | null> {
    const resolved_session_id = String(session_id || "").trim();
    const cached = this.sessions_by_id.get(resolved_session_id);
    if (cached) {
      if (cached.workspace_id !== input?.workspace?.id) {
        throw new Error(`GroupSession "${resolved_session_id}" is bound to another Workspace`);
      }
      return cached;
    }
    const store = this.group.get_session_store();
    if (!(await store.has_session(resolved_session_id))) return null;
    return this.initialize_session(resolved_session_id, input);
  }

  private async initialize_session(session_id: string, input?: GroupSessionCreateInput): Promise<GroupSession> {
    const session = this.create_runtime_session(session_id, input?.workspace);
    await session.initialize(this.group.get_session_store().session(session_id));
    this.cache_session(session);
    return session;
  }

  /** 恢复当前 Group 的全部群聊上下文（不含已归档）。 */
  async list(input?: GroupSessionListInput): Promise<readonly GroupSessionSummary[]> {
    const metadata = await this.mutate_directory(() => this.group.get_session_store().list_session_metadata());
    return filter_workspace(metadata, input?.workspace_id).map(to_summary);
  }

  /** 释放并删除指定群聊上下文及其持久化数据。 */
  async remove(session_id: string, input?: GroupSessionGetInput): Promise<GroupSessionContract | null> {
    const resolved_session_id = String(session_id || "").trim();
    const removed = await this.mutate_directory(async () => {
      const session = await this.open(resolved_session_id, input);
      if (!session) return null;
      await session.dispose();
      this.release_session(resolved_session_id);
      await this.group.get_session_store().remove_session(resolved_session_id);
      return session;
    });
    if (removed) await this.notify_removed(resolved_session_id, "removed");
    return removed;
  }

  /**
   * 归档指定群聊上下文：从活动区迁入归档区。
   *
   * 与 `remove` 的区别是**可逆性**：归档只是收起来，数据仍在归档区；
   * 而 `remove` 是永久删除。
   *
   * 归档前必须 `dispose` 运行时实例：否则内存里的实例会继续往旧路径（活动区）写，
   * 而那份目录已经不存在了。`dispose` 失败不阻止归档——实例已经跑不起来了，
   * 而用户想归档的意图不该因此落空。
   */
  async archive(session_id: string): Promise<GroupSessionArchiveResult> {
    const resolved_session_id = String(session_id || "").trim();
    if (!resolved_session_id) throw new Error("GroupSessions.archive requires a non-empty session_id");
    const result = await this.mutate_directory(async () => {
      await this.sessions_by_id.get(resolved_session_id)?.dispose();
      this.release_session(resolved_session_id);
      return this.group.get_session_store().archive_session(resolved_session_id);
    });
    await this.notify_removed(resolved_session_id, "archived");
    return result;
  }

  /** 列出已归档的群聊上下文摘要。 */
  async archived(input?: GroupSessionArchiveListInput): Promise<readonly ArchivedGroupSessionSummary[]> {
    const metadata = await this.mutate_directory(() => this.group.get_session_store().list_archived_session_metadata());
    return filter_workspace(metadata, input?.workspace_id).map(item => ({ ...to_summary(item), archived_at: archive_time(item) }));
  }

  /** 返回所有归档的确认快照，不按 Workspace 过滤。 */
  async archive_entries(): Promise<GroupArchiveEntry[]> {
    return (await this.archived()).map(({ id, title, preview_text, archived_at }) => ({
      session_id: id, title: title || preview_text || id, archived_at,
    }));
  }

  /** 与目录搬迁串行，直接读取归档日志，不初始化运行时。 */
  async archived_messages(session_id: string, input?: GroupMessagePageInput): Promise<GroupMessagePage> {
    const id = archive_id(session_id);
    return this.mutate_directory(() => this.group.get_session_store().session(id, "archived").read_messages_page_readonly(input));
  }

  /** 恢复成功后通知目录观察者，由后续显式打开装配运行时。 */
  async restore(session_id: string, archived_at: number): Promise<string[]> {
    const id = archive_id(session_id);
    const restored = await this.mutate_directory(() => this.group.get_session_store().restore_session(id, archived_at));
    await this.notify_directory_changed();
    return restored;
  }

  /** 只清理快照内仍属同次归档的记录；省略时清空全部。 */
  async clean_archive(expected?: readonly GroupSessionArchiveResult[]): Promise<GroupSessionCleanArchiveResult> {
    const snapshot = expected === undefined ? undefined : expected.map(({ session_id, archived_at }) => ({ session_id, archived_at }));
    const result = await this.mutate_directory(() => this.group.get_session_store().clean_archive(snapshot));
    if (result.removed_session_ids.length) await this.notify_directory_changed();
    return result;
  }

  /**
   * 永久删除当前 Group 的全部群聊数据（活动区 + 归档区）。
   *
   * 它服务于「Group 被删除」：Group 是群聊的**所有者**，所有者消失时它拥有的数据
   * 不该继续存在。与 `dispose` 的区别：那个只释放运行时实例，数据仍在磁盘上。
   *
   * 先释放运行时实例再删目录：实例还活着时删掉它的数据目录，
   * 之后任何写入都会落到一个已经不存在的位置。
   */
  async purge(): Promise<void> {
    await this.mutate_directory(async () => {
      await this.release_all();
      await this.group.get_session_store().purge();
    });
  }

  /** 释放 Group 所有群聊上下文。 */
  async dispose(): Promise<void> {
    await this.mutate_directory(async () => {
      await this.release_all();
      await this.group.dispose_session_store();
    });
  }

  private async release_all(): Promise<void> {
    await Promise.allSettled([...this.sessions_by_id.values()].map((session) => session.dispose()));
    for (const id of this.sessions_by_id.keys()) this.release_session(id);
  }

  private create_runtime_session(session_id: string, workspace?: WorkspaceRuntime): GroupSession {
    return new GroupSession({
      id: session_id,
      group_id: this.group.id,
      group_name: this.group.name,
      instruction: this.group.instruction,
      members: this.group.members,
      ...(workspace ? { workspace } : {}),
    });
  }
}

/** 活动列表与归档列表共用 Workspace 过滤条件。 */
function filter_workspace(metadata: readonly GroupSessionHistoryMeta[], workspace_id_input?: string) {
  const workspace_id = workspace_id_input?.trim();
  return metadata.filter(item => !workspace_id || item.workspace_id === workspace_id);
}

function archive_id(session_id: string): string {
  const id = session_id.trim();
  if (!id || id === "." || id === "..") throw new Error("Invalid GroupSession archive id");
  return id;
}

function to_summary(item: GroupSessionHistoryMeta): GroupSessionSummary {
  return {
    id: item.session_id,
    group_id: item.group_id,
    created_at: item.created_at,
    updated_at: item.updated_at,
    message_count: item.message_count,
    ...(item.workspace_id ? { workspace_id: item.workspace_id } : {}),
    ...(item.title ? { title: item.title } : {}),
    ...(item.preview_text ? { preview_text: item.preview_text } : {}),
  };
}
