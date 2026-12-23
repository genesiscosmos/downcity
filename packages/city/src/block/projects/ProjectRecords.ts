/** 单次 Worker 调用的数据视图。沙箱只能提出一条变更，真实事务由宿主在用户确认后执行。 */
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { JsonValue } from "@downcity/type";
import type { StorageRecords } from "@downcity/type/workspace";
import type { BlockProject } from "./BlockProject.js";
import { object_schema, record_key, type Fixtures } from "./ProjectResources.js";

const row = z.strictObject({ revision: z.uuid(), value: z.json() });
const request = z.strictObject({ collection: z.string(), op: z.enum(["get", "put", "list"]), arg: z.json() });
const page = z.strictObject({ after: record_key.optional(), limit: z.int().min(1).max(50).default(20) });
type Checks = Parameters<NonNullable<StorageRecords["atomic_if"]>>[0];

/** 作用域仅能由真实授权绑定产生。模拟器与真实执行使用同一字段、键、分页和写集校验。 */
export class ProjectRecords {
  private readonly samples = new Map<string, Map<string, JsonValue>>();
  private readonly reads = new Map<string, Checks[number]>();
  private pending?: {
    /** 物理集合仅在事务提交时使用，不投影到 Worker。 */
    table: string;
    /** 已校验的用户可见差异。 */
    diff: {
      /** 逻辑集合。 */
      collection: string;
      /** 业务主键。 */
      key: string;
      /** null 表示创建。 */
      before: JsonValue;
      /** 准备提交的完整数据。 */
      after: JsonValue;
    };
  };
  private busy = false;
  private invalid = false;
  private sealed = false;
  constructor(private readonly resources: NonNullable<BlockProject["resources"]>,
    private readonly uses: readonly string[], fixtures: Fixtures, private readonly live?: {
      /** 当前安装与工作区的稳定前缀。 */
      scope: string;
      /** 真实宿主记录服务。 */
      storage: StorageRecords;
      /** 每次宿主访问时重新验证身份和授权。 */
      check(): Promise<void>;
    }) {
    for (const [name, items] of Object.entries(fixtures)) {
      const samples = new Map<string, JsonValue>();
      if (!Object.hasOwn(resources.records, name)) throw new Error("project_fixture_unknown");
      for (const item of items) {
        const { key, value } = this.parse(name, item);
        if (samples.has(key)) throw new Error("project_fixture_duplicate");
        samples.set(key, value);
      }
      this.samples.set(name, samples);
    }
  }

  private parse(name: string, data: JsonValue) {
    const spec = this.resources.records[name]!;
    const value = object_schema(spec.fields).parse(data);
    if (Buffer.byteLength(JSON.stringify(value)) > 4096) throw new Error("project_row_too_large");
    return { key: record_key.parse(value[spec.key]), value };
  }

  /** 同一动作按程序顺序读取。禁止未等待的并发请求改变已展示的计划。 */
  async run(input: unknown): Promise<JsonValue> {
    if (this.busy || this.sealed || this.invalid) {
      this.invalid = true;
      throw new Error("project_record_sequence");
    }
    this.busy = true;
    try {
      const { collection, op, arg } = request.parse(input);
      if (!this.uses.includes(`${collection}.${op}`) || !Object.hasOwn(this.resources.records, collection)) {
        throw new Error("project_record_denied");
      }
      await this.live?.check();
      const table = `${this.live?.scope}:${collection}`;
      const samples = this.samples.get(collection) ?? new Map<string, JsonValue>();
      if (op === "list") {
        const { after, limit } = page.parse(arg);
        const rows = this.live ? (await this.live.storage.list(table, after, limit + 1))
          .map(item => ({ key: item.key, value: row.parse(item.value).value }))
          : [...samples.keys()].sort().filter(key => !after || key > after).map(key => ({ key, value: samples.get(key)! }));
        return { items: rows.slice(0, limit).map(item => this.parse(collection, item.value).value),
          next: rows.length > limit ? rows[limit - 1]!.key : null };
      }
      if (op === "get") {
        const key = record_key.parse(arg);
        const id = JSON.stringify([table, key]);
        if (!this.reads.has(id)) {
          const expected = this.live ? await this.live.storage.get(table, key) : samples.has(key)
            ? { revision: randomUUID(), value: samples.get(key)! } : undefined;
          this.reads.set(id, { table, key, expected });
        }
        const record = this.reads.get(id)!.expected;
        return record === undefined ? null : this.parse(collection, row.parse(record).value).value;
      }
      const { key, value } = this.parse(collection, arg);
      const check = this.reads.get(JSON.stringify([table, key]));
      if (!check || this.pending) throw new Error("project_single_read_before_write_required");
      const before = check.expected === undefined ? null : row.parse(check.expected).value;
      this.pending = { table, diff: { collection, key, before, after: value } };
      return value;
    } catch (error) {
      this.invalid = true;
      throw error;
    } finally { this.busy = false; }
  }

  seal(write: boolean) {
    if (this.busy || this.invalid || write !== !!this.pending) throw new Error("project_invalid_plan");
    this.sealed = true;
    return this.pending?.diff;
  }

  async commit(catalog: Checks[number], operation_id: string, receipt: JsonValue) {
    const plan = this.pending;
    if (!this.live?.storage.atomic_if || !plan || !this.sealed || this.invalid) throw new Error("project_invalid_commit");
    const { table, diff } = plan;
    const receipts = `${this.live.scope}:$receipts`;
    const committed = await this.live.storage.atomic_if([catalog, ...this.reads.values(),
      { table: receipts, key: operation_id, expected: undefined }], [
      { table, mutation: { type: "set", key: diff.key, value: { revision: randomUUID(), value: diff.after } } },
      { table: receipts, mutation: { type: "insert", key: operation_id, value: receipt } },
    ]);
    if (!committed) throw new Error("project_conflict: refresh data and request approval again");
  }
}
