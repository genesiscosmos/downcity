/**
 * 每个 City 一份隔离 Power 目录。草稿与生效版本分离，管理变更串行，执行不持有管理锁。
 * 只注册宿主实现的 run 入口；源码永远不是 Node 模块，不持有创建者的 Session 或能力引用。
 */
import type { SessionProgramRef, SessionProgramResult, StorageProvider } from "@downcity/type";
import type { CityPowers } from "../city/types/CityPower.js";
import type { CityProgramContext } from "../city/types/City.js";
import type { PowerDefinition, PowerJsonValue } from "../power/index.js";
import { run_input, schema, source_version, type BindRead, type GeneratedCatalog, type GeneratedSource } from "../types/generated/GeneratedPower.js";
import { GeneratedStore } from "./GeneratedStore.js";
import { GeneratedEngine } from "./GeneratedEngine.js";

/** 只允许显式声明为只读且无需审批的 Action；生成程序永远不能递归调用生成程序。 */
export function assert_readable(power: PowerDefinition | null, action: string): void {
  const item = power?.actions && Object.hasOwn(power.actions, action) ? power.actions[action] : undefined;
  if (!item || item.access !== "read" || item.approval || power?.name.startsWith("gen_")) {
    throw new Error(`generated_read_denied: ${power?.name ?? "missing"}.${action}`);
  }
}

export class GeneratedPowers {
  private readonly store: GeneratedStore;
  private readonly engine = new GeneratedEngine();
  private readonly installed = new Map<string, PowerDefinition>();
  private catalog: GeneratedCatalog = { versions: [], active: {} };
  private chain: Promise<void>;
  private closed = false;
  private broken = false;
  readonly ready: Promise<void>;

  constructor(storage: StorageProvider, private readonly powers: CityPowers, private readonly bind: BindRead,
    /** 只传递固定版本引用的归属和标识；不读取运行结果或事件内容。 */
    readonly dependents: (id: string, version: string, agent: string, workspace: string) => Promise<{
      /** 当前主体、当前项目可以直接管理的规则。 */
      hooks: string[];
      /** 其他已装载主体或项目的引用数，不泄露其规则名。 */
      other_count: number;
    }>) {
    this.store = new GeneratedStore(storage);
    this.ready = this.restore().catch(() => { this.broken = true; });
    this.chain = this.ready;
  }

  private async restore(): Promise<void> {
    this.catalog = await this.store.load();
    for (const id of Object.keys(this.catalog.active)) {
      if (this.closed) return;
      // 与宿主同名时不接管该名称；目录保留不可用状态供管理者查看和停用。
      try { await this.install(id); } catch { continue; }
    }
  }

  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.chain.then(() => {
      if (this.closed || this.broken) throw new Error("generated_catalog_unavailable");
      return operation();
    });
    this.chain = result.then(() => undefined, () => undefined);
    return result;
  }

  private check_reads(source: GeneratedSource): void {
    for (const read of source.reads) assert_readable(this.powers.get(read.power), read.action);
  }

  private resolve(ref: SessionProgramRef): GeneratedSource {
    const power = this.installed.get(ref.id);
    const entry = this.catalog.versions.find(item => item.version === ref.version && item.source.id === ref.id);
    if (this.closed || this.broken || !entry || !power || this.powers.get(ref.id) !== power || this.catalog.active[ref.id] !== ref.version) {
      throw new Error("generated_version_unavailable");
    }
    this.check_reads(entry.source);
    return entry.source;
  }

  available(ref: SessionProgramRef): boolean {
    try { this.resolve(ref); return true; } catch { return false; }
  }

  /** 与任何普通 Action 一样经 Registry 领取调用，强制由实际调用者绑定只读端口。 */
  private async install(id: string): Promise<void> {
    const current = this.powers.get(id);
    if (current && current === this.installed.get(id)) return;
    if (current) throw new Error("generated_name_conflict");
    const power: PowerDefinition = {
      name: id, title: id, description: "City shared program. Requires an ordinary Work Session and the exact active version.",
      actions: { run: {
        access: "read", returns: "Program result: done and value, or ask with fixed instruction and data.", input_schema: schema(run_input), timeout_ms: 20000,
        description: "Run with {version, data}. Use agent powers.list for the active version and description. Returns done or ask as data.",
        execute: async ({ context, input }) => {
          const { version, data } = run_input.parse(input);
          const ref = { id, version };
          const source = this.resolve(ref);
          const read = await this.bind(context);
          this.resolve(ref);
          const output = await this.engine.run(source, data, (request, signal) => {
            this.resolve(ref);
            return read(request, signal);
          }, context.call.abort_signal);
          this.resolve(ref);
          return { success: true, data: output };
        },
      } },
    };
    await this.powers.add(power);
    this.installed.set(id, power);
  }

  /** Session.execute 和持续规则通过同一入口运行；只有 Session 才能消费 ask。 */
  async execute(ref: SessionProgramRef, data: PowerJsonValue, context: CityProgramContext): Promise<SessionProgramResult> {
    await this.ready;
    this.resolve(ref);
    const result = await context.run_action(ref.id, "run", { version: ref.version, data });
    this.resolve(ref);
    if (!result.success || !result.data) throw new Error(result.error ?? "generated_execution_failed");
    return result.data as SessionProgramResult;
  }

  list(id: string | undefined, version: string | undefined, offset: number, manage: boolean) {
    return this.serial(async () => {
      const rows = this.catalog.versions.filter(item => (!id || item.source.id === id) && (!version || version === item.version)
        && (manage || this.catalog.active[item.source.id] === item.version)).reverse();
      const entries = rows.slice(offset, offset + 10).map(item => {
        const { id, reads, description } = item.source;
        const active = this.catalog.active[id] ?? null;
        return { id, description, reads, version: item.version, active_version: active,
          available: this.available({ id, version: item.version }),
          ...(manage && version ? { source: item.source, author: item.author } : {}) };
      });
      return structuredClone({ entries, next_offset: offset + 10 < rows.length ? offset + 10 : null });
    });
  }

  /** 样例只查调用者传入的替身，不允许在预览时实际查询业务数据。 */
  async preview(source: GeneratedSource, data: PowerJsonValue, samples: Record<string, PowerJsonValue>, author: string,
    signal: AbortSignal, check: () => void) {
    this.check_reads(source);
    const output = await this.engine.run(source, data, async request => {
      const key = `${request.power}.${request.action}`;
      if (!Object.hasOwn(samples, key)) throw new Error(`generated_sample_missing: ${key}`);
      return samples[key]!;
    }, signal);
    const version = source_version(source);
    return this.serial(async () => {
      check();
      if (!this.catalog.versions.some(item => item.version === version)) {
        const next = { ...this.catalog, versions: [...this.catalog.versions, { version, source, author }] };
        await this.store.save(next);
        this.catalog = next;
      }
      return { id: source.id, version, output, active_version: this.catalog.active[source.id] ?? null };
    });
  }

  /** 先准备不可调用的入口，再条件提交生效指针。更新复用同一入口，旧引用只会失败。 */
  activate(source: GeneratedSource, expected: string | null, check: () => void) {
    return this.serial(async () => {
      check();
      const { id } = source;
      const version = source_version(source);
      if ((this.catalog.active[id] ?? null) !== expected) throw new Error("generated_version_conflict");
      if (!this.catalog.versions.some(item => item.version === version)) throw new Error("generated_preview_required");
      this.check_reads(source);
      const existing = this.powers.get(id);
      await this.install(id);
      try {
        check();
        this.check_reads(source);
        const next = { ...this.catalog, active: { ...this.catalog.active, [id]: version } };
        await this.store.save(next);
        this.catalog = next;
        return { id, version };
      } catch (error) {
        if (!existing) await this.uninstall(id);
        throw error;
      }
    });
  }

  private async uninstall(id: string): Promise<void> {
    if (this.installed.has(id) && this.powers.get(id) === this.installed.get(id)) await this.powers.remove(id);
    this.installed.delete(id);
  }

  disable(id: string, expected: string, check: () => void) {
    return this.serial(async () => {
      check();
      if (this.catalog.active[id] !== expected) throw new Error("generated_version_conflict");
      const active = { ...this.catalog.active };
      delete active[id];
      const next = { ...this.catalog, active };
      await this.store.save(next);
      this.catalog = next;
      await this.uninstall(id);
      return { id, disabled: true };
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    this.engine.close();
    await this.chain;
  }
}
