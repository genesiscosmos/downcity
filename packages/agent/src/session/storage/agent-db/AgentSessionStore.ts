/**
 * Agent 全部活动和归档 Session 的正式单库集合存储。
 *
 * 集合拥有唯一存储租约和 Session 视图缓存；列表查询权威 sessions 表，归档只改变
 * 记录状态。只读浏览不构造执行器。历史分库仅用于检测待迁移，不读取旧 canonical。
 */
import type { AgentArchiveEntry, AgentArchiveVersion } from "@/types/agent/SessionTypes.js";
import path from "node:path";
import { archive_receipt_uuid } from "./AgentSessionOperation.js";
import { AgentVariableStore, record_variables } from "./AgentVariableStore.js";
import { isDeepStrictEqual as is_deep_strict_equal } from "node:util";
import { randomUUID as random_uuid } from "node:crypto";
import { normalize_session_descriptor, normalize_session_type } from "@downcity/type";
import type { SessionDescriptor } from "@downcity/type";
import type { SessionStore, SessionInteractionQuery } from "@/types/store/SessionStore.js";
import type { AgentSessionStoreOptions } from "@/types/store/AgentSessionStore.js";
import type { AgentSessionRuntimeLease } from "@/types/store/AgentSessionRuntime.js";
import type { AgentSessionListQuery, AgentSessionRecord, AgentSessionRecordPage } from "@/types/store/AgentSessionDatabase.js";
import type { AgentListSessionsInput, AgentSessionSummaryPage, AgentArchiveSessionsInput, AgentArchiveSessionsResult, AgentArchiveSessionResult, AgentCleanArchiveResult } from "@/types/agent/SessionTypes.js";
import type { AgentInteraction } from "@/types/agent/AgentInteractions.js";
import { project_agent_session_metadata, agent_session_read_view } from "./AgentSessionReadView.js";
import type { InteractionRead } from "./AgentInteractionQuery.js";
import { AgentSessionStorage } from "./AgentSessionStorage.js";
import { decode_session_record } from "./AgentSessionRelations.js";

/** SessionStorage 视图连接同 Agent 的共享数据库。 */
export class AgentSessionStore implements SessionStore {
  /** 变量绑定到宿主指定的记录域或本地 Session 库，生命周期与集合一致。 */
  readonly variables: SessionStore["variables"];
  private lease?: Promise<AgentSessionRuntimeLease>;
  private reader?: Promise<AgentSessionRuntimeLease>;
  private readonly sessions = new Map<string, AgentSessionStorage>();
  private disposed = false;
  private readonly memory_scope = random_uuid();

  constructor(private readonly options: AgentSessionStoreOptions) {
    this.variables = options.variable_records
      ? record_variables(options.variable_records, () => this.disposed)
      : new AgentVariableStore(() => this.connection());
  }

  /** 完成日志为事实源；重复恢复只投影时间最大值，不以恢复时间替代。 */
  async record_turn_finished(session_id: string, finished_at: number): Promise<void> {
    await (await this.connection()).write("turn_completion", {
      command: "finish_turn", operation_id: archive_receipt_uuid(["finish_turn", session_id, finished_at]), session_id, finished_at,
    });
  }

  /** 业务幂等键与候选 UUID 一起提交；不会从业务键推导会话身份。 */
  async ensure_creation(creation_key: string, descriptor: SessionDescriptor, workspace_id?: string): Promise<AgentSessionStorage> {
    const lease = await this.connection();
    const selected = await lease.write<{ session_id: string }>("creation", {
      command: "ensure_creation", operation_id: random_uuid(), input: {
        creation_key, ...normalize_session_descriptor(descriptor), session_id: random_uuid(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        created_at: Date.now(), ...(workspace_id ? { workspace_id } : {}),
      },
    });
    return await this.open_session(selected.session_id, descriptor.type);
  }

  /** 同步创建惰性视图；真实记录写入由 initialize 明确确认。 */
  create_session(session_id: string, descriptor: SessionDescriptor, workspace_id = this.options.workspace_id, title?: string): AgentSessionStorage {
    const normalized = normalize_session_descriptor(descriptor);
    const key = this.key(session_id, normalized.type);
    const existing = this.sessions.get(key);
    if (existing) {
      if (!is_deep_strict_equal(normalize_session_descriptor(existing), normalized)) throw new Error("session_storage_identity_conflict");
      return existing;
    }
    // 视图的租约代理保持同步 create API，所有实际请求仍等待唯一拥有者 ready。
    const lease: AgentSessionRuntimeLease = {
      read: async (operation, signal) => await (await this.connection()).read(operation, signal),
      write: async (session, operation, settings) => await (await this.connection()).write(session, operation, settings),
      release: async () => {},
    };
    const storage = new AgentSessionStorage({ ...this.options, session_id, ...normalize_session_descriptor(normalized), workspace_id, title, lease });
    this.sessions.set(key, storage);
    return storage;
  }

  async open_session(session_id: string, type = "work"): Promise<AgentSessionStorage> {
    const key = this.key(session_id, type);
    const cached = this.sessions.get(key);
    if (cached) { await cached.initialize(); return cached; }
    const row = await (await this.connection()).read<AgentSessionRecord | null>({ command: "find", address: { archived: false, type, session_id } });
    if (!row) throw new Error("session_not_found");
    const storage = this.view(row);
    this.sessions.set(key, storage);
    return storage;
  }

  /** 活动读取绝不回落归档；归档消费方必须显式使用 read_archived_session。 */
  async read_session(session_id: string, type: string) {
    const lease = await this.read_connection();
    const row = await lease.read<AgentSessionRecord | null>({ command: "find", address: { archived: false, type, session_id } });
    if (!row) throw new Error("session_not_found");
    return agent_session_read_view(lease, this.options.agent_id, row);
  }

  /** 有界批量精确读取；独立读租约不创建缺失数据库。 */
  async read_metadata(addresses: readonly import("@/types/agent/SessionMetadata.js").SessionMetadataAddress[]) {
    if (addresses.length > 100) throw new Error("session_metadata_limit_invalid");
    if (!addresses.length) return [];
    const rows = await (await this.read_connection()).read<(AgentSessionRecord | null)[]>({ command: "metadata", addresses });
    return rows.map(row => row ? { session_id: row.session_id, archived: Boolean(row.archived),
      metadata: project_agent_session_metadata(this.options.agent_id, row) } : null);
  }

  async read_archived_session(session_id: string) {
    const lease = await this.read_connection();
    const row = await lease.read<AgentSessionRecord | null>({ command: "find", address: { archived: true, session_id } });
    if (!row) throw new Error("session_not_found");
    return agent_session_read_view(lease, this.options.agent_id, row);
  }

  async matches_creation(session_id: string, prefix: string): Promise<boolean> {
    return await (await this.connection()).read<boolean>({ command: "matches_creation", session_id, prefix });
  }

  async has_session(session_id: string, type = "work"): Promise<boolean> {
    if (this.sessions.has(this.key(session_id, type))) return true;
    try {
      return Boolean(await (await this.connection()).read({ command: "find", address: { archived: false, type, session_id } }));
    } catch (error) {
      if (error instanceof Error && error.message === "session_storage_not_found") return false;
      throw error;
    }
  }

  async remove_session(session_id: string, type = "work"): Promise<boolean> {
    const result = await (await this.connection()).write<{ removed: boolean }>("collection", {
      command: "remove", operation_id: random_uuid(), address: { archived: false, type, session_id },
    });
    await this.sessions.get(this.key(session_id, type))?.dispose();
    this.sessions.delete(this.key(session_id, type));
    return result.removed;
  }

  async clear_session_messages(session_id: string, type = "work"): Promise<boolean> {
    if (!(await this.has_session(session_id, type))) return false;
    await (await this.open_session(session_id, type)).clear_messages(); return true;
  }

  /** 历史清单不恢复执行器，实时状态由 SessionWork 按页补充。 */
  async list_session_history(input: Pick<AgentListSessionsInput, "limit" | "cursor">) {
    const page = await this.list_records({ type: null, archived: null, limit: input.limit, cursor: input.cursor });
    return {
      items: page.items.map(row => ({ ...this.summary(row), archived: row.archived === 1 })),
      ...(page.next_cursor ? { next_cursor: page.next_cursor } : {}),
    };
  }

  async list_sessions(input: AgentListSessionsInput | undefined, executing_session_ids: ReadonlySet<string>): Promise<AgentSessionSummaryPage> {
    const page = await this.list_records({ ...input, type: input?.type ?? "work", archived: false });
    return { ...page, items: page.items.map(row => ({ ...this.summary(row), executing: executing_session_ids.has(row.session_id) })) };
  }
  async list_archived_sessions(input?: AgentArchiveSessionsInput): Promise<AgentArchiveSessionsResult> {
    const page = await this.list_records({ ...input, type: input?.type ?? "work", archived: true });
    return { ...page, items: page.items.map(row => ({ ...this.summary(row), archived_at: row.archived_at!, executing: false })) };
  }
  async read_archive_plan(operation_id: string): Promise<import("@/types/store/AgentArchivePlan.js").AgentArchivePlan | null> {
    return await (await this.read_connection()).read({ command: "archive_plan", operation_id });
  }
  async prepare_archive(input: import("@/types/store/AgentArchivePlan.js").AgentArchivePlanInput) {
    const lease = await this.connection();
    await lease.write("collection", { command: "archive_prepare", input });
    return (await lease.read<import("@/types/store/AgentArchivePlan.js").AgentArchivePlan>({ command: "archive_plan", operation_id: input.operation_id }));
  }
  async commit_archive_node(input: import("@/types/store/AgentArchivePlan.js").AgentArchiveNodeCommit) {
    const lease = await this.connection();
    await lease.write("collection", { command: "archive_node", input });
    const plan = await lease.read<import("@/types/store/AgentArchivePlan.js").AgentArchivePlan>({ command: "archive_plan", operation_id: input.operation_id });
    const node = plan.nodes.find(node => node.position === input.position)!;
    const key = this.key(node.session_id, node.type);
    const cached = this.sessions.get(key);
    if (cached) { await cached.dispose(); this.sessions.delete(key); }
    return plan;
  }

  async archive_session(session_id: string, type = "work"): Promise<AgentArchiveSessionResult> {
    const archived_at = Date.now();
    await (await this.connection()).write("collection", { command: "archive", operation_id: random_uuid(),
      address: { archived: false, type, session_id }, archived_at });
    await this.sessions.get(this.key(session_id, type))?.dispose();
    this.sessions.delete(this.key(session_id, type));
    return { session_id, archived_at, changed: true };
  }

  async restore_archive(session_id: string, version: number | import("@/types/agent/SessionTypes.js").AgentArchiveRestoreScope): Promise<string[]> {
    const scope = typeof version === 'number' ? undefined : version;
    const archived_at = typeof version === 'number' ? version : version.archived_at;
    if (!Number.isSafeInteger(archived_at) || archived_at < 0) throw new Error("session_archive_version_invalid");
    const lease = await this.connection();
    const [plan_id, positions] = await lease.write<[string | null, number[]]>("collection", {
      command: "archive_restore", operation_id: random_uuid(), input: { session_id, archived_at, scope },
    });
    if (!plan_id) return positions.length ? [session_id] : [];
    const plan = await this.read_archive_plan(plan_id);
    if (!plan) throw new Error("session_archive_plan_corrupt");
    return positions.map(position => plan.nodes[position - 1].session_id);
  }

  async archive_entries(): Promise<AgentArchiveEntry[]> {
    try {
      const records = await (await this.connection()).read<AgentSessionRecord[]>({ command: "archived_records" });
      return records.map(row => ({ session_id: row.session_id, title: row.title ?? "", archived_at: row.archived_at! }));
    } catch (error) {
      if (error instanceof Error && error.message === "session_storage_not_found") return [];
      throw error;
    }
  }

  async clean_archive(expected?: readonly AgentArchiveVersion[]): Promise<AgentCleanArchiveResult> {
    const versions = expected && new Map(expected.map(entry => [entry.session_id, entry.archived_at]));
    const entries = await this.archive_entries();
    const lease = await this.connection();
    const removed_session_ids: string[] = [];
    for (const { session_id, archived_at } of entries) {
      if (versions && versions.get(session_id) !== archived_at) continue;
      const result = await lease.write<{ removed: boolean }>(session_id, {
        command: "remove", operation_id: random_uuid(), address: { archived: true, session_id, archived_at },
      });
      if (result.removed) removed_session_ids.push(session_id);
    }
    return { removed_session_ids };
  }

  async list_pending_interactions(): Promise<AgentInteraction[]> {
    return this.read_interactions({ command: "pending_records" });
  }

  async list_interactions(query: SessionInteractionQuery): Promise<AgentInteraction[]> {
    return this.read_interactions({ command: "pending_records", history: query });
  }

  private async read_interactions(operation: InteractionRead): Promise<AgentInteraction[]> {
    try {
      const lease = await (operation.history ? this.read_connection() : this.connection());
      return await lease.read<AgentInteraction[]>(operation);
    }
    catch (error) {
      if (error instanceof Error && error.message === "session_storage_not_found") return [];
      throw error;
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    await Promise.all([...this.sessions.values()].map(storage => storage.dispose()));
    this.sessions.clear();
    await Promise.all([this.lease, this.reader].filter(Boolean).map(async lease => await (await lease!).release()));
  }

  private view(row: AgentSessionRecord): AgentSessionStorage {
    return new AgentSessionStorage({ ...this.options, session_id: row.session_id,
      ...normalize_session_descriptor(decode_session_record(row)), workspace_id: row.workspace_id ?? undefined,
      record: row, lease: {
        read: async (operation, signal) => await (await this.connection()).read(operation, signal),
        write: async (session, operation, settings) => await (await this.connection()).write(session, operation, settings),
        release: async () => {},
      } });
  }

  private async list_records(input: AgentSessionListQuery): Promise<AgentSessionRecordPage> {
    try {
      return await (await this.connection()).read<AgentSessionRecordPage>({ command: "list", input });
    } catch (error) {
      if (error instanceof Error && error.message === "session_storage_not_found") return { items: [], total: 0, has_more: false };
      throw error;
    }
  }

  private summary(row: AgentSessionRecord) {
    return {
      id: row.session_id,
      ...normalize_session_descriptor(decode_session_record(row)),
      message_count: row.message_count, created_at: row.created_at, updated_at: row.updated_at,
      ...(row.last_turn_finished_at === null ? {} : { last_turn_finished_at: row.last_turn_finished_at }),
      ...(row.workspace_id ? { workspace_id: row.workspace_id } : {}), ...(row.title ? { title: row.title } : {}),
      ...(row.model_label ? { model_label: row.model_label } : {}), ...(row.preview_text ? { preview_text: row.preview_text } : {}),
    };
  }

  private key(session_id: string, type: string): string {
    if (!session_id.trim() || session_id !== session_id.trim()) throw new Error("session_storage_address_invalid");
    return `${normalize_session_type(type)}\u0000${session_id}`;
  }

  /** 浏览者获得独立引用，执行 Store 退出后已有浏览者仍可读取同一内存库。 */
  async acquire_read_lease(): Promise<AgentSessionRuntimeLease> {
    if (this.disposed) throw new Error("session_storage_closed");
    if (this.options.acquire_lease) return this.options.acquire_lease(true);
    const memory = this.options.database_location.type === "memory";
    const database_path = path.join(this.options.storage_root_path, "sessions.db");
    if (memory) await this.connection();
    else if (!(await this.options.files.path_exists(database_path))) {
      for (const partition of ["sessions", "archived-sessions"]) {
        if (await this.options.files.path_exists(path.join(this.options.storage_root_path, partition))) throw new Error("session_migration_required");
      }
      throw new Error("session_storage_not_found");
    }
    return await (await import("#session-runtime")).acquire_agent_session_storage({ agent_id: this.options.agent_id,
      database_path: memory ? ":memory:" : database_path, memory_scope: this.memory_scope,
      on_diagnostic: this.options.on_diagnostic }, true);
  }

  private read_connection(): Promise<AgentSessionRuntimeLease> {
    if (!this.reader) this.reader = this.acquire_read_lease().catch(error => { this.reader = undefined; throw error; });
    return this.reader;
  }

  async remove_archived_session(session_id: string): Promise<boolean> {
    const result = await (await this.connection()).write<{ removed: boolean }>("collection", {
      command: "remove", operation_id: random_uuid(), address: { archived: true, session_id },
    });
    return result.removed;
  }

  private connection(): Promise<AgentSessionRuntimeLease> {
    if (this.disposed) return Promise.reject(new Error("session_storage_closed"));
    if (!this.lease) this.lease = (async () => {
      if (this.options.acquire_lease) return this.options.acquire_lease(false);
      const database_path = path.join(this.options.storage_root_path, "sessions.db");
      if (this.options.database_location.type === "file") {
        if (!(await this.options.files.path_exists(database_path))) {
          for (const partition of ["sessions", "archived-sessions"]) {
            if (await this.options.files.path_exists(path.join(this.options.storage_root_path, partition))) {
              throw new Error("session_migration_required");
            }
          }
        }
        await this.options.files.ensure_directory(this.options.storage_root_path);
      }
      return await (await import("#session-runtime")).acquire_agent_session_storage({ agent_id: this.options.agent_id,
        database_path: this.options.database_location.type === "memory" ? ":memory:" : database_path,
        memory_scope: this.memory_scope, allow_create: true, on_diagnostic: this.options.on_diagnostic }, false);
    })().catch(error => { this.lease = undefined; throw error; });
    return this.lease;
  }
}
