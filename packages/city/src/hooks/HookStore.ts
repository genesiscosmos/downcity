/**
 * Agent 私有规则与投递进度处于同一原子记录。内存、文件和数据库宿主共享校验与条件更新。
 * 用当前快照比较写入，冲突时拒绝旧实例继续领取，不把不明状态当作空库覆盖。
 */
import { isDeepStrictEqual } from "node:util";
import type { JsonValue, StorageProvider } from "@downcity/type";
import { z } from "zod";
import { clock_source } from "../clock/Clock.js";

const identifier = z.string().trim().min(1).max(512);
/** 内置日历由时钟校验；其他来源的参数在绑定时按已发布的 Watch 声明校验。 */
const power_source = z.object({ watch: z.string().max(512).regex(/^[\w-]+\.[\w-]+$/u)
  .refine(name => !name.startsWith("clock.")) }).catchall(z.json());

export function is_clock(on: z.infer<typeof clock_source> | z.infer<typeof power_source>): on is z.infer<typeof clock_source> {
  return on.watch === "clock.at" || on.watch === "clock.daily";
}

const text_action = z.string().trim().min(1).max(32768);
/** 版本必须在审批前明确，持久化时不隐式查询最新版。 */
const action_target = z.strictObject({
  power: identifier, action: identifier, version: identifier, input: z.json().optional(),
});

export const hook_rule = z.strictObject({
  id: z.string().regex(/^[\w-][\w.-]{0,127}$/u),
  workspace_id: identifier,
  on: z.union([clock_source, power_source]),
  model_turns_per_hour: z.int().min(1).max(600).optional(),
  deadline: z.strictObject({
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u),
    action: z.string().trim().min(1).max(32768),
    messenger: z.strictObject({ account_id: identifier, chat_id: identifier, thread_id: identifier.optional() }).optional(),
  }).optional(),
  filter: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  attention: z.string().trim().min(1).max(8192).optional(),
  action: z.union([text_action, action_target, z.strictObject({ id: identifier, version: identifier })]),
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
export const hook_record = z.strictObject({ rule: hook_rule, version: z.uuid(), cursor: z.int().nonnegative().optional(),
  failures: z.int().nonnegative().optional(), resume_at: z.int().optional(), model_turns: z.array(z.int()).optional(),
  paused_reason: z.string().optional(), runs: z.array(run_schema) });
const records_schema = z.array(hook_record).refine(items => new Set(items.map(item => item.rule.id)).size === items.length);

/** 每个已绑定主体只打开自己的存储域；未配置记录后端时使用同一私有目录下的文件锁。 */
export class HookStore {
  private snapshot?: JsonValue;
  private readonly records;
  private readonly files;

  constructor(storage: StorageProvider, agent_id: string) {
    const path = ["agents", agent_id, "hooks"];
    const scope = storage.records ? undefined : storage.open_scope(path);
    this.records = storage.records?.(...path) ?? scope?.records;
    this.files = scope?.files;
  }

  private async read_file(): Promise<JsonValue | undefined> {
    if (!await this.files!.path_exists("rules.json")) return undefined;
    return JSON.parse((await this.files!.read_file("rules.json")).toString("utf8"));
  }

  async load() {
    this.snapshot = this.records ? await this.records.get("hooks", "rules") : await this.read_file();
    const items = records_schema.parse(this.snapshot === undefined ? [] : this.snapshot);
    // 只规范化已批准的旧引用，保留规则版本和执行记录。
    let changed = false;
    for (const { rule } of items) {
      const ref = rule.action;
      if (typeof ref === "object" && "id" in ref && ref.id.startsWith("gen_")) {
        rule.action = { power: ref.id, action: "run", version: ref.version };
        changed = true;
      }
    }
    if (changed) await this.commit(items);
    return items;
  }

  async commit(items: readonly z.infer<typeof hook_record>[]): Promise<void> {
    const next = JSON.parse(JSON.stringify(items)) as JsonValue;
    if (this.records) {
      if (!await this.records.compare_exchange("hooks", "rules", this.snapshot, next)) throw new Error("hook_store_changed");
    } else {
      await this.files!.with_file_lock("rules.lock", async () => {
        if (!isDeepStrictEqual(this.snapshot, await this.read_file())) throw new Error("hook_store_changed");
        await this.files!.write_file_atomically("rules.json", JSON.stringify(next));
      });
    }
    this.snapshot = next;
  }
}
