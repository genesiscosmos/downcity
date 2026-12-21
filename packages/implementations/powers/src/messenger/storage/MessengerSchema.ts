/**
 * Messenger SQLite Schema 与原子升级。
 * Inbox 以账号、平台会话、平台消息共同去重；升级保留原始 ID、payload、处理状态和路由引用。
 */
import type { DatabaseSync } from "node:sqlite";

const MESSENGER_STORE_SCHEMA_VERSION = "5";
const BUSY_TIMEOUT_MS = 5000;
const RETRY_WAIT = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));

/**
 * 空库切换 WAL 需要升级锁，SQLite 为避免死锁可能跳过 busy handler。
 * 两步取锁共用一个等待期限；只重试未成功的语句，不重放迁移或业务写入。
 */
function begin_schema_transaction(database: DatabaseSync): void {
  database.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 0;");
  const deadline = performance.now() + BUSY_TIMEOUT_MS;
  for (const sql of ["PRAGMA journal_mode = WAL;", "BEGIN IMMEDIATE;"]) {
    let delay_ms = 5;
    for (;;) {
      try {
        database.exec(sql);
        break;
      } catch (error) {
        if (!(error instanceof Error) || !("errcode" in error) || typeof error.errcode !== "number") throw error;
        // SQLite 扩展错误码的低字节是主码：SQLITE_BUSY (5) 或 SQLITE_LOCKED (6)。
        const code = error.errcode & 0xff;
        const remaining_ms = deadline - performance.now();
        if ((code !== 5 && code !== 6) || remaining_ms <= 0) throw error;
        Atomics.wait(RETRY_WAIT, 0, 0, Math.min(delay_ms, remaining_ms));
        delay_ms = Math.min(delay_ms * 2, 50);
      }
    }
  }
}

/** 配置连接，并在同一事务中完成建表、历史结构升级和版本提交。 */
export function ensure_messenger_schema(database: DatabaseSync): void {
  begin_schema_transaction(database);
  try {
    database.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
    create_tables(database);
    upgrade_channel_sessions(database);
    upgrade_inbox_identity(database);
    upgrade_outbox_target(database);
    database.exec(`
      -- 按实际接收提交排序，避免异步会话解析倒序完成时跳过较早插入的消息。
      CREATE TABLE IF NOT EXISTS messenger_received (
        position INTEGER PRIMARY KEY AUTOINCREMENT,
        inbound_id TEXT UNIQUE NOT NULL REFERENCES messenger_inbox(inbound_id) ON DELETE CASCADE,
        account_id TEXT NOT NULL
      );
      -- 仅首次真实插入产生位置，与入站记录共用一次原子提交，不依赖后续对话路由。
      CREATE TRIGGER IF NOT EXISTS messenger_inbox_received AFTER INSERT ON messenger_inbox
      BEGIN
        INSERT INTO messenger_received(inbound_id, account_id) VALUES (NEW.inbound_id, NEW.account_id);
      END;
      CREATE INDEX IF NOT EXISTS messenger_received_account_idx ON messenger_received(account_id, position);
      CREATE INDEX IF NOT EXISTS messenger_inbox_ready_idx
      ON messenger_inbox(status, available_at, created_at);
    `);
    database.prepare(`
      INSERT INTO messenger_meta (key, value, updated_at)
      VALUES ('schema_version', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(MESSENGER_STORE_SCHEMA_VERSION, Date.now());
    database.exec("COMMIT;");
  } catch (error) {
    if (database.isTransaction) database.exec("ROLLBACK;");
    throw error;
  }
}

/** 创建当前结构；已有表由后续升级步骤演进。 */
function create_tables(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS messenger_meta (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messenger_conversations (
      conversation_id TEXT PRIMARY KEY NOT NULL,
      account_id TEXT NOT NULL,
      external_chat_id TEXT NOT NULL,
      chat_type TEXT NOT NULL,
      thread_key TEXT NOT NULL DEFAULT '',
      title TEXT,
      agent_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('active', 'paused')),
      last_message_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE (account_id, external_chat_id, chat_type, thread_key)
    );

    CREATE INDEX IF NOT EXISTS messenger_conversations_account_idx
    ON messenger_conversations(account_id, last_message_at DESC);

    CREATE TABLE IF NOT EXISTS messenger_outbox (
      delivery_id TEXT PRIMARY KEY NOT NULL,
      account_id TEXT NOT NULL,
      conversation_id TEXT,
      operation TEXT NOT NULL CHECK (operation IN ('message', 'reaction')),
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN (
        'pending', 'sending', 'retry_wait', 'delivered', 'failed'
      )),
      attempt_count INTEGER NOT NULL DEFAULT 0,
      available_at INTEGER NOT NULL,
      lease_expires_at INTEGER,
      external_message_id TEXT,
      error TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (conversation_id)
        REFERENCES messenger_conversations(conversation_id)
        ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS messenger_outbox_ready_idx
    ON messenger_outbox(status, available_at, created_at);

    CREATE TABLE IF NOT EXISTS messenger_activity (
      activity_id TEXT PRIMARY KEY NOT NULL,
      account_id TEXT NOT NULL,
      conversation_id TEXT,
      type TEXT NOT NULL,
      detail_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (conversation_id)
        REFERENCES messenger_conversations(conversation_id)
        ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS messenger_activity_account_idx
    ON messenger_activity(account_id, created_at DESC);
  `);
  create_inbox(database, "messenger_inbox");
}

/** 出站记录的输入会话关联改为可空，迁移保留 ID、租约和投递状态。 */
function upgrade_outbox_target(database: DatabaseSync): void {
  const columns = database.prepare("PRAGMA table_info(messenger_outbox)").all();
  if (!columns.some(column => column.name === "conversation_id" && column.notnull === 1)) return;
  database.exec(`
    CREATE TABLE messenger_outbox_upgrade (
      delivery_id TEXT PRIMARY KEY NOT NULL,
      account_id TEXT NOT NULL,
      conversation_id TEXT,
      operation TEXT NOT NULL CHECK (operation IN ('message', 'reaction')),
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'sending', 'retry_wait', 'delivered', 'failed')),
      attempt_count INTEGER NOT NULL DEFAULT 0,
      available_at INTEGER NOT NULL,
      lease_expires_at INTEGER,
      external_message_id TEXT,
      error TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES messenger_conversations(conversation_id) ON DELETE SET NULL
    );
    INSERT INTO messenger_outbox_upgrade
    SELECT delivery_id, account_id, conversation_id,
      CASE WHEN operation = 'reaction' THEN 'reaction' ELSE 'message' END,
      CASE WHEN operation = 'text' THEN json_remove(json_set(payload_json,
        '$.content', json_array(json_object('type', 'text', 'text', COALESCE(json_extract(payload_json, '$.text'), '')))), '$.text')
        ELSE payload_json END,
      status, attempt_count, available_at, lease_expires_at, external_message_id,
      error, created_at, updated_at
    FROM messenger_outbox;
    DROP TABLE messenger_outbox;
    ALTER TABLE messenger_outbox_upgrade RENAME TO messenger_outbox;
    CREATE INDEX messenger_outbox_ready_idx ON messenger_outbox(status, available_at, created_at);
  `);
}

/** 两个表名均由升级流程固定提供，不能接受外部输入。 */
function create_inbox(
  database: DatabaseSync,
  table_name: "messenger_inbox" | "messenger_inbox_upgrade",
): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS ${table_name} (
      inbound_id TEXT PRIMARY KEY NOT NULL,
      account_id TEXT NOT NULL,
      external_chat_id TEXT NOT NULL,
      external_message_id TEXT NOT NULL,
      conversation_id TEXT,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN (
        'received', 'pending', 'processing',
        'processed', 'retry_wait', 'failed'
      )),
      attempt_count INTEGER NOT NULL DEFAULT 0,
      available_at INTEGER NOT NULL,
      lease_expires_at INTEGER,
      error TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE (account_id, external_chat_id, external_message_id),
      FOREIGN KEY (conversation_id)
        REFERENCES messenger_conversations(conversation_id)
        ON DELETE SET NULL
    );
  `);
}

/** 保留旧 Work Session，并标记需要新建 Channel Session 的 Conversation。 */
function upgrade_channel_sessions(database: DatabaseSync): void {
  const columns = database.prepare("PRAGMA table_info(messenger_conversations)").all();
  if (!columns.some((column) => column.name === "workspace_id")) return;
  database.prepare(`
    INSERT INTO messenger_meta (key, value, updated_at)
    SELECT 'channel_session:' || conversation_id, session_id, ?
    FROM messenger_conversations
  `).run(Date.now());
  database.exec("ALTER TABLE messenger_conversations DROP COLUMN workspace_id;");
}

/** 重建旧唯一约束；任何非法数据或约束冲突都会使整次升级回滚。 */
function upgrade_inbox_identity(database: DatabaseSync): void {
  const columns = database.prepare("PRAGMA table_info(messenger_inbox)").all();
  if (columns.some((column) => column.name === "external_chat_id")) return;

  // payload 是入站身份来源；缺失时仅允许由同账号的已绑定 Conversation 恢复。
  // 不拼接虚构 chat ID，否则后续重投无法命中同一条 Inbox。
  const external_chat_id_sql = `COALESCE(
    CASE WHEN json_valid(inbox.payload_json) THEN
      CASE WHEN json_type(inbox.payload_json, '$.external_chat_id') = 'text'
        THEN NULLIF(trim(json_extract(inbox.payload_json, '$.external_chat_id')), '')
      END
    END,
    NULLIF(trim(conversation.external_chat_id), '')
  )`;
  const source_sql = `FROM messenger_inbox AS inbox
    LEFT JOIN messenger_conversations AS conversation
      ON conversation.conversation_id = inbox.conversation_id
      AND conversation.account_id = inbox.account_id`;
  const invalid_row = database.prepare(`
    SELECT inbox.inbound_id ${source_sql}
    WHERE ${external_chat_id_sql} IS NULL LIMIT 1
  `).get();
  if (invalid_row) {
    throw new Error(`Cannot migrate Messenger Inbox without external_chat_id: ${invalid_row.inbound_id}`);
  }

  create_inbox(database, "messenger_inbox_upgrade");
  // 使用严格 INSERT，不忽略冲突；所有旧字段原样复制，inbound_id 引用保持稳定。
  database.exec(`
    INSERT INTO messenger_inbox_upgrade (
      inbound_id, account_id, external_chat_id, external_message_id, conversation_id,
      payload_json, status, attempt_count, available_at, lease_expires_at,
      error, created_at, updated_at
    )
    SELECT inbox.inbound_id, inbox.account_id, ${external_chat_id_sql},
      inbox.external_message_id, inbox.conversation_id, inbox.payload_json,
      inbox.status, inbox.attempt_count, inbox.available_at, inbox.lease_expires_at,
      inbox.error, inbox.created_at, inbox.updated_at
    ${source_sql};
  `);
  if (database.prepare("PRAGMA foreign_key_check(messenger_inbox_upgrade)").get()) {
    throw new Error("Cannot migrate Messenger Inbox with invalid Conversation references");
  }
  database.exec(`
    DROP TABLE messenger_inbox;
    ALTER TABLE messenger_inbox_upgrade RENAME TO messenger_inbox;
  `);
}
