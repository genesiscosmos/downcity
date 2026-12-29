/**
 * 存储 Worker 与内存拥有者共用的固定命令执行入口。
 * 保持内存/文件数据库相同的事务和身份语义，不在这里创建执行器或加载模型。
 */
import { read_interactions } from "./AgentInteractionQuery.js";
import type { AgentSessionReadCommand, AgentSessionWriteCommand } from "@/types/store/AgentSessionWorker.js";
import { AgentArchivePlans } from "./AgentArchivePlan.js";
import type { SessionSqlOwner } from "./SessionSqlOwner.js";
import { AgentSessionCatalog } from "./AgentSessionCatalog.js";
import { AgentSessionMessages } from "./AgentSessionMessages.js";
import { AgentSessionText } from "./AgentSessionText.js";
import { AgentSessionConfiguration } from "./AgentSessionConfiguration.js";
import { read_agent_variable, mutate_agent_variable } from "./AgentVariables.js";
import { read_session_context_usage } from "./AgentSessionModelUsage.js";
import { read_session_input_versions } from "./AgentSessionInputVersions.js";
import { read_agent_session_lifecycle } from "./AgentSessionLifecycle.js";

/** Writer 命令集合用于 Reader 防线，不能依赖 TypeScript 在运行时阻止写入。 */
export function is_agent_session_write_command(operation: AgentSessionReadCommand | AgentSessionWriteCommand): boolean {
  return ["finish_turn", "ensure_creation", "variable_mutate", "create", "archive", "remove", "append", "update", "truncate", "configure", "checkpoint_insert", "archive_prepare", "archive_node", "archive_restore"].includes(operation.command);
}

/** 分发单个语义命令；所有数据库工作同步结束后返回。 */
export function execute_agent_session_command(owner: SessionSqlOwner, operation: AgentSessionReadCommand | AgentSessionWriteCommand): unknown {
  const catalog = new AgentSessionCatalog(owner);
  const messages = new AgentSessionMessages(owner);
  const configuration = new AgentSessionConfiguration(owner);
  switch (operation.command) {
    case "workspace_activity": return catalog.workspace_activity();
    case "ensure_creation": return catalog.ensure_creation(operation.operation_id, operation.input);
    case "variable_get": return read_agent_variable(owner, operation.key);
    case "lifecycle_evidence": return read_agent_session_lifecycle(owner);
    case "variable_mutate": return mutate_agent_variable(owner, operation.input);
    case "archive_plan": return new AgentArchivePlans(owner).read(operation.operation_id);
    case "archive_restore": return new AgentArchivePlans(owner).restore(operation.operation_id, operation.input);
    case "archive_prepare": {
      new AgentArchivePlans(owner).prepare(operation.input);
      return { operation_id: operation.input.operation_id };
    }
    case "archive_node": {
      new AgentArchivePlans(owner).commit(operation.input);
      return { operation_id: operation.input.operation_id, position: operation.input.position };
    }
    case "categories": return owner.read(database => database.prepare("SELECT DISTINCT type FROM sessions WHERE archived = ? ORDER BY type")
      .all(operation.archived ? 1 : 0).map(row => String(row.type)));
    case "first_prompt": return messages.first_prompt(operation.session_id);
    case "latest_agent": return messages.latest_agent(operation.session_id, operation.turn_id);
    case "message_stats": {
      const page = messages.page(operation.session_id, { limit: 1 });
      return { message_count: page.total, latest_message: page.items.at(-1) ?? null,
        storage_bytes: owner.storage_bytes };
    }
    case "pending_records": return owner.read(database => read_interactions(database, { ...operation, command: "pending_records" }));
    case "archived_records": return owner.read(database => database.prepare("SELECT * FROM sessions WHERE archived = 1").all());
    case "configure": return configuration.update(operation.input);
    case "checkpoint_guard": return configuration.checkpoint_guard(operation.session_id, operation.action_id);
    case "checkpoint_insert": return configuration.insert_checkpoint(operation.input);
    case "checkpoint": return configuration.checkpoint(operation.session_id, operation.namespace, operation.schema_version);
    case "metadata": return owner.read(database => {
      if (operation.addresses.length > 100) throw new Error("session_metadata_limit_invalid");
      const by_record = database.prepare("SELECT * FROM sessions WHERE session_id = ? AND type = ?");
      const by_id = database.prepare("SELECT * FROM sessions WHERE session_id = ?");
      return operation.addresses.map(address => (address.type === undefined
        ? by_id.get(address.session_id) : by_record.get(address.session_id, address.type)) ?? null);
    });
    case "list": return catalog.list(operation.input);
    case "matches_creation": return owner.read(database => Boolean(database.prepare(
      "SELECT 1 FROM session_creation_keys WHERE session_id = ? AND type = 'work' AND instr(creation_key, ?) = 1",
    ).get(operation.session_id, operation.prefix)));
    case "find": return catalog.find(operation.address);
    case "record": return catalog.by_session_id(operation.session_id);
    case "configuration": return catalog.configuration(operation.session_id);
    case "recoverable": return messages.recoverable(operation.session_id);
    case "context_usage": return read_session_context_usage(owner, operation.session_id);
    case "input_versions": return read_session_input_versions(owner, operation.session_id);
    case "text": return new AgentSessionText(owner).read(operation.session_id, operation.input);
    case "text_page": return new AgentSessionText(owner).page(operation.session_id, operation.input);
    case "messages": return messages.page(operation.session_id, operation.input);
    case "message": return messages.message(operation.session_id, operation.id);
    case "part": return messages.part(operation.session_id, operation.archived, operation.part_id, operation.message_id);
    case "part_message": return messages.part_message(operation.session_id, operation.id);
    case "input_message": return messages.input_message(operation.session_id, operation.id);
    case "has_attachment": return messages.has_attachment(operation.session_id, operation.file_path);
    case "receipt": return owner.receipt(operation.operation_id);
    case "create": return catalog.create(operation.operation_id, operation.input);
    case "finish_turn": return catalog.finish_turn(operation.operation_id, operation.session_id, operation.finished_at);
    case "archive": return catalog.archive(operation.operation_id, operation.address, operation.archived_at);
    case "remove": return catalog.remove(operation.operation_id, operation.address);
    case "append": return messages.append(operation.input);
    case "update": return messages.update(operation.input);
    case "truncate": return messages.truncate(operation.input);
    default: throw new Error("session_storage_command_invalid");
  }
}
