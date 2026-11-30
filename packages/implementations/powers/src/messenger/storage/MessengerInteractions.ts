/**
 * Messenger interaction 外部绑定存储。
 * 与 Inbox 共用数据库和事务，主键仅定位展示绑定，原 Session 仍校验请求与最终回答。
 * sending 记录在重启后标为 uncertain，避免平台创建成功但本地落盘前崩溃造成重复题目。
 */
import type { DatabaseSync } from "node:sqlite";
import type { PowerInteractionReference } from "@downcity/city/power";
import type { MessengerInteractionBinding } from "@/messenger/types/MessengerInteractionBinding.js";

/** 仅持有共享连接，不负责关闭 MessengerStore。 */
export class MessengerInteractions {
  constructor(private readonly database: DatabaseSync) {
    database.exec(`CREATE TABLE IF NOT EXISTS messenger_interaction_bindings (
      binding_id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, session_type TEXT NOT NULL,
      session_id TEXT NOT NULL, turn_id TEXT NOT NULL, interaction_id TEXT NOT NULL,
      payload TEXT NOT NULL CHECK(json_valid(payload)),
      UNIQUE(agent_id, session_type, session_id, turn_id, interaction_id)
    );`);
    for (const binding of this.list()) {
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

  /** 按原请求完整身份读取，拒绝跨 Session/Turn 误关联。 */
  find(agent_id: string, reference: PowerInteractionReference): MessengerInteractionBinding | undefined {
    const row = this.database.prepare(`SELECT payload FROM messenger_interaction_bindings
      WHERE agent_id = ? AND session_type = ? AND session_id = ? AND turn_id = ? AND interaction_id = ?`)
      .get(agent_id, reference.session_type, reference.session_id, reference.turn_id, reference.interaction_id);
    return row ? JSON.parse(String(row.payload)) as MessengerInteractionBinding : undefined;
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
