/**
 * Agent DB 的独立配置和 Composer 命名空间持久化。
 *
 * 配置、目录标签和 revision 在同一事务更新；执行配置绑定后不可变。Composer 不再
 * 接收任意 SQL 回调，checkpoint 明确绑定 Session、namespace 和完整稳定单元边界。
 */
import { isDeepStrictEqual as is_deep_strict_equal } from "node:util";
import type { AgentSessionConfigurationUpdate, AgentSessionCheckpointInsert, CheckpointGuard } from "@/types/store/AgentSessionConfiguration.js";
import type { ContextCheckpointRow } from "@/types/session/ContextCheckpoint.js";
import { hydrate_interactions } from "./AgentSessionInteractions.js";
import { decode_session_message, type SessionMessagePartRow, type SessionMessageRow } from "../SessionStorageCodec.js";
import { group_context_units } from "@/session/context/projection/StableUnits.js";
import { has_session_selection, read_session_selection } from "../SessionModelSelection.js";
import { SESSION_MODEL_PREFIX } from "./AgentVariables.js";
import { AgentSessionCatalog } from "./AgentSessionCatalog.js";
import type { SessionSql } from "@/types/store/SessionSql.js";
import type { SessionSqlOwner } from "./SessionSqlOwner.js";

/** 使用调用方的读或写事务，保证前驱判定和公开读取采用相同的排序。 */
function latest_checkpoint(database: SessionSql, session_key: number, namespace: string, schema_version: number): ContextCheckpointRow | null {
  return (database.prepare(`SELECT checkpoint_id, through_message_id, through_message_sequence, through_part_sequence,
    summary, schema_version, created_at FROM composer_checkpoints
    WHERE session_key = ? AND namespace = ? AND schema_version = ?
    ORDER BY through_message_sequence DESC, through_part_sequence DESC LIMIT 1`)
    .get(session_key, namespace, schema_version) as unknown as ContextCheckpointRow | undefined) ?? null;
}

/** Agent 配置和 Composer 状态的短事务实现。 */
export class AgentSessionConfiguration {
  private readonly catalog: AgentSessionCatalog;
  constructor(private readonly owner: SessionSqlOwner) { this.catalog = new AgentSessionCatalog(owner); }

  /** 指定字段才提交；配置事实与目录投影只在这个入口维护。 */
  update(input: AgentSessionConfigurationUpdate): { revision: number } {
    if ("workspace_id" in input || "workspace" in input) throw new Error("session_workspace_immutable");
    return this.owner.write(input.operation_id, { command: "configure", ...input }, (database) => {
      const record = this.catalog.by_session_id(input.session_id);
      if (record.archived) throw new Error("session_archived");
      if (input.expected_revision !== undefined && input.expected_revision !== record.revision) throw new Error("session_revision_conflict");
      const configuration = this.catalog.configuration(input.session_id);
      if (input.execution_profile && configuration.execution_profile
        && !is_deep_strict_equal(input.execution_profile, JSON.parse(configuration.execution_profile))) {
        throw new Error("session_execution_profile_conflict");
      }
      if (input.model_selection) {
        if (configuration.execution_profile || input.execution_profile) throw new Error("execution_profile_immutable");
        const key = SESSION_MODEL_PREFIX + record.session_id;
        const selection = read_session_selection(input.model_selection);
        if (!has_session_selection(selection)) database.prepare("DELETE FROM agent_variables WHERE key = ?").run(key);
        else database.prepare(`INSERT INTO agent_variables(key, value) VALUES (?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, JSON.stringify(selection));
      }
      database.prepare(`UPDATE sessions SET title = ?, model_label = ?, timezone = ?,
        revision = revision + 1 WHERE session_key = ?`)
        .run(input.title === undefined ? record.title : input.title,
          input.model_label === undefined ? record.model_label : input.model_label,
          input.timezone ?? record.timezone, record.session_key);
      database.prepare(`UPDATE session_configuration SET execution_profile = ?
        WHERE session_key = ?`).run(
        input.execution_profile === undefined ? configuration.execution_profile : JSON.stringify(input.execution_profile),
        record.session_key,
      );
      return { revision: record.revision + 1 };
    }, input.session_id);
  }

  /** 同一快照确认 Action 尚不存在，避免用旧的 running Action 掩盖其他写入。 */
  checkpoint_guard(session_id: string, action_id?: string): CheckpointGuard {
    return this.owner.read(database => {
      const { session_key, revision } = this.catalog.by_session_id(session_id);
      if (action_id === undefined) return { session_id, revision };
      if (!action_id || database.prepare("SELECT 1 FROM message_parts WHERE session_key = ? AND part_id = ?")
        .get(session_key, `action-part:${action_id}`)) throw new Error("session_checkpoint_action_conflict");
      return { session_id, revision, action_id };
    });
  }

  /** 读取指定命名空间/版本的最近累计 checkpoint。 */
  checkpoint(session_id: string, namespace: string, schema_version: number): ContextCheckpointRow | null {
    this.assert_namespace(namespace);
    return this.owner.read((database) => {
      const record = this.catalog.by_session_id(session_id);
      return latest_checkpoint(database, record.session_key, namespace, schema_version);
    });
  }

  /** 校验完整 Step/Input/User 单元终点后插入；不能仅凭 Part 终态猜边界。 */
  insert_checkpoint(input: AgentSessionCheckpointInsert): { checkpoint_id: string } {
    this.assert_namespace(input.namespace);
    return this.owner.write(input.operation_id, { command: "checkpoint_insert", ...input }, (database) => {
      const record = this.catalog.by_session_id(input.session_id);
      if (record.archived) throw new Error("session_archived");
      // 消息追加、更新、截断均推进一次目录版本。压缩自身只新增一个内联或独立的 Action。
      const { guard } = input;
      if (guard.session_id !== record.session_id || (record.revision !== guard.revision && !(
        guard.action_id && record.revision === guard.revision + 1 &&
        database.prepare(`SELECT 1 FROM message_parts WHERE session_key = ? AND part_id = ? AND type = 'action'
          AND json_extract(content, '$.action_id') = ? AND json_extract(content, '$.action_type') = 'context-compaction'
          AND json_extract(content, '$.state') = 'running'`)
          .get(record.session_key, `action-part:${guard.action_id}`, guard.action_id)
      ))) throw new Error("session_checkpoint_history_conflict");

      const previous = latest_checkpoint(database, record.session_key, input.namespace, input.schema_version);
      if ((previous?.checkpoint_id ?? null) !== input.previous_checkpoint_id) {
        throw new Error("session_checkpoint_predecessor_conflict");
      }
      if (previous && (input.through_message_sequence < previous.through_message_sequence ||
        (input.through_message_sequence === previous.through_message_sequence &&
          input.through_part_sequence <= previous.through_part_sequence))) {
        throw new Error("session_checkpoint_boundary_not_advanced");
      }
      const row = database.prepare("SELECT * FROM messages WHERE session_key = ? AND message_id = ?")
        .get(record.session_key, input.through_message_id) as unknown as SessionMessageRow | undefined;
      if (!row || row.sequence !== input.through_message_sequence) throw new Error("session_checkpoint_message_invalid");
      const parts = database.prepare("SELECT * FROM message_parts WHERE session_key = ? AND message_id = ? ORDER BY sequence")
        .all(record.session_key, input.through_message_id) as unknown as SessionMessagePartRow[];
      hydrate_interactions(database, record.session_key, parts);
      const message = decode_session_message(row, parts, record.session_id);
      if (!group_context_units(message).some(unit => unit.part.sequence === input.through_part_sequence)) {
        throw new Error("session_checkpoint_splits_context_unit");
      }
      database.prepare(`INSERT INTO composer_checkpoints(session_key, namespace, checkpoint_id, through_message_id,
        through_message_sequence, through_part_sequence, summary, schema_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(record.session_key, input.namespace, input.checkpoint_id, input.through_message_id,
          input.through_message_sequence, input.through_part_sequence, input.summary, input.schema_version, input.created_at);
      return { checkpoint_id: input.checkpoint_id };
    }, input.session_id);
  }

  private assert_namespace(namespace: string): void {
    if (!/^[a-z][a-z0-9_]{0,63}$/u.test(namespace)) throw new Error("session_composer_namespace_invalid");
  }
}
