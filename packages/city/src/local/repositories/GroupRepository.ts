/** 本地 Group 定义仓储；只管理配置，不创建 Agent 或运行时 Group。 */
import { format_model_source, parse_model_source, read_model_set, is_model_reference, same_model, type ModelReference } from "@downcity/type";
import type { LocalDatabase } from "@/local/database/LocalDatabase.js";
import type { LocalGroupConfig } from "@/local/types/LocalConfig.js";

interface GroupRow {
  /** Group 稳定 ID。 */
  group_id: string;
  /** 明文 JSON 配置。 */
  config_json: string;
  /** 创建时间。 */
  created_at: string;
  /** 更新时间。 */
  updated_at: string;
}

/** 管理 Desktop Group 的持久化定义。 */
export class GroupRepository {
  constructor(private readonly database: LocalDatabase) {}

  /** 创建一个 Group 定义；重复 ID 直接失败。 */
  create(input: {
    /** Group 稳定 ID。 */
    group_id: string;
    /** 显式选模时确认的非秘密来源；不从当前登录推断。 */
    binding_id?: string;
    /** Group 展示名称。 */
    name?: string;
    /** 群决策模型；省略继承，null 禁用。 */
    model?: LocalGroupConfig['model'];
    /** Group 协作目标。 */
    instruction?: string;
    /** Group 成员 Agent ID。 */
    member_agent_ids: readonly string[];
  }): LocalGroupConfig {
    const group_id = normalize_group_id(input.group_id);
    if (this.get(group_id)) throw new Error(`Group already exists: ${group_id}`);
    const member_agent_ids = normalize_member_agent_ids(input.member_agent_ids);
    if (member_agent_ids.length === 0) throw new Error("Group requires at least one member Agent");
    const model = normalize_model(input.model);
    const current_time = new Date().toISOString();
    const config: LocalGroupConfig = {
      group_id,
      name: String(input.name || group_id).trim() || group_id,
      model,
      binding_id: model ? input.binding_id : undefined,
      instruction: String(input.instruction || "").trim(),
      member_agent_ids,
      created_at: current_time,
      updated_at: current_time,
    };
    this.save_definition(config, false);
    return config;
  }

  /** 列出全部 Group 定义。 */
  list(): LocalGroupConfig[] {
    const rows = this.database.prepare("SELECT group_id, config_json, created_at, updated_at FROM groups ORDER BY group_id ASC;").all() as unknown as GroupRow[];
    return rows.map((row) => this.decode(row));
  }

  /** 按 ID读取 Group 定义。 */
  get(group_id_input: string): LocalGroupConfig | null {
    const group_id = normalize_group_id(group_id_input);
    const row = this.database.prepare("SELECT group_id, config_json, created_at, updated_at FROM groups WHERE group_id = ? LIMIT 1;").get(group_id) as GroupRow | undefined;
    return row ? this.decode(row) : null;
  }

  /** 更新 Group 定义；Group ID 不可修改。 */
  update(group_id_input: string, input: {
    /** 本次明确选模确认的来源；不提供时仅同模型保留已有来源。 */
    binding_id?: string;
    /** Group 展示名称。 */
    name?: string;
    /** 省略保留，传 undefined 恢复继承，null 禁用。 */
    model?: LocalGroupConfig['model'];
    /** Group 协作目标。 */
    instruction?: string;
    /** Group 成员 Agent ID。 */
    member_agent_ids: readonly string[];
  }): LocalGroupConfig {
    const current = this.get(group_id_input);
    if (!current) throw new Error(`Group not found: ${group_id_input}`);
    const member_agent_ids = normalize_member_agent_ids(input.member_agent_ids);
    if (member_agent_ids.length === 0) throw new Error("Group requires at least one member Agent");
    const model = Object.hasOwn(input, "model") ? normalize_model(input.model) : current.model;
    const config: LocalGroupConfig = {
      ...current,
      name: String(input.name || current.group_id).trim() || current.group_id,
      model,
      binding_id: model ? input.binding_id ?? (same_model(model, current.model) ? current.binding_id : undefined) : undefined,
      instruction: String(input.instruction || "").trim(),
      member_agent_ids,
      updated_at: new Date().toISOString(),
    };
    this.save_definition(config, true);
    return config;
  }

  /** 删除 Group 定义。 */
  remove(group_id_input: string): boolean {
    return this.database.prepare("DELETE FROM groups WHERE group_id = ?;").run(normalize_group_id(group_id_input)).changes > 0;
  }

  /** 配置与成员关系同一事务发布，数据库外键拒绝未登记成员。 */
  private save_definition(config: LocalGroupConfig, replacing: boolean): void {
    const { member_agent_ids, ...definition } = config;
    this.database.transaction(() => {
      this.write(definition);
      this.database.prepare("DELETE FROM group_members WHERE group_id = ?").run(config.group_id);
      const insert = this.database.prepare("INSERT INTO group_members (group_id, agent_id, position) VALUES (?, ?, ?)");
      member_agent_ids.forEach((agent_id, position) => insert.run(config.group_id, agent_id, position));
      if (replacing) this.database.prepare("DELETE FROM group_import_members WHERE group_id = ?").run(config.group_id);
    });
  }

  private write(config: Omit<LocalGroupConfig, "member_agent_ids">): void {
    const { model, binding_id, ...fields } = config;
    const models = { decision: model ? { source: format_model_source(model), binding_id } : model };
    this.database.prepare(`
      INSERT INTO groups (group_id, config_json, created_at, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(group_id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at;
    `).run(config.group_id, JSON.stringify({ ...fields, models }), config.created_at, config.updated_at);
  }

  private decode(row: GroupRow): LocalGroupConfig {
    const raw = JSON.parse(row.config_json) as Partial<LocalGroupConfig> & { /** 持久化的群调度选择。 */ models?: unknown };
    if (raw.models !== undefined) {
      const { decision } = read_model_set(raw.models);
      raw.model = decision ? parse_model_source(decision.source) : decision;
      raw.binding_id = decision?.binding_id;
    }
    return {
      group_id: row.group_id,
      name: String(raw.name || row.group_id).trim() || row.group_id,
      model: normalize_model(raw.model),
      binding_id: is_model_reference(raw.model) && typeof raw.binding_id === "string" && raw.binding_id ? raw.binding_id : undefined,
      instruction: String(raw.instruction || ""),
      member_agent_ids: this.database.prepare("SELECT agent_id FROM group_members WHERE group_id = ? ORDER BY position, agent_id").all(row.group_id).map(member => String(member.agent_id)),
      created_at: String(raw.created_at || row.created_at),
      updated_at: String(raw.updated_at || row.updated_at),
    };
  }
}

/** 规范化 Group ID。 */
export function normalize_group_id(input: string): string {
  const group_id = String(input || "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]*$/u.test(group_id)) throw new Error(`Invalid group_id: ${input}`);
  return group_id;
}

function normalize_member_agent_ids(input: readonly string[]): string[] {
  return [...new Set((input || []).map((agent_id) => String(agent_id || "").trim()).filter(Boolean))];
}

/** 允许未选模型；拒绝格式不合法的显式选择。 */
function normalize_model(input: unknown): ModelReference | null | undefined {
  if (input === undefined || input === null) return input;
  if (!is_model_reference(input)) throw new Error("Group requires a structured model reference");
  return { ...input };
}
