/**
 * 单 Session 的正式 Agent DB facade。
 *
 * 视图持有稳定 session_id 和 Session 范围能力，所有 SQL/事务都在共享存储 Worker 中
 * 执行。附件使用记录身份，归档后重建逻辑 ID 不共用附件。视图关闭仅封闭当前句柄，
 * 共享连接由 Agent SessionStore 的独立租约释放。
 */
import path from "node:path";
import { randomUUID as random_uuid } from "node:crypto";
import { isDeepStrictEqual as is_deep_strict_equal } from "node:util";
import type { SessionAgentMessage, SessionMessage } from "@downcity/type";
import { normalize_session_descriptor } from "@downcity/type";
import type { SessionStorage, SessionMessageCreateInput, SessionMessageUpdate, SessionDerivedStore, SessionMessageStorageStats } from "@/types/store/SessionStorage.js";
import type { SessionHistoryMeta } from "@/types/store/SessionHistoryMeta.js";
import type { AgentSessionRecord, AgentSessionConfigurationRow } from "@/types/store/AgentSessionDatabase.js";
import type { AgentSessionMessagePage, AgentSessionMessageCommit } from "@/types/store/AgentSessionMessages.js";
import type { AgentSessionStorageOptions } from "@/types/store/AgentSessionStorage.js";
import type { SessionExecutionProfileReference } from "@/types/agent/SessionExecutionProfile.js";
import type { AgentSessionConfigurationUpdate } from "@/types/store/AgentSessionConfiguration.js";
import { LocalSessionAttachmentStore } from "../LocalSessionAttachmentStore.js";
import { resolve_system_timezone } from "../Metadata.js";
import { decode_session_record } from "./AgentSessionRelations.js";

/** 不拥有数据库连接的 Session 范围视图。 */
export class AgentSessionStorage implements SessionStorage {
  readonly session_id: string;
  /** 会话的顶层类型。 */
  readonly type!: import("@downcity/type").SessionType;
  /** 创建入口或工作用途。 */
  readonly kind!: string;
  /** 已有创建事实中的父执行引用。 */
  readonly parent?: import("@downcity/type").SessionParent;
  /** 已有创建事实中的固定派生深度。 */
  readonly delegation_depth?: number;
  /** 已有父会话类型。 */
  readonly parent_session_type?: import("@downcity/type").SessionType;
  /** 已有派生事实中的根 Chat 引用。 */
  readonly root_chat_session_id?: string;
  /** 群组成员所属的群组标识。 */
  readonly group_id?: string;
  /** 所属群组对话标识。 */
  readonly group_session_id?: string;
  private record?: AgentSessionRecord;
  private pending?: Promise<void>;
  private disposed = false;
  private readonly create_operation_id = random_uuid();
  private readonly created_at = Date.now();

  constructor(private readonly options: AgentSessionStorageOptions) {
    this.session_id = options.session_id;
    Object.assign(this, normalize_session_descriptor(options));
    this.record = options.record;
  }

  /** 附件路径只含不可变记录身份，不随归档变化。 */
  get attachments(): LocalSessionAttachmentStore {
    return new LocalSessionAttachmentStore({ files: this.options.files,
      attachments_dir_path: path.join(this.options.storage_root_path, "session-files", this.session_id, "attachments") });
  }

  async initialize(): Promise<void> {
    if (this.disposed) throw new Error("session_storage_closed");
    if (!this.pending) this.pending = this.initialize_record().catch(error => { this.pending = undefined; throw error; });
    await this.pending;
  }

  private async initialize_record(): Promise<void> {
    if (!this.record) {
      let found: AgentSessionRecord | null = null;
      try { found = await this.options.lease.read({ command: "find", address: { archived: false, type: this.type, session_id: this.session_id } }); }
      catch (error) { if (!(error instanceof Error) || error.message !== "session_storage_not_found") throw error; }
      if (!found) {
        await this.options.lease.write("collection", { command: "create", operation_id: this.create_operation_id, input: {
          session_id: this.session_id, ...normalize_session_descriptor(this),
          title: this.options.title, workspace_id: this.options.workspace_id, timezone: resolve_system_timezone(), created_at: this.created_at,
        } });
        found = await this.options.lease.read({ command: "record", session_id: this.session_id });
      }
      this.record = found!;
    }
    if (this.record.session_id !== this.session_id || !is_deep_strict_equal(decode_session_record(this.record), normalize_session_descriptor(this))) {
      throw new Error("session_storage_identity_conflict");
    }
  }

  async read_metadata(): Promise<SessionHistoryMeta> {
    await this.initialize();
    const row = await this.options.lease.read<AgentSessionRecord>({ command: "record", session_id: this.session_id });
    const config = await this.configuration();
    return { v: 2, session_id: row.session_id, agent_id: this.options.agent_id,
      ...normalize_session_descriptor(decode_session_record(row)), timezone: row.timezone,
      created_at: row.created_at, updated_at: row.updated_at, message_count: row.message_count,
      ...(row.last_turn_finished_at === null ? {} : { last_turn_finished_at: row.last_turn_finished_at }),
      ...(row.workspace_id ? { workspace_id: row.workspace_id } : {}), ...(row.title ? { title: row.title } : {}),
      ...(row.model_label ? { model_label: row.model_label } : {}), ...(row.preview_text ? { preview_text: row.preview_text } : {}),
      ...(config.execution_profile ? { execution_profile: JSON.parse(config.execution_profile) as SessionExecutionProfileReference } : {}),
    };
  }

  async write_metadata(metadata: SessionHistoryMeta): Promise<void> {
    if (metadata.session_id !== this.session_id || metadata.agent_id !== this.options.agent_id
      || !is_deep_strict_equal(normalize_session_descriptor(metadata), normalize_session_descriptor(this))) throw new Error("session_storage_identity_conflict");
    const current = await this.read_metadata();
    if (metadata.workspace_id !== current.workspace_id) throw new Error("session_workspace_immutable");
    await this.configure({ title: metadata.title ?? null,
      model_label: metadata.model_label ?? null, timezone: metadata.timezone ?? resolve_system_timezone() });
  }


  async read_model_selection() {
    const { model_selection } = await this.configuration();
    return model_selection == null ? undefined : JSON.parse(model_selection) as import("@/types/store/AgentSessionConfiguration.js").StoredSessionModel;
  }

  async write_model_selection(model_selection: import("@/types/store/AgentSessionConfiguration.js").StoredSessionModel): Promise<void> {
    await this.configure({ model_selection });
  }

  async bind_execution_profile(reference: SessionExecutionProfileReference): Promise<void> { await this.configure({ execution_profile: reference }); }

  /** 持久事实读取不依赖 Session 执行现场。 */
  async read_context_usage(): ReturnType<SessionStorage["read_context_usage"]> {
    await this.initialize();
    return await this.options.lease.read({ command: "context_usage", session_id: this.session_id });
  }
  async list_messages(from_sequence?: number): Promise<SessionMessage[]> {
    const items: SessionMessage[] = [];
    let before_sequence: number | undefined;
    while (true) {
      const page = await this.list_message_page({ from_sequence, before_sequence, limit: 200 });
      items.unshift(...page);
      if (page.length < 200) return items;
      before_sequence = page[0].sequence;
    }
  }
  /** 只接收输入版本和附件引用，完整 canonical 正文保留在存储拥有者侧。 */
  async read_input_versions(): Promise<import("@/types/store/SessionInputVersions.js").SessionInputVersions> {
    await this.initialize();
    return await this.options.lease.read({ command: "input_versions", session_id: this.session_id });
  }
  async has_attachment(file_path: string): Promise<boolean> {
    await this.initialize(); return await this.options.lease.read({ command: "has_attachment", session_id: this.session_id, file_path });
  }
  async read_text(input: import("@/types/store/SessionText.js").SessionTextRead): ReturnType<SessionStorage["read_text"]> {
    await this.initialize(); return await this.options.lease.read({ command: "text", session_id: this.session_id, input });
  }
  async list_text_page(input: import("@/types/store/SessionText.js").SessionTextPageInput = {}): ReturnType<SessionStorage["list_text_page"]> {
    await this.initialize(); return await this.options.lease.read({ command: "text_page", session_id: this.session_id, input });
  }
  async read_message(message_id: string): Promise<SessionMessage | null> {
    await this.initialize(); return await this.options.lease.read({ command: "message", session_id: this.session_id, id: message_id });
  }
  async read_part_message(part_id: string): Promise<SessionMessage | null> {
    await this.initialize(); return await this.options.lease.read({ command: "part_message", session_id: this.session_id, id: part_id });
  }
  async read_input(input_id: string): ReturnType<SessionStorage["read_input"]> {
    await this.initialize();
    const message = await this.options.lease.read<SessionMessage | null>({ command: "input_message", session_id: this.session_id, id: input_id });
    if (!message || message.role !== "agent") return null;
    const part = message.parts.find(part => part.type === "input" && part.input_id === input_id);
    if (!part || part.type !== "input") throw new Error("session_input_invalid");
    return { message, part };
  }
  async read_first_prompt_message(): Promise<SessionMessage | null> {
    await this.initialize();
    return await this.options.lease.read({ command: "first_prompt", session_id: this.session_id });
  }
  async create_message(message: SessionMessageCreateInput, options?: import("@/types/store/SessionStorage.js").SessionMessageCreateOptions): Promise<SessionMessage> {
    await this.initialize();
    const candidate = structuredClone(message);
    const commit = await this.options.lease.write<AgentSessionMessageCommit>(this.session_id, {
      command: "append", input: { operation_id: random_uuid(), session_id: this.session_id, message: candidate },
    }, { assert_dispatchable: options?.assert_receivable });
    return { ...candidate, sequence: commit.sequence } as SessionMessage;
  }
  async update_message(input: SessionMessageUpdate): Promise<void> {
    await this.initialize();
    await this.options.lease.write(this.session_id, { command: "update", input: {
      operation_id: random_uuid(), session_id: this.session_id, message: input.message,
      changed_parts: input.changed_parts as SessionMessage["parts"], expected_revision: input.expected_revision,
      context_usage: input.context_usage,
    } }, { assert_dispatchable: input.assert_receivable });
  }
  async list_message_page(input?: import("@/types/store/AgentSessionMessages.js").AgentSessionMessagePageInput): Promise<SessionMessage[]> {
    await this.initialize();
    return (await this.options.lease.read<AgentSessionMessagePage>({ command: "messages", session_id: this.session_id, input: input ?? {} })).items;
  }
  async list_recoverable_agent_messages(): Promise<SessionAgentMessage[]> {
    await this.initialize(); return await this.options.lease.read({ command: "recoverable", session_id: this.session_id });
  }
  async read_latest_agent_message(turn_id?: string): Promise<SessionAgentMessage | null> {
    await this.initialize();
    return await this.options.lease.read({ command: "latest_agent", session_id: this.session_id, turn_id });
  }
  async message_count(): Promise<number> { return (await this.read_metadata()).message_count ?? 0; }
  async message_stats(): Promise<SessionMessageStorageStats> {
    await this.initialize();
    return await this.options.lease.read({ command: "message_stats", session_id: this.session_id });
  }
  async truncate_messages(through_sequence: number): Promise<void> {
    await this.initialize(); await this.options.lease.write(this.session_id, { command: "truncate", input: {
      operation_id: random_uuid(), session_id: this.session_id, through_sequence,
    } });
  }
  async clear_messages(): Promise<void> { await this.truncate_messages(0); }
  derived_store(namespace: string): SessionDerivedStore {
    if (!/^[a-z][a-z0-9_]{0,63}$/u.test(namespace)) throw new Error("session_composer_namespace_invalid");
    return {
      read_checkpoint: async (schema_version) => { await this.initialize(); return await this.options.lease.read({ command: "checkpoint", session_id: this.session_id, namespace, schema_version }); },
      read_checkpoint_guard: async (action_id) => {
        await this.initialize();
        return await this.options.lease.read({ command: "checkpoint_guard", session_id: this.session_id, action_id });
      },
      insert_checkpoint: async (checkpoint, guard, previous_checkpoint_id) => {
        await this.initialize();
        await this.options.lease.write(this.session_id, { command: "checkpoint_insert", input: {
          ...checkpoint, guard, previous_checkpoint_id, operation_id: random_uuid(), session_id: this.session_id, namespace,
        } });
      },
    };
  }
  async dispose(): Promise<void> { this.disposed = true; }

  private async configuration(): Promise<AgentSessionConfigurationRow> {
    await this.initialize(); return await this.options.lease.read({ command: "configuration", session_id: this.session_id });
  }
  private async configure(input: Omit<AgentSessionConfigurationUpdate, "operation_id" | "session_id">): Promise<void> {
    await this.initialize(); await this.options.lease.write(this.session_id, { command: "configure", input: {
      ...input, operation_id: random_uuid(), session_id: this.session_id,
    } });
  }
}
