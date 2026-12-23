/** Messenger Block Conversation、Inbox、Outbox 与 Activity 的唯一 SQLite Store。 */

import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import fs from "fs-extra";
import { generate_id } from "@downcity/agent";
import { MessengerInteractions } from "./MessengerInteractions.js";
import { MessengerCompletionRoutes } from "./MessengerCompletionRoutes.js";
import { ensure_messenger_schema } from "./MessengerSchema.js";
import type { MessengerInboundInsertResult, SqlRow } from "@/messenger/types/MessengerStorage.js";
import type {
  MessengerActivityRecord,
  MessengerActivityType,
  MessengerConversationRecord,
  MessengerInboundMessage,
  MessengerInboxRecord,
  MessengerOutboxRecord,
} from "@/messenger/types/MessengerReliability.js";

/** 返回 Messenger Block 生命周期数据库的绝对路径。 */
export function get_messenger_store_path(storage_path: string): string {
  return path.join(path.resolve(storage_path), "messenger.db");
}

/** Messenger Block 可靠消息状态的 SQLite 实现。 */
export class MessengerStore {
  /** Turn 输出到入站请求的持久化关联，与 Inbox/Outbox 共用事务。 */
  readonly completion_routes: MessengerCompletionRoutes;
  /** 外部题目与原 Session 的持久化绑定。 */
  readonly interactions: MessengerInteractions;
  /** 当前 Store 持有的唯一数据库连接。 */
  private readonly database: DatabaseSync;

  /** 打开数据库并确保 Schema 可用。 */
  constructor(storage_path: string) {
    const database_path = get_messenger_store_path(storage_path);
    fs.ensureDirSync(path.dirname(database_path), { mode: 0o700 });
    this.database = new DatabaseSync(database_path);
    try {
      ensure_messenger_schema(this.database);
      this.completion_routes = new MessengerCompletionRoutes(this.database);
      this.interactions = new MessengerInteractions(this.database);
    } catch (error) {
      // 升级失败仍保留原数据库；释放连接，避免重试时遗留锁和资源。
      this.database.close();
      throw error;
    }
    try {
      fs.chmodSync(database_path, 0o600);
    } catch {
      // 非 POSIX 文件系统可能不支持 chmod，数据库仍可正常使用。
    }
  }

  /** 关闭当前 Store 持有的数据库连接。 */
  close(): void {
    this.database.close();
  }

  /** 在一个立即事务中执行同步数据库操作。 */
  transaction<TResult>(operation: () => TResult): TResult {
    this.database.exec("BEGIN IMMEDIATE;");
    try {
      const result = operation();
      this.database.exec("COMMIT;");
      return result;
    } catch (error) {
      this.database.exec("ROLLBACK;");
      throw error;
    }
  }

  /** 列出全部 Conversation，默认按最近消息倒序。 */
  list_conversations(account_id?: string): MessengerConversationRecord[] {
    const normalized_account_id = normalize_text(account_id);
    const rows = normalized_account_id
      ? this.database.prepare(`
          SELECT * FROM messenger_conversations
          WHERE account_id = ?
          ORDER BY COALESCE(last_message_at, updated_at) DESC
        `).all(normalized_account_id) as SqlRow[]
      : this.database.prepare(`
          SELECT * FROM messenger_conversations
          ORDER BY COALESCE(last_message_at, updated_at) DESC
        `).all() as SqlRow[];
    return rows.map(to_conversation);
  }

  /** 列出升级后尚未建立 Channel Session 的外部聊天；原 Work Session 保留。 */
  list_pending_channel_conversations(): MessengerConversationRecord[] {
    const rows = this.database.prepare(`
      SELECT conversation.* FROM messenger_conversations AS conversation
      JOIN messenger_meta AS meta
        ON meta.key = 'channel_session:' || conversation.conversation_id
    `).all() as SqlRow[];
    return rows.map(to_conversation);
  }

  /** 原子切换升级后的 Session 路由并完成升级标记。 */
  complete_channel_session_upgrade(conversation_id: string, session_id: string): void {
    this.transaction(() => {
      this.update_conversation({ conversation_id, session_id });
      this.database.prepare("DELETE FROM messenger_meta WHERE key = ?")
        .run(`channel_session:${conversation_id}`);
    });
  }

  /** 列出当前 Agent 拥有的全部 Conversation。 */
  list_agent_conversations(agent_id: string): MessengerConversationRecord[] {
    const rows = this.database.prepare(`
      SELECT * FROM messenger_conversations
      WHERE agent_id = ? ORDER BY COALESCE(last_message_at, updated_at) DESC
    `).all(normalize_required(agent_id, "agent_id")) as SqlRow[];
    return rows.map(to_conversation);
  }

  /** 按 Agent Session ID 读取 Conversation。 */
  get_conversation_by_session(session_id: string): MessengerConversationRecord | null {
    const row = this.database.prepare(`
      SELECT * FROM messenger_conversations WHERE session_id = ? LIMIT 1
    `).get(normalize_required(session_id, "session_id")) as SqlRow | undefined;
    return row ? to_conversation(row) : null;
  }

  /** 按内部 ID 读取 Conversation。 */
  get_conversation(conversation_id: string): MessengerConversationRecord | null {
    const row = this.database.prepare(`
      SELECT * FROM messenger_conversations WHERE conversation_id = ? LIMIT 1
    `).get(normalize_required(conversation_id, "conversation_id")) as SqlRow | undefined;
    return row ? to_conversation(row) : null;
  }

  /** 按外部平台路由读取 Conversation。 */
  find_conversation(input: {
    /** Bot Account ID。 */
    account_id: string;
    /** 平台原始会话 ID。 */
    external_chat_id: string;
    /** 平台会话类型。 */
    chat_type: string;
    /** 可选 Thread/Topic ID。 */
    thread_id?: string;
  }): MessengerConversationRecord | null {
    const row = this.database.prepare(`
      SELECT * FROM messenger_conversations
      WHERE account_id = ? AND external_chat_id = ? AND chat_type = ? AND thread_key = ?
      LIMIT 1
    `).get(
      normalize_required(input.account_id, "account_id"),
      normalize_required(input.external_chat_id, "external_chat_id"),
      normalize_required(input.chat_type, "chat_type"),
      normalize_text(input.thread_id),
    ) as SqlRow | undefined;
    return row ? to_conversation(row) : null;
  }

  /** 解析或创建一个稳定的外部 Conversation 映射。 */
  resolve_conversation(input: {
    /** 当前 Bot Account。 */
    account_id: string;
    /** 平台原始会话 ID。 */
    external_chat_id: string;
    /** 平台会话类型。 */
    chat_type: string;
    /** 可选 Thread/Topic ID。 */
    thread_id?: string;
    /** 最近观测到的会话标题。 */
    title?: string;
    /** 新映射默认使用的 Agent。 */
    agent_id: string;
    /** 新映射使用的 Session ID。 */
    session_id: string;
    /** 最近一条消息的时间。 */
    last_message_at: number;
  }): MessengerConversationRecord {
    const account_id = normalize_required(input.account_id, "account_id");
    const external_chat_id = normalize_required(input.external_chat_id, "external_chat_id");
    const chat_type = normalize_required(input.chat_type, "chat_type");
    const thread_id = normalize_text(input.thread_id);
    const existing_row = this.database.prepare(`
      SELECT * FROM messenger_conversations
      WHERE account_id = ? AND external_chat_id = ? AND chat_type = ? AND thread_key = ?
      LIMIT 1
    `).get(account_id, external_chat_id, chat_type, thread_id) as SqlRow | undefined;
    const current_time = Date.now();
    if (existing_row) {
      const existing = to_conversation(existing_row);
      this.database.prepare(`
        UPDATE messenger_conversations
        SET title = COALESCE(?, title), last_message_at = ?, updated_at = ?
        WHERE conversation_id = ?
      `).run(normalize_text(input.title) || null, input.last_message_at, current_time, existing.conversation_id);
      return this.get_conversation(existing.conversation_id) ?? existing;
    }

    const conversation_id = `conversation_${generate_id()}`;
    this.database.prepare(`
      INSERT INTO messenger_conversations (
        conversation_id, account_id, external_chat_id, chat_type, thread_key,
        title, agent_id, session_id, status,
        last_message_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
    `).run(
      conversation_id,
      account_id,
      external_chat_id,
      chat_type,
      thread_id,
      normalize_text(input.title) || null,
      normalize_required(input.agent_id, "agent_id"),
      normalize_required(input.session_id, "session_id"),
      input.last_message_at,
      current_time,
      current_time,
    );
    const created = this.get_conversation(conversation_id);
    if (!created) throw new Error("Failed to create Messenger conversation");
    return created;
  }

  /** 更新 Conversation 的执行路由或状态。 */
  update_conversation(input: {
    /** 目标 Conversation ID。 */
    conversation_id: string;
    /** 新 Agent ID。 */
    agent_id?: string;
    /** 新 Session ID。 */
    session_id?: string;
    /** 新状态。 */
    status?: "active" | "paused";
  }): MessengerConversationRecord {
    const current = this.get_conversation(input.conversation_id);
    if (!current) throw new Error(`Messenger conversation not found: ${input.conversation_id}`);
    const agent_id = normalize_text(input.agent_id) || current.agent_id;
    const session_id = normalize_text(input.session_id) || current.session_id;
    const status = input.status ?? current.status;
    this.database.prepare(`
      UPDATE messenger_conversations
      SET agent_id = ?, session_id = ?, status = ?, updated_at = ?
      WHERE conversation_id = ?
    `).run(agent_id, session_id, status, Date.now(), current.conversation_id);
    return this.get_conversation(current.conversation_id) ?? current;
  }

  /** 删除一个 Account 的所有 Conversation 与可靠收发状态。 */
  delete_account_data(account_id: string): void {
    const normalized_account_id = normalize_required(account_id, "account_id");
    this.transaction(() => {
      this.completion_routes.delete_account(normalized_account_id);
      this.interactions.delete_account(normalized_account_id);
      this.database.prepare("DELETE FROM messenger_activity WHERE account_id = ?").run(normalized_account_id);
      this.database.prepare("DELETE FROM messenger_outbox WHERE account_id = ?").run(normalized_account_id);
      this.database.prepare("DELETE FROM messenger_inbox WHERE account_id = ?").run(normalized_account_id);
      this.database.prepare("DELETE FROM messenger_conversations WHERE account_id = ?").run(normalized_account_id);
    });
  }

  /** 自主参与只在该群前一轮已完成并投递后开始；未创建会话的群无需预先建档。 */
  group_status(account_id: string, external_chat_id: string): "paused" | "busy" | "ready" {
    const conversation = this.find_conversation({ account_id, external_chat_id, chat_type: "group" });
    if (!conversation) return "ready";
    if (conversation.status !== "active") return "paused";
    const busy = this.database.prepare(`
      SELECT 1 FROM messenger_inbox WHERE conversation_id = ? AND status IN ('received','pending','processing','retry_wait')
      UNION ALL SELECT 1 FROM messenger_outbox WHERE conversation_id = ? AND status IN ('pending','sending','retry_wait')
      LIMIT 1
    `).get(conversation.conversation_id, conversation.conversation_id);
    return busy ? "busy" : "ready";
  }

  /** 按账号、平台会话和平台消息身份原子去重，保留首次写入的 payload 与状态。 */
  insert_inbound(message: MessengerInboundMessage): MessengerInboundInsertResult {
    const account_id = normalize_required(message.account_id, "account_id");
    const external_chat_id = normalize_required(message.external_chat_id, "external_chat_id");
    const external_message_id = normalize_required(message.external_message_id, "external_message_id");
    const current_time = Date.now();
    const inbound_id = `inbound_${generate_id()}`;
    const result = this.database.prepare(`
      INSERT INTO messenger_inbox (
        inbound_id, account_id, external_chat_id, external_message_id, payload_json, status,
        attempt_count, available_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'received', 0, ?, ?, ?)
      ON CONFLICT (account_id, external_chat_id, external_message_id) DO NOTHING
    `).run(
      inbound_id,
      account_id,
      external_chat_id,
      external_message_id,
      JSON.stringify({ ...message, account_id, external_chat_id, external_message_id }),
      current_time,
      current_time,
      current_time,
    );
    const record = this.get_inbound_by_external_id(account_id, external_chat_id, external_message_id);
    if (!record) throw new Error("Failed to persist Messenger inbound message");
    return { record, inserted: Number(result.changes) > 0 };
  }

  /** 同一会话同一时间只处理一个入站请求；QQ 私聊输入提示需要该消息 ID。 */
  processing_message_id(conversation_id: string): string | undefined {
    const row = this.database.prepare(`
      SELECT external_message_id FROM messenger_inbox WHERE conversation_id = ? AND status = 'processing' LIMIT 1
    `).get(conversation_id);
    return typeof row?.external_message_id === "string" ? row.external_message_id : undefined;
  }

  /** 读取一条 Inbox 记录。 */
  get_inbound(inbound_id: string): MessengerInboxRecord | null {
    const row = this.database.prepare(`
      SELECT * FROM messenger_inbox WHERE inbound_id = ? LIMIT 1
    `).get(normalize_required(inbound_id, "inbound_id")) as SqlRow | undefined;
    return row ? to_inbox(row) : null;
  }

  /** 按账号、平台会话和平台消息组成的完整幂等键读取 Inbox。 */
  get_inbound_by_external_id(
    account_id: string,
    external_chat_id: string,
    external_message_id: string,
  ): MessengerInboxRecord | null {
    const row = this.database.prepare(`
      SELECT * FROM messenger_inbox
      WHERE account_id = ? AND external_chat_id = ? AND external_message_id = ? LIMIT 1
    `).get(
      normalize_required(account_id, "account_id"),
      normalize_required(external_chat_id, "external_chat_id"),
      normalize_required(external_message_id, "external_message_id"),
    ) as SqlRow | undefined;
    return row ? to_inbox(row) : null;
  }

  /** 仅首次绑定 Conversation 时启动回复；并发重投不得复位已被领取的任务。 */
  accept_inbound(inbound_id: string, conversation_id: string): boolean {
    const now = Date.now();
    const result = this.database.prepare(`
      UPDATE messenger_inbox SET conversation_id = ?, status = 'pending', available_at = ?,
        lease_expires_at = NULL, error = NULL, updated_at = ?
      WHERE inbound_id = ? AND conversation_id IS NULL
    `).run(normalize_required(conversation_id, "conversation_id"), now, now, normalize_required(inbound_id, "inbound_id"));
    return Number(result.changes) > 0;
  }

  /** 新规则从接收日志末尾开始；旧版 Inbox 数据不作为新消息再发布。 */
  received_position(): number {
    const row = this.database.prepare("SELECT MAX(position) AS position FROM messenger_received").get();
    return Number(row?.position ?? 0);
  }

  /** 每次只读取下一条，规则落盘后才能前进。可选账号条件直接使用索引。 */
  next_received(after: number, account_id?: string) {
    const row = account_id ? this.database.prepare(`
      SELECT position, inbound_id FROM messenger_received WHERE account_id = ? AND position > ? ORDER BY position LIMIT 1
    `).get(account_id, after) : this.database.prepare(`
      SELECT position, inbound_id FROM messenger_received WHERE position > ? ORDER BY position LIMIT 1
    `).get(after);
    return row ? { cursor: Number(row.position), id: String(row.inbound_id) } : undefined;
  }

  /** 领取下一条可执行 Inbox，并为其建立有限时 lease。 */
  lease_next_inbound(lease_duration_ms: number): MessengerInboxRecord | null {
    return this.transaction(() => {
      const current_time = Date.now();
      const row = this.database.prepare(`
        SELECT inbox.* FROM messenger_inbox inbox
        WHERE inbox.status IN ('received', 'pending', 'retry_wait')
          AND inbox.available_at <= ?
          AND NOT EXISTS (
            SELECT 1 FROM messenger_inbox active
            WHERE active.conversation_id = inbox.conversation_id
              AND active.status = 'processing'
              AND active.lease_expires_at > ?
          )
        ORDER BY inbox.created_at ASC
        LIMIT 1
      `).get(current_time, current_time) as SqlRow | undefined;
      if (!row) return null;
      const inbound_id = normalize_required(row.inbound_id, "inbound_id");
      this.database.prepare(`
        UPDATE messenger_inbox
        SET status = 'processing', attempt_count = attempt_count + 1,
            lease_expires_at = ?, updated_at = ?
        WHERE inbound_id = ?
      `).run(current_time + lease_duration_ms, current_time, inbound_id);
      return this.get_inbound(inbound_id);
    });
  }

  /** 标记 Inbox 已完成 Agent 执行与 Outbox 提交。 */
  complete_inbound(inbound_id: string): void {
    this.database.prepare(`
      UPDATE messenger_inbox
      SET status = 'processed', lease_expires_at = NULL, error = NULL, updated_at = ?
      WHERE inbound_id = ?
    `).run(Date.now(), normalize_required(inbound_id, "inbound_id"));
  }

  /** 按是否仍可重试记录 Inbox 执行失败。 */
  fail_inbound(inbound_id: string, error: unknown, retry_at?: number): void {
    this.database.prepare(`
      UPDATE messenger_inbox
      SET status = ?, available_at = ?, lease_expires_at = NULL, error = ?, updated_at = ?
      WHERE inbound_id = ?
    `).run(
      typeof retry_at === "number" ? "retry_wait" : "failed",
      retry_at ?? Date.now(),
      normalize_error(error),
      Date.now(),
      normalize_required(inbound_id, "inbound_id"),
    );
  }

  /** 列出一个 Account 当前需要人工处理的失败 Inbox。 */
  list_failed_inbound(account_id: string, limit = 100): MessengerInboxRecord[] {
    const safe_limit = Math.min(500, Math.max(1, Math.trunc(limit)));
    const rows = this.database.prepare(`
      SELECT * FROM messenger_inbox
      WHERE account_id = ? AND status = 'failed'
      ORDER BY updated_at DESC LIMIT ?
    `).all(normalize_required(account_id, "account_id"), safe_limit) as SqlRow[];
    return rows.map(to_inbox);
  }

  /** 将一条人工确认重试的失败 Inbox 恢复为待领取状态。 */
  retry_inbound(inbound_id: string): boolean {
    const result = this.database.prepare(`
      UPDATE messenger_inbox
      SET status = 'retry_wait', attempt_count = 0, available_at = ?,
          lease_expires_at = NULL, error = NULL, updated_at = ?
      WHERE inbound_id = ? AND status = 'failed'
    `).run(Date.now(), Date.now(), normalize_required(inbound_id, "inbound_id"));
    return Number(result.changes) > 0;
  }

  /** 把一条平台发送操作写入可靠 Outbox。 */
  insert_outbound(input: {
    /** 可选稳定投递 ID；用于把同一业务结果幂等提交到 Outbox。 */
    delivery_id?: string;
    /** 负责发送的 Bot Account。 */
    account_id: string;
    /** 自动回复的来源 Conversation；主动发送不要求存在输入会话。 */
    conversation_id?: string;
    /** 平台操作类型。 */
    operation: MessengerOutboxRecord["operation"];
    /** 平台操作数据。 */
    payload: Record<string, unknown>;
    /** 最早允许发送的时间。 */
    available_at?: number;
  }): MessengerOutboxRecord {
    const current_time = Date.now();
    const delivery_id = normalize_text(input.delivery_id) || `delivery_${generate_id()}`;
    this.database.prepare(`
      INSERT OR IGNORE INTO messenger_outbox (
        delivery_id, account_id, conversation_id, operation, payload_json,
        status, attempt_count, available_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?)
    `).run(
      delivery_id,
      normalize_required(input.account_id, "account_id"),
      normalize_text(input.conversation_id) || null,
      input.operation,
      JSON.stringify(input.payload),
      input.available_at ?? current_time,
      current_time,
      current_time,
    );
    const created = this.get_outbound(delivery_id);
    if (!created) throw new Error("Failed to resolve Messenger outbound delivery");
    return created;
  }

  /** 读取一条 Outbox 记录。 */
  get_outbound(delivery_id: string): MessengerOutboxRecord | null {
    const row = this.database.prepare(`
      SELECT * FROM messenger_outbox WHERE delivery_id = ? LIMIT 1
    `).get(normalize_required(delivery_id, "delivery_id")) as SqlRow | undefined;
    return row ? to_outbox(row) : null;
  }

  /** 领取下一条可发送 Outbox，并建立有限时 lease。 */
  lease_next_outbound(lease_duration_ms: number): MessengerOutboxRecord | null {
    return this.transaction(() => {
      const current_time = Date.now();
      const row = this.database.prepare(`
        SELECT * FROM messenger_outbox
        WHERE status IN ('pending', 'retry_wait') AND available_at <= ?
        ORDER BY created_at ASC LIMIT 1
      `).get(current_time) as SqlRow | undefined;
      if (!row) return null;
      const delivery_id = normalize_required(row.delivery_id, "delivery_id");
      this.database.prepare(`
        UPDATE messenger_outbox
        SET status = 'sending', attempt_count = attempt_count + 1,
            lease_expires_at = ?, updated_at = ?
        WHERE delivery_id = ?
      `).run(current_time + lease_duration_ms, current_time, delivery_id);
      return this.get_outbound(delivery_id);
    });
  }

  /** 标记 Outbox 已由平台确认发送。 */
  complete_outbound(delivery_id: string, external_message_id?: string): void {
    this.database.prepare(`
      UPDATE messenger_outbox
      SET status = 'delivered', external_message_id = ?, lease_expires_at = NULL,
          error = NULL, updated_at = ?
      WHERE delivery_id = ?
    `).run(
      normalize_text(external_message_id) || null,
      Date.now(),
      normalize_required(delivery_id, "delivery_id"),
    );
  }

  /**
   * 将一条 Outbox 重新排队，不消耗已用重试次数。
   *
   * 说明（中文）
   * - 用于“连接暂时不可用”这类与内容无关的障碍，避免把消息直接判死。
   * - 恢复连接后消息会自然被重新领取并投递。
   */
  requeue_outbound(delivery_id: string, delay_ms: number): void {
    const safe_delay_ms = Math.max(0, Math.trunc(delay_ms));
    this.database.prepare(`
      UPDATE messenger_outbox
      SET status = 'retry_wait', attempt_count = MAX(0, attempt_count - 1),
          available_at = ?, lease_expires_at = NULL, updated_at = ?
      WHERE delivery_id = ? AND status = 'sending'
    `).run(
      Date.now() + safe_delay_ms,
      Date.now(),
      normalize_required(delivery_id, "delivery_id"),
    );
  }

  /** 发送结果不明确时保留原始消息。只有用户核对并选择重试才允许再次领取。 */
  fail_outbound(delivery_id: string, error: unknown): void {
    this.database.prepare(`
      UPDATE messenger_outbox
      SET status = 'failed', lease_expires_at = NULL, error = ?, updated_at = ?
      WHERE delivery_id = ? AND status = 'sending'
    `).run(normalize_error(error), Date.now(), normalize_required(delivery_id, "delivery_id"));
  }

  /** 列出一个 Account 当前需要人工处理的失败 Outbox。 */
  list_failed_outbound(account_id: string, limit = 100): MessengerOutboxRecord[] {
    const safe_limit = Math.min(500, Math.max(1, Math.trunc(limit)));
    const rows = this.database.prepare(`
      SELECT * FROM messenger_outbox
      WHERE account_id = ? AND status = 'failed'
      ORDER BY updated_at DESC LIMIT ?
    `).all(normalize_required(account_id, "account_id"), safe_limit) as SqlRow[];
    return rows.map(to_outbox);
  }

  /** 将一条人工确认重试的失败 Outbox 恢复为待领取状态。 */
  retry_outbound(delivery_id: string): boolean {
    const result = this.database.prepare(`
      UPDATE messenger_outbox
      SET status = 'retry_wait', attempt_count = 0, available_at = ?,
          lease_expires_at = NULL, error = NULL, updated_at = ?
      WHERE delivery_id = ? AND status = 'failed'
    `).run(Date.now(), Date.now(), normalize_required(delivery_id, "delivery_id"));
    return Number(result.changes) > 0;
  }

  /** 启动时只恢复过期的入站任务。出站是否送达不能靠租约到期判断。 */
  recover_on_startup(current_time = Date.now()): void {
    this.transaction(() => {
      this.database.prepare(`
        UPDATE messenger_inbox
        SET status = 'retry_wait', available_at = ?, lease_expires_at = NULL, updated_at = ?
        WHERE status = 'processing' AND lease_expires_at <= ?
      `).run(current_time, current_time, current_time);
      // 旧队列中已尝试的自动重试也需要核对。离线推迟和用户明确重试的计数为零。
      this.database.prepare(`
        UPDATE messenger_outbox
        SET status = 'failed', lease_expires_at = NULL, updated_at = ?,
            error = '发送结果待核对；请确认对端未收到后再人工重试'
        WHERE status = 'sending' OR (status = 'retry_wait' AND attempt_count > 0)
      `).run(current_time);
    });
  }

  /** 追加一条不包含敏感内容的诊断事件。 */
  append_activity(input: {
    /** 相关 Bot Account。 */
    account_id: string;
    /** 可选 Conversation。 */
    conversation_id?: string;
    /** Activity 类型。 */
    type: MessengerActivityType;
    /** 非敏感结构化详情。 */
    detail?: Record<string, unknown>;
  }): MessengerActivityRecord {
    const activity: MessengerActivityRecord = {
      activity_id: `activity_${generate_id()}`,
      account_id: normalize_required(input.account_id, "account_id"),
      ...(normalize_text(input.conversation_id)
        ? { conversation_id: normalize_text(input.conversation_id) }
        : {}),
      type: input.type,
      detail: input.detail ?? {},
      created_at: Date.now(),
    };
    this.database.prepare(`
      INSERT INTO messenger_activity (
        activity_id, account_id, conversation_id, type, detail_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      activity.activity_id,
      activity.account_id,
      activity.conversation_id ?? null,
      activity.type,
      JSON.stringify(activity.detail),
      activity.created_at,
    );
    return activity;
  }

  /** 读取一个 Account 最近的 Activity。 */
  list_activity(account_id: string, limit = 100): MessengerActivityRecord[] {
    const safe_limit = Math.min(500, Math.max(1, Math.trunc(limit)));
    const rows = this.database.prepare(`
      SELECT * FROM messenger_activity
      WHERE account_id = ? ORDER BY created_at DESC LIMIT ?
    `).all(normalize_required(account_id, "account_id"), safe_limit) as SqlRow[];
    return rows.map((row) => ({
      activity_id: normalize_required(row.activity_id, "activity_id"),
      account_id: normalize_required(row.account_id, "account_id"),
      ...(normalize_text(row.conversation_id)
        ? { conversation_id: normalize_text(row.conversation_id) }
        : {}),
      type: normalize_required(row.type, "type") as MessengerActivityType,
      detail: parse_object(row.detail_json),
      created_at: to_number(row.created_at),
    }));
  }
}

/** 把 SQL 行转换为 Conversation。 */
function to_conversation(row: SqlRow): MessengerConversationRecord {
  const thread_id = normalize_text(row.thread_key);
  const title = normalize_text(row.title);
  const last_message_at = optional_number(row.last_message_at);
  return {
    conversation_id: normalize_required(row.conversation_id, "conversation_id"),
    account_id: normalize_required(row.account_id, "account_id"),
    external_chat_id: normalize_required(row.external_chat_id, "external_chat_id"),
    chat_type: normalize_required(row.chat_type, "chat_type"),
    ...(thread_id ? { thread_id } : {}),
    ...(title ? { title } : {}),
    agent_id: normalize_required(row.agent_id, "agent_id"),
    session_id: normalize_required(row.session_id, "session_id"),
    status: normalize_required(row.status, "status") as "active" | "paused",
    ...(last_message_at !== undefined ? { last_message_at } : {}),
    created_at: to_number(row.created_at),
    updated_at: to_number(row.updated_at),
  };
}

/** 把 SQL 行转换为 Inbox。 */
function to_inbox(row: SqlRow): MessengerInboxRecord {
  const conversation_id = normalize_text(row.conversation_id);
  const lease_expires_at = optional_number(row.lease_expires_at);
  const error = normalize_text(row.error);
  return {
    inbound_id: normalize_required(row.inbound_id, "inbound_id"),
    account_id: normalize_required(row.account_id, "account_id"),
    external_message_id: normalize_required(row.external_message_id, "external_message_id"),
    ...(conversation_id ? { conversation_id } : {}),
    message: parse_object(row.payload_json) as unknown as MessengerInboundMessage,
    status: normalize_required(row.status, "status") as MessengerInboxRecord["status"],
    attempt_count: to_number(row.attempt_count),
    available_at: to_number(row.available_at),
    ...(lease_expires_at !== undefined ? { lease_expires_at } : {}),
    ...(error ? { error } : {}),
    created_at: to_number(row.created_at),
    updated_at: to_number(row.updated_at),
  };
}

/** 把 SQL 行转换为 Outbox。 */
function to_outbox(row: SqlRow): MessengerOutboxRecord {
  const lease_expires_at = optional_number(row.lease_expires_at);
  const external_message_id = normalize_text(row.external_message_id);
  const error = normalize_text(row.error);
  return {
    delivery_id: normalize_required(row.delivery_id, "delivery_id"),
    account_id: normalize_required(row.account_id, "account_id"),
    ...(normalize_text(row.conversation_id) ? { conversation_id: normalize_text(row.conversation_id) } : {}),
    operation: normalize_required(row.operation, "operation") as MessengerOutboxRecord["operation"],
    payload: parse_object(row.payload_json),
    status: normalize_required(row.status, "status") as MessengerOutboxRecord["status"],
    attempt_count: to_number(row.attempt_count),
    available_at: to_number(row.available_at),
    ...(lease_expires_at !== undefined ? { lease_expires_at } : {}),
    ...(external_message_id ? { external_message_id } : {}),
    ...(error ? { error } : {}),
    created_at: to_number(row.created_at),
    updated_at: to_number(row.updated_at),
  };
}

/** 读取非空字符串。 */
function normalize_required(value: unknown, field: string): string {
  const normalized = normalize_text(value);
  if (!normalized) throw new Error(`Messenger Store field is required: ${field}`);
  return normalized;
}

/** 读取可选字符串。 */
function normalize_text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** 读取有限数字。 */
function to_number(value: unknown): number {
  const normalized = Number(value);
  if (!Number.isFinite(normalized)) throw new Error("Messenger Store contains an invalid number");
  return normalized;
}

/** 读取可选有限数字。 */
function optional_number(value: unknown): number | undefined {
  if (value === null || value === undefined) return undefined;
  return to_number(value);
}

/** 解析一个 JSON Object。 */
function parse_object(value: unknown): Record<string, unknown> {
  const parsed = JSON.parse(String(value || "{}")) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Messenger Store JSON payload must be an object");
  }
  return parsed as Record<string, unknown>;
}

/** 把未知错误规范化为可持久化文本。 */
function normalize_error(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
