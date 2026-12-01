/**
 * Messenger interaction 外部绑定存储。
 * 与 Inbox 共用数据库和事务，主键仅定位展示绑定，原 Session 仍校验请求与最终回答。
 * sending 记录在重启后标为 uncertain，避免平台创建成功但本地落盘前崩溃造成重复题目。
 */
import type { DatabaseSync } from "node:sqlite";
import type { MessengerInteractionBinding } from "@/messenger/types/MessengerInteractionBinding.js";

/** 仅持有共享连接，不负责关闭 MessengerStore。 */
export class MessengerInteractions {
  constructor(private readonly database: DatabaseSync) {
    database.exec(`CREATE TABLE IF NOT EXISTS messenger_interaction_bindings (
      binding_id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, session_type TEXT NOT NULL,
      session_id TEXT NOT NULL, turn_id TEXT NOT NULL, interaction_id TEXT NOT NULL,
      payload TEXT NOT NULL CHECK(json_valid(payload))
    );`);
    // 同一原请求可以有多个授权接收人；保留已有投递记录，仅移除旧的单投影约束。
    const schema = database.prepare("SELECT sql FROM sqlite_master WHERE name = 'messenger_interaction_bindings'").get();
    if (/UNIQUE\s*\(agent_id/i.test(String(schema?.sql))) {
      database.exec(`BEGIN IMMEDIATE;
        ALTER TABLE messenger_interaction_bindings RENAME TO messenger_interaction_bindings_previous;
        CREATE TABLE messenger_interaction_bindings (
          binding_id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, session_type TEXT NOT NULL,
          session_id TEXT NOT NULL, turn_id TEXT NOT NULL, interaction_id TEXT NOT NULL,
          payload TEXT NOT NULL CHECK(json_valid(payload)));
        INSERT INTO messenger_interaction_bindings SELECT * FROM messenger_interaction_bindings_previous;
        DROP TABLE messenger_interaction_bindings_previous;
        COMMIT;`);
    }
    database.exec(`CREATE INDEX IF NOT EXISTS messenger_interaction_reference ON messenger_interaction_bindings
      (agent_id, session_type, session_id, turn_id, interaction_id);`);
    for (const binding of this.list()) {
      if (binding.submission_state === "submitting") {
        binding.submission_state = "unconfirmed";
        this.save(binding);
      }
      if (binding.delivery_state === "sending") {
        binding.delivery_state = "uncertain";
        this.save(binding);
      }
    }
  }

  /** 所有记录用于恢复展示；不从绑定推断 canonical 请求仍有效。 */
  list(): MessengerInteractionBinding[] {
    return this.database.prepare("SELECT payload FROM messenger_interaction_bindings").all()
      .map((row) => JSON.parse(String(row.payload)) as MessengerInteractionBinding);
  }

  /** 精确保存平台确认的消息、回答身份与草稿，不覆盖其他请求。 */
  save(binding: MessengerInteractionBinding): void {
    this.database.prepare(`INSERT INTO messenger_interaction_bindings
      (binding_id, agent_id, session_type, session_id, turn_id, interaction_id, payload)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(binding_id) DO UPDATE SET payload = excluded.payload`)
      .run(binding.binding_id, binding.agent_id, binding.reference.session_type, binding.reference.session_id,
        binding.reference.turn_id, binding.reference.interaction_id, JSON.stringify(binding));
  }

  /** 删除账号时与 Inbox 路由一并删除投影，不触碰原 Session 交互。 */
  delete_account(account_id: string): void {
    this.database.prepare("DELETE FROM messenger_interaction_bindings WHERE json_extract(payload, '$.account_id') = ?").run(account_id);
  }
}
