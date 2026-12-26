/**
 * Agent 私有规则与投递进度处于同一原子记录。内存、文件和数据库宿主共享校验与条件更新。
 * 用当前快照比较写入，冲突时拒绝旧实例继续领取，不把不明状态当作空库覆盖。
 */
import { isDeepStrictEqual } from "node:util";
import { parse as parse_toml, stringify as stringify_toml } from "smol-toml";
import type { JsonValue, StorageProvider } from "@downcity/type";
import type { HookRecord } from "../types/hooks/HookRuntime.js";
import { LocalStorageProvider } from "../workspace/storage/LocalStorageProvider.js";
import { z } from "zod";
import { subscription_bindings, subscription_source } from "./SubscriptionModule.js";
import { clock_source } from "../clock/Clock.js";

const identifier = z.string().trim().min(1).max(512);
/** 内置日历由时钟校验；其他来源的参数在绑定时按已发布的 Watch 声明校验。 */
const block_source = z.object({ watch: z.string().max(512).regex(/^[\w-]+\.[\w-]+$/u)
  .refine(name => !name.startsWith("clock.")) }).catchall(z.json());

export function is_clock(on: z.infer<typeof clock_source> | z.infer<typeof block_source>): on is z.infer<typeof clock_source> {
  return on.watch === "clock.at" || on.watch === "clock.daily";
}

const text_action = z.string().trim().min(1).max(32768);
/** 版本必须在审批前明确，持久化时不隐式查询最新版。 */
const action_target = z.strictObject({
  block: identifier, action: identifier, version: identifier, input: z.json().optional(),
});

export const hook_rule = z.strictObject({
  id: z.string().regex(/^[\w-][\w.-]{0,127}$/u),
  workspace_id: identifier,
  on: z.union([clock_source, block_source]),
  model_turns_per_hour: z.int().min(1).max(600).optional(),
  deadline: z.strictObject({
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u),
    action: z.string().trim().min(1).max(32768),
    messenger: z.strictObject({ account_id: identifier, chat_id: identifier, thread_id: identifier.optional() }).optional(),
  }).optional(),
  filter: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  attention: z.string().trim().min(1).max(8192).optional(),
  action: z.union([text_action, action_target, z.strictObject({ subscription: subscription_source, bindings: subscription_bindings.optional() }), z.strictObject({ id: identifier, version: identifier })]),
  paused: z.boolean().optional(),
}).refine(rule => !rule.attention || typeof rule.action === "string", "attention requires a text action")
  .refine(rule => !rule.deadline || (is_clock(rule.on) && rule.on.watch === "clock.daily" && rule.deadline.time > rule.on.time && !rule.attention),
    "deadline requires clock.daily, a later same-day time and no conditional attention")
  .refine(rule => !is_clock(rule.on) || Object.keys(rule.filter ?? {}).every(key =>
    (rule.on.watch === "clock.at" ? ["at"] : ["date", "time", "timezone", "weekday"]).includes(key)), "Unknown source field");

/** Chat 只发布用户能直接检查的绑定；底层宿主引用由 SDK 管理。 */
export const chat_hook_rule = hook_rule.safeExtend({ action: z.union([text_action, action_target]) });

const run_schema = z.strictObject({
  event_ref: z.string().optional(), snapshot: z.record(z.string(), z.json()).optional(),
  phase: z.enum(["start", "deadline"]).optional(), issue: identifier.optional(), delivery_id: identifier.optional(),
  occurrence: identifier, version: z.uuid(), occurred_at: z.int(), request_id: identifier,
  session_id: identifier.optional(), turn_id: identifier.optional(), error: identifier.optional(),
  status: z.enum(["pending", "running", "done", "failed", "filtered", "cancelled"]),
});
export const checkpoint = z.string().min(1).max(512);
export const hook_record = z.strictObject({ rule: hook_rule, version: z.uuid(), cursor: z.int().nonnegative().optional(), checkpoint: checkpoint.optional(),
  failures: z.int().nonnegative().optional(), resume_at: z.int().optional(), model_turns: z.array(z.int()).optional(),
  paused_reason: z.string().optional(), runs: z.array(run_schema) });
const records_schema = z.array(hook_record).refine(items => new Set(items.map(item => item.rule.id)).size === items.length);

/** 只导出规则本身。TOML 不支持 null，无法无损表示的输入单独编码，不能静默丢字段。 */
function document_text(rule: HookRecord["rule"]): string {
  // 数据库按键排序，文件输出也固定嵌套键顺序，重启后不把自有文件误认为手工草稿。
  const fields: Record<string, unknown> = JSON.parse(JSON.stringify(rule, (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value));
  for (const key of ["on", "action"]) {
    const value = fields[key];
    try {
      const text = stringify_toml({ [key]: value });
      if (isDeepStrictEqual(JSON.parse(JSON.stringify(parse_toml(text)[key])), value)) continue;
    } catch { /* 非 TOML 值保留原始 JSON。 */ }
    fields[`${key}_json`] = JSON.stringify(value);
    delete fields[key];
  }
  return "# Editable draft. Submit through hooks.save for review; editing does not activate it.\n" + stringify_toml(fields);
}

/** 记录是唯一生效依据；TOML 只投影已批准定义，手工修改是草稿，不能注册、改版或复活规则。 */
export class HookStore {
  private snapshot?: JsonValue;
  private readonly records;
  private readonly files;
  private readonly local: boolean;
  private readonly directory: string;
  private loaded = false;

  constructor(storage: StorageProvider, agent_id: string) {
    const path = ["agents", agent_id, "hooks"];
    const direct = storage.records?.(...path);
    // 仅记录宿主可以不提供文件系统；不得为远端数据库推断本机路径。
    if (direct) {
      this.records = direct;
      this.local = false;
      try {
        const scope = storage.open_scope(path);
        this.files = scope.files;
        this.directory = scope.root_path;
      } catch { this.files = undefined; this.directory = ""; }
    } else {
      const scope = storage.open_scope(path);
      this.files = scope.files;
      this.directory = scope.root_path;
      this.local = !scope.records && storage instanceof LocalStorageProvider;
      this.records = scope.records ?? (storage instanceof LocalStorageProvider ? storage.runtime_records(path) : undefined);
    }
  }

  private async read_file(): Promise<JsonValue | undefined> {
    const files = this.files!;
    const entry = (await files.read_directory(this.directory)).find(item => item.name === "rules.json");
    if (!entry) return undefined;
    if (!entry.is_file) throw new Error("hook_store_invalid_file");
    return JSON.parse((await files.read_file("rules.json")).toString("utf8"));
  }

  /** 仅本地旧文件后端升级时导入一次；数据库空数组是有效墓碑，不能由旧文件覆盖。 */
  private async read_authority(): Promise<JsonValue | undefined> {
    if (!this.records) return this.read_file();
    const stored = await this.records.get("hooks", "rules");
    if (stored !== undefined || !this.local) return stored;
    return this.files!.with_file_lock("rules.lock", async () => {
      const current = await this.records!.get("hooks", "rules");
      if (current !== undefined) return current;
      const legacy = await this.read_file();
      const initial = legacy === undefined ? [] : legacy;
      records_schema.parse(initial);
      if (!await this.records!.compare_exchange("hooks", "rules", undefined, initial)) throw new Error("hook_store_changed");
      return initial;
    });
  }

  async load(): Promise<HookRecord[]> {
    this.loaded = false;
    const stored = await this.read_authority();
    const items = records_schema.parse(stored === undefined ? [] : stored);
    this.snapshot = stored;
    this.loaded = true;
    // 保留历史迁移：只规范化已批准的旧引用，不读取文件中的版本或输入。
    let changed = false;
    for (const { rule } of items) {
      const ref = rule.action;
      if (typeof ref === "object" && "id" in ref && ref.id.startsWith("gen_")) {
        rule.action = { block: ref.id, action: "run", version: ref.version };
        changed = true;
      }
    }
    if (changed) await this.commit(items);
    if (items.length) await this.project([], items);
    return items;
  }

  async commit(items: readonly HookRecord[]): Promise<void> {
    if (!this.loaded) throw new Error("hook_store_not_loaded");
    const previous = records_schema.parse(this.snapshot ?? []);
    const parsed = records_schema.parse(JSON.parse(JSON.stringify(items)));
    const next = JSON.parse(JSON.stringify(parsed)) as JsonValue;
    if (this.records) {
      if (!await this.records.compare_exchange("hooks", "rules", this.snapshot, next)) throw new Error("hook_store_changed");
    } else {
      await this.files!.with_file_lock("rules.lock", async () => {
        if (!isDeepStrictEqual(this.snapshot, await this.read_file())) throw new Error("hook_store_changed");
        await this.files!.write_file_atomically("rules.json", JSON.stringify(next));
      });
    }
    this.snapshot = next;
    await this.project(previous, parsed);
  }

  /** 先完成权威提交，再按差异更新投影。运行进度不碰定义，冲突或外部草稿不覆盖。 */
  private async project(previous: HookRecord[], current: HookRecord[]): Promise<void> {
    const files = this.files;
    if (!files) return;
    const before = new Map(previous.map(item => [item.rule.id, item.rule]));
    const after = new Map(current.map(item => [item.rule.id, item.rule]));
    const changed = [...new Set([...before.keys(), ...after.keys()])].filter(id => !isDeepStrictEqual(before.get(id), after.get(id)));
    if (!changed.length) return;
    try {
      await files.with_file_lock("definitions.lock", async () => {
        const live = this.records ? await this.records.get("hooks", "rules") : await this.read_file();
        if (!isDeepStrictEqual(live, this.snapshot)) return;
        const entries = await files.read_directory(this.directory);
        for (const id of changed) {
          const name = `${id}.toml`;
          const entry = entries.find(item => item.name === name);
          const old = before.get(id);
          const rule = after.get(id);
          const text = rule && document_text(rule);
          if (entry) {
            if (!entry.is_file) continue;
            const bytes = files.read_file_bounded ? await files.read_file_bounded(name, 1024 * 1024) : await files.read_file(name);
            const existing = bytes.toString("utf8");
            if (existing === text) continue;
            if (!old || existing !== document_text(old)) {
              console.warn(`[Hook] ${name}: draft retained; only the approved record is active`);
              continue;
            }
          } else if (await files.path_exists(name)) continue;
          if (text !== undefined) await files.write_file_atomically(name, text);
          else if (entry) await files.remove_path(name);
        }
      });
    } catch {
      // 权威事务已经提交，不把投影失败误报为保存失败，避免重试造成重复执行。
      console.warn("[Hook] Definition projection unavailable; approved records retained");
    }
  }
}
