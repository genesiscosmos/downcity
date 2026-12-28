/** 本地明文设置仓储。 */

import { is_model_reference, same_model, type ModelReference, read_model_overrides, type ModelOverrides, read_context_window, type ContextWindowPolicy } from "@downcity/type";
import type { LocalDatabase } from "@/local/database/LocalDatabase.js";

const recent_key = 'desktop.recent-successful-models';

/** 仅保留模型身份字段，避免把提供方附带的元数据写入历史。 */
function identity(model: ModelReference): ModelReference {
  return 'client' in model ? { client: model.client, id: model.id } : { downtown: model.downtown, id: model.id };
}

/** 管理平台级 JSON 键值配置。 */
export class LocalSettingRepository {
  /** 仅保存 City 默认选择，不写入继承者的定义。 */
  get models(): ModelOverrides { return read_model_overrides(this.get('city.models') ?? {}); }
  set models(value: ModelOverrides) { this.set('city.models', read_model_overrides(value)); }
  /** 仅供本机 Desktop 首次建立偏好文件，不接受调用者提供的设置键。 */
  async desktop_seed() {
    const settings = this.get<Record<string, unknown>>('desktop.settings');
    const version = this.get<unknown>('desktop.pending_update_version');
    return { settings, pending_version: typeof version === 'string' ? version : null };
  }

  constructor(private readonly database: LocalDatabase) {}

  /** 当前数据根的默认窗口，由 Desktop 和 CLI 在 City 启动时恢复。 */
  get context_window(): ContextWindowPolicy | undefined {
    return read_context_window(this.get("city.context_window") ?? undefined);
  }

  /** 清除后回到模型默认容量，不写入下级策略。 */
  set context_window(value: ContextWindowPolicy | undefined) {
    if (value === undefined) this.remove("city.context_window");
    else this.set("city.context_window", read_context_window(value));
  }

  /** 最近五个正常结束的模型流，按来源和模型去重。 */
  private recent(): ModelReference[] {
    const value = this.get<unknown>(recent_key);
    return Array.isArray(value) ? value.filter(is_model_reference).slice(0, 5).map(identity) : [];
  }

  /** 只向本机客户端提供可序列化引用。 */
  async recent_models(): Promise<ModelReference[]> { return this.recent(); }

  /** 同步更新，避免并发完成的流互相覆盖。 */
  record_model_success(model: ModelReference): void {
    const recent = this.recent();
    if (recent[0] && same_model(recent[0], model)) return;
    this.set(recent_key, [identity(model), ...recent.filter(item => !same_model(item, model)).slice(0, 4)]);
  }

  /** 读取一个结构化设置。 */
  get<T>(key_input: string): T | null {
    const key = require_key(key_input);
    const row = this.database.prepare(`
      SELECT value_json FROM platform_settings WHERE key = ? LIMIT 1;
    `).get(key) as { value_json?: string } | undefined;
    if (!row?.value_json) return null;
    return JSON.parse(row.value_json) as T;
  }

  /** 写入一个结构化设置。 */
  set(key_input: string, value: unknown): void {
    const key = require_key(key_input);
    const current_time = new Date().toISOString();
    this.database.prepare(`
      INSERT INTO platform_settings (key, value_json, created_at, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        value_json = excluded.value_json,
        updated_at = excluded.updated_at;
    `).run(
      key,
      JSON.stringify(value ?? null),
      current_time,
      current_time,
    );
  }

  /** 删除一个设置。 */
  remove(key_input: string): void {
    this.database.prepare(
      "DELETE FROM platform_settings WHERE key = ?;",
    ).run(require_key(key_input));
  }
}

/** 校验设置键。 */
function require_key(value: string): string {
  const key = String(value || "").trim();
  if (!key) throw new Error("setting key is required");
  return key;
}
