/**
 * Messenger Access SQLite Store。
 *
 * 关键点（中文）
 * - 该 Store 是 Messenger Power Bot Account Access 的唯一持久化入口。
 * - 所有字段先归一化再写入，避免平台适配器差异污染查询键。
 * - Service 负责业务编排，Store 只负责结构化读写和事务。
 */

import { DatabaseSync } from "node:sqlite";
import fs from "fs-extra";
import path from "node:path";
import { generate_id } from "@downcity/agent";
import { ensure_messenger_access_schema } from "@/messenger/access/MessengerAccessSchema.js";
import { randomBytes as random_bytes } from "node:crypto";
import type {
  MessengerAccessAccount, MessengerAccessSnapshot, MessengerAccessPrincipal, UpsertMessengerAccessPrincipalInput, QqOwnerGroup,
} from "@/messenger/types/MessengerAccess.js";
import type { MessengerDispatchChannel } from "@/messenger/types/MessengerDispatcher.js";

type SqlRow = Record<string, unknown>;

/**
 * 返回 Messenger Power 私有存储内的账号策略数据库路径。
 */
export function get_messenger_access_db_path(data_path: string): string {
  return path.join(path.resolve(data_path), "messenger", "access.db");
}

function normalize_text(value: unknown): string {
  return String(value || "").trim();
}

function optional_text(value: unknown): string | undefined {
  const text = normalize_text(value);
  return text || undefined;
}

function now_iso(): string {
  return new Date().toISOString();
}

function to_principal(row: SqlRow | undefined): MessengerAccessPrincipal | null {
  if (!row) return null;
  const principal_id = normalize_text(row.principal_id);
  const channel = normalize_text(row.channel) as MessengerDispatchChannel;
  const issuer = normalize_text(row.issuer);
  const subject_id = normalize_text(row.subject_id);
  if (!principal_id || !channel || !issuer || !subject_id) return null;
  return {
    principal_id,
    channel,
    issuer,
    subject_id,
    ...(optional_text(row.display_name)
      ? { display_name: optional_text(row.display_name) }
      : {}),
    first_seen_at: normalize_text(row.first_seen_at),
    last_seen_at: normalize_text(row.last_seen_at),
    ...(optional_text(row.last_chat_id)
      ? { last_chat_id: optional_text(row.last_chat_id) }
      : {}),
    ...(optional_text(row.last_chat_type)
      ? { last_chat_type: optional_text(row.last_chat_type) }
      : {}),
  };
}

/** 管理账号策略与短期配对码的 SQLite 连接。 */
export class MessengerAccessStore {
  private readonly database: DatabaseSync;

  /**
   * 打开当前项目 Messenger Access 数据库。
   */
  constructor(data_path: string) {
    const database_path = get_messenger_access_db_path(data_path);
    fs.ensureDirSync(path.dirname(database_path), { mode: 0o700 });
    this.database = new DatabaseSync(database_path);
    ensure_messenger_access_schema(this.database);
    try {
      fs.chmodSync(database_path, 0o600);
    } catch {
      // 某些平台不支持 POSIX 权限，SQLite 仍可正常工作。
    }
  }

  /** 关闭数据库连接。 */
  close(): void {
    this.database.close();
  }

  /** 在单个 SQLite 事务中执行操作。 */
  transaction<T>(operation: () => T): T {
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


  /** 账号配置只向微信提供已扫码身份，绝不从第一位发言者推断本人。 */
  snapshot(account: MessengerAccessAccount): MessengerAccessSnapshot {
    const row = this.database.prepare("SELECT * FROM bot_access WHERE channel=? AND issuer=?")
      .get(account.provider, account.account_id);
    const verified = account.provider === "wechat" ? account.user_id?.trim() : undefined;
    return {
      owner_id: verified || optional_text(row?.owner_id) || null,
      mode: (row?.mode ?? "owner") as MessengerAccessSnapshot["mode"],
      user_ids: row ? JSON.parse(String(row.user_ids)) : [],
      allow_groups: account.provider !== "wechat" && row?.allow_groups === 1,
    };
  }

  /** 整体写入策略，避免切换访问模式时出现中间状态。 */
  save(account: MessengerAccessAccount, value: MessengerAccessSnapshot): void {
    this.database.prepare(`INSERT OR REPLACE INTO bot_access(channel, issuer, owner_id, mode, user_ids, allow_groups)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .run(account.provider, account.account_id, value.owner_id, value.mode, JSON.stringify(value.user_ids), Number(value.allow_groups));
  }

  /** 同一用户在有效期内复用一个码；只由原私聊返回。 */
  pairing_code(account: MessengerAccessAccount, subject_id: string): string {
    const now = Date.now();
    this.database.prepare("DELETE FROM bot_pairing WHERE expires_at<=?").run(now);
    const existing = this.database.prepare("SELECT code FROM bot_pairing WHERE channel=? AND issuer=? AND subject_id=?")
      .get(account.provider, account.account_id, subject_id);
    if (existing) return String(existing.code);
    const code = random_bytes(6).toString("hex").toUpperCase();
    this.database.prepare("INSERT INTO bot_pairing VALUES (?, ?, ?, ?, ?)")
      .run(account.provider, account.account_id, subject_id, code, now + 600_000);
    return code;
  }

  /** 配对成功后同时作废当前 Bot 所有尚未使用的码。 */
  consume_code(account: MessengerAccessAccount, code: string): string {
    const row = this.database.prepare("SELECT subject_id FROM bot_pairing WHERE channel=? AND issuer=? AND code=? AND expires_at>?")
      .get(account.provider, account.account_id, code.trim().toUpperCase(), Date.now());
    if (!row) throw new Error("配对码无效或已过期，请重新私聊 Bot");
    this.clear_codes(account);
    return String(row.subject_id);
  }

  private clear_codes(account: MessengerAccessAccount): void {
    this.database.prepare("DELETE FROM bot_pairing WHERE channel=? AND issuer=?").run(account.provider, account.account_id);
  }

  /** Desktop 仅列出已确认的关联，不暴露群内其他人的临时引用。 */
  owner_groups(issuer: string, owner_id: string): QqOwnerGroup[] {
    return this.database.prepare(`SELECT chat_id, member_id, display_name FROM qq_owner_groups
      WHERE issuer=? AND owner_id=? AND reference IS NULL ORDER BY chat_id`).all(issuer, owner_id)
      .map(row => ({ chat_id: String(row.chat_id), member_id: String(row.member_id),
        ...(row.display_name ? { display_name: String(row.display_name) } : {}) }));
  }

  /** 不能在其他群复用 member_openid，也不能将其当作私聊身份。 */
  group_owner(issuer: string, owner_id: string, chat_id: string): string | undefined {
    const row = this.database.prepare(`SELECT member_id FROM qq_owner_groups
      WHERE issuer=? AND owner_id=? AND chat_id=? AND reference IS NULL`).get(issuer, owner_id, chat_id);
    return optional_text(row?.member_id);
  }

  /** 群里只发公开引用，引用不能用于私聊配对，也不能改变绑定。 */
  group_reference(issuer: string, owner_id: string, group: QqOwnerGroup): string {
    const now = Date.now();
    this.database.prepare("DELETE FROM qq_owner_groups WHERE expires_at<=?").run(now);
    const existing = this.database.prepare(`SELECT reference FROM qq_owner_groups
      WHERE issuer=? AND owner_id=? AND chat_id=? AND member_id=?`).get(issuer, owner_id, group.chat_id, group.member_id);
    if (existing?.reference) return String(existing.reference);
    const reference = `G-${random_bytes(5).toString("hex").toUpperCase()}`;
    this.database.prepare(`INSERT INTO qq_owner_groups(issuer, owner_id, chat_id, member_id, display_name, reference, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(issuer, owner_id, group.chat_id, group.member_id, group.display_name || null, reference, now + 600_000);
    return reference;
  }

  /** 同群只允许一位本人。确认后清除该群的其他待用引用。 */
  link_group(issuer: string, owner_id: string, reference: string): void {
    const row = this.database.prepare(`UPDATE qq_owner_groups SET reference=NULL, expires_at=NULL
      WHERE issuer=? AND owner_id=? AND reference=? AND expires_at>? RETURNING chat_id`)
      .get(issuer, owner_id, reference.trim().toUpperCase(), Date.now());
    if (!row) throw new Error("群关联码无效或已过期，请在群里重新 @Bot 发送 /pair");
    this.database.prepare("DELETE FROM qq_owner_groups WHERE issuer=? AND chat_id=? AND reference IS NOT NULL")
      .run(issuer, String(row.chat_id));
  }

  /** 按当前账号和群撤销本人关联，不调整私聊权限。 */
  unlink_group(issuer: string, chat_id: string): void {
    this.database.prepare("DELETE FROM qq_owner_groups WHERE issuer=? AND chat_id=?").run(issuer, chat_id);
  }

  /** 移除账号时同步清理策略和未使用的配对码。 */
  remove(account: MessengerAccessAccount): void {
    this.clear_codes(account);
    if (account.provider === "qq") this.database.prepare("DELETE FROM qq_owner_groups WHERE issuer=?").run(account.account_id);
    this.database.prepare("DELETE FROM bot_access WHERE channel=? AND issuer=?").run(account.provider, account.account_id);
  }

  /** 按平台、账号和发送者定位稳定身份。 */
  get_principal_by_identity(input: {
    channel: MessengerDispatchChannel;
    issuer: string;
    subject_id: string;
  }): MessengerAccessPrincipal | null {
    const row = this.database.prepare(`
      SELECT * FROM messenger_access_principals
      WHERE channel = ? AND issuer = ? AND subject_id = ?
      LIMIT 1
    `).get(
      input.channel,
      normalize_text(input.issuer),
      normalize_text(input.subject_id),
    ) as SqlRow | undefined;
    return to_principal(row);
  }

  /** 保存跨消息复用的身份标识，供交互及审批复核。 */
  upsert_principal(input: UpsertMessengerAccessPrincipalInput): MessengerAccessPrincipal {
    const existing = this.get_principal_by_identity(input);
    const current_time = now_iso();
    const principal_id = existing?.principal_id || `principal_${generate_id()}`;
    const first_seen_at = normalize_text(input.first_seen_at) || existing?.first_seen_at || current_time;
    const last_seen_at = normalize_text(input.last_seen_at) || current_time;
    this.database.prepare(`
      INSERT INTO messenger_access_principals (
        principal_id, channel, issuer, subject_id, display_name,
        first_seen_at, last_seen_at, last_chat_id, last_chat_type
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(channel, issuer, subject_id) DO UPDATE SET
        display_name = COALESCE(excluded.display_name, messenger_access_principals.display_name),
        last_seen_at = excluded.last_seen_at,
        last_chat_id = COALESCE(excluded.last_chat_id, messenger_access_principals.last_chat_id),
        last_chat_type = COALESCE(excluded.last_chat_type, messenger_access_principals.last_chat_type)
    `).run(
      principal_id,
      input.channel,
      normalize_text(input.issuer),
      normalize_text(input.subject_id),
      optional_text(input.display_name) || null,
      first_seen_at,
      last_seen_at,
      optional_text(input.chat_id) || null,
      optional_text(input.chat_type) || null,
    );
    const principal = this.get_principal_by_identity(input);
    if (!principal) throw new Error("Failed to persist Messenger Access principal");
    return principal;
  }
}
