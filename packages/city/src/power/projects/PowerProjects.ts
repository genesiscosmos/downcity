/**
 * 每个 City 一份隔离 Power 目录。草稿与生效版本分离，管理变更串行，执行不持有管理锁。
 * 工程编译为标准 PowerDefinition。只在隔离执行器内执行源码，调用身份由当前 Session 绑定。
 */
import type { SessionProgramRef, SessionProgramResult, StorageProvider } from "@downcity/type";
import type { CityPowers } from "../../city/types/CityPower.js";
import { power_origin, set_power_origin } from "../PowerOrigin.js";
import { bind_session_adapter } from "../PowerTarget.js";
import type { PowerDefinition, PowerJsonValue } from "../index.js";
import { compile_worker_module } from "../WorkerModule.js";
import { project_name, project_version, project_schema, run_input, schema,
  type BindRead, type PowerProject, type ProjectCatalog, type Revision } from "./PowerProject.js";
import { ProjectStore } from "./ProjectStore.js";
import { WorkerRuntime } from "./WorkerRuntime.js";

/** 只允许显式声明为只读且无需审批的 Action；生成程序永远不能递归调用生成程序。 */
export function assert_readable(power: PowerDefinition | null, action: string): void {
  const item = power?.actions && Object.hasOwn(power.actions, action) ? power.actions[action] : undefined;
  if (!item || item.access !== "read" || item.approval || !power || power_origin(power).execution !== "host") {
    throw new Error(`generated_read_denied: ${power?.name ?? "missing"}.${action}`);
  }
}

export class PowerProjects {
  private readonly store: ProjectStore;
  private readonly engine = new WorkerRuntime();
  private readonly installed = new Map<string, PowerDefinition>();
  private catalog: ProjectCatalog = { versions: [], active: {}, disabled: {} };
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
    this.store = new ProjectStore(storage);
    this.ready = this.restore().catch(() => { this.broken = true; });
    this.chain = this.ready;
  }

  private async restore(): Promise<void> {
    this.catalog = await this.store.load();
    for (const id of Object.keys(this.catalog.active)) {
      if (this.closed) return;
      // 与宿主同名时不接管该名称；目录保留不可用状态供管理者查看和停用。
      try {
        const power = this.definition(this.revision(id, this.catalog.active[id]!));
        await this.powers.add(power);
        this.installed.set(id, power);
      } catch { continue; }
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

  private check_reads(source: Pick<PowerProject, "reads">): void {
    for (const read of source.reads) assert_readable(this.powers.get(read.power), read.action);
  }

  private revision(id: string, version: string): Revision {
    const entry = this.catalog.versions.find(item => item.version === version && project_name(item) === id);
    if (!entry) throw new Error("project_preview_required");
    return entry;
  }

  private check_active(id: string, version: string): void {
    const power = this.installed.get(id);
    if (this.closed || this.broken || !power || this.powers.get(id) !== power || this.catalog.active[id] !== version) {
      throw new Error("project_version_unavailable");
    }
    const entry = this.revision(id, version);
    this.check_reads("project" in entry ? entry.project : entry.source);
  }

  private available(id: string, version: string): boolean {
    try { this.check_active(id, version); return true; } catch { return false; }
  }

  /** 所有 Action 都经同一 Registry，声明由静态编译器读取，真实调用才绑定读取端口。 */
  private definition(entry: Revision): PowerDefinition {
    const id = project_name(entry);
    const { version } = entry;
    const project = "project" in entry ? entry.project : undefined;
    const module = project && compile_worker_module(project.files);
    const actions: NonNullable<PowerDefinition["actions"]> = Object.create(null);
    const power: PowerDefinition = {
      name: id, title: module?.title ?? id, description: module?.description ?? id, actions,
    };
    for (const { name, description } of module?.actions ?? [{ name: "run", description: "Run an approved historical version." }]) {
      actions[name] = {
        access: "read", description, timeout_ms: 20000,
        ...(!project ? { input_schema: schema(run_input) } : {}),
        execute: async ({ context, input }) => {
          const check = () => {
            if (this.installed.get(id) !== power) throw new Error("power_instance_changed");
            this.check_active(id, version);
          };
          check();
          const port = await this.bind(context);
          check();
          const read: typeof port = (request, signal) => { check(); return port(request, signal); };
          const signal = context.call.abort_signal;
          if ("project" in entry) {
            const result = await this.engine.action(entry.project, module!.body, name, input, read, signal);
            check();
            return result;
          }
          const legacy = run_input.parse(input);
          if (legacy.version !== version) throw new Error("project_version_unavailable");
          const data = await this.engine.legacy(entry.source, legacy.data, read, signal);
          check();
          return { success: true, data };
        },
      };
    }
    set_power_origin(power, { source: "project", execution: "worker", version });
    bind_session_adapter(power, {
      available: requested => requested === version && this.available(id, version),
      ...(!project ? { payload: (version: string, data: PowerJsonValue) => ({ version, data }) } : {}),
      result: (action, output) => {
        if (!project) return output.data as SessionProgramResult;
        if (!output.handoff) return { kind: "done", value: output.data ?? null };
        const instruction = project.instructions?.[action];
        if (!instruction) throw new Error("project_instruction_required");
        return { kind: "ask", instruction, data: output.data ?? null };
      },
    });
    return power;
  }

  /** 仅解析既有 Session 中的历史请求，停用后不可回退至同名宿主程序。 */
  legacy_target(ref: SessionProgramRef) {
    if (!ref.id.startsWith("gen_")) return null;
    this.check_active(ref.id, ref.version);
    if (!("source" in this.revision(ref.id, ref.version))) throw new Error("project_version_unavailable");
    return { power: ref.id, action: "run", version: ref.version };
  }

  /** 本机目录扫描不能把已安装或停用的 Worker 工程作为新的宿主模块装载。 */
  owns_directory(id: string): Promise<boolean> {
    return this.serial(async () => Object.hasOwn(this.catalog.active, id) || Object.hasOwn(this.catalog.disabled, id));
  }

  list(id: string | undefined, version: string | undefined, offset: number, manage: boolean) {
    return this.serial(async () => {
      const rows = this.catalog.versions.filter(item => (!id || project_name(item) === id) && (!version || version === item.version)
        && (manage || this.catalog.active[project_name(item)] === item.version)).reverse();
      const entries = rows.slice(offset, offset + 10).map(item => {
        const id = project_name(item);
        return { id, version: item.version, active_version: this.catalog.active[id] ?? null,
          disabled_version: this.catalog.disabled[id] ?? null, available: this.available(id, item.version),
          ...(manage && version ? item : {}) };
      });
      return structuredClone({ entries, next_offset: offset + 10 < rows.length ? offset + 10 : null });
    });
  }

  /** 每个导出的 Action 都必须提供一个样例；预览只能使用替身。 */
  async preview(input: PowerProject, inputs: Record<string, PowerJsonValue>, samples: Record<string, PowerJsonValue>,
    author: string, signal: AbortSignal, check: () => void) {
    const project = project_schema.parse(input);
    this.check_reads(project);
    const { body, actions } = compile_worker_module(project.files);
    const names = actions.map(item => item.name);
    if (Object.keys(inputs).length !== names.length || names.some(name => !Object.hasOwn(inputs, name))
      || Object.keys(project.instructions ?? {}).some(name => !names.includes(name))) throw new Error("project_action_mismatch");
    const outputs: Record<string, PowerJsonValue> = Object.create(null);
    for (const name of names) {
      check();
      const output = await this.engine.action(project, body, name, inputs[name]!, async request => {
        const key = `${request.power}.${request.action}`;
        if (!Object.hasOwn(samples, key)) throw new Error(`project_sample_missing: ${key}`);
        return samples[key]!;
      }, signal);
      if (!output.success) throw new Error(`project_preview_failed: ${name}`);
      outputs[name] = output;
    }
    const version = project_version(project);
    return this.serial(async () => {
      check();
      signal.throwIfAborted();
      if (!this.catalog.versions.some(item => item.version === version)) {
        const next = { ...this.catalog, versions: [...this.catalog.versions, { version, project, author }] };
        await this.store.save(next);
        this.catalog = next;
      }
      return { power: project.name, version, actions: names, outputs, active_version: this.catalog.active[project.name] ?? null };
    });
  }

  /** 安装与更新必须重交完整源码；启用仅接受原先停用的同一版本。 */
  install(project: PowerProject, check: () => void) {
    return this.publish(project.name, project_version(project), null, false, check);
  }

  update(project: PowerProject, expected: string, check: () => void) {
    return this.publish(project.name, project_version(project), expected, false, check);
  }

  enable(id: string, version: string, check: () => void) {
    return this.publish(id, version, null, true, check);
  }

  /** 新实例先进入注册表，只有版本指针持久化后才允许执行。写入失败恢复原实例。 */
  private publish(id: string, version: string, expected: string | null, resume: boolean, check: () => void) {
    return this.serial(async () => {
      check();
      if ((this.catalog.active[id] ?? null) !== expected || this.catalog.disabled[id] !== (resume ? version : undefined)) {
        throw new Error("project_version_conflict");
      }
      const entry = this.revision(id, version);
      const source = "project" in entry ? entry.project : entry.source;
      this.check_reads(source);
      const previous = this.installed.get(id);
      if (this.powers.get(id) !== (previous ?? null)) throw new Error("project_name_conflict");
      const power = this.definition(entry);
      if (previous) await this.powers.refresh(power, previous);
      else await this.powers.add(power);
      try {
        check();
        this.check_reads(source);
        const disabled = { ...this.catalog.disabled };
        delete disabled[id];
        const next = { ...this.catalog, active: { ...this.catalog.active, [id]: version }, disabled };
        await this.store.save(next);
        this.catalog = next;
        this.installed.set(id, power);
        return { power: id, version, actions: Object.keys(power.actions!) };
      } catch (error) {
        if (previous) await this.powers.refresh(previous, power);
        else await this.powers.remove(id, power);
        throw error;
      }
    });
  }

  /** 停用保留可恢复绑定；卸载清除绑定，历史和已完成的 Session 仍可查阅。 */
  withdraw(id: string, expected: string, remove: boolean, check: () => void) {
    return this.serial(async () => {
      check();
      const current = this.catalog.active[id] ?? (remove ? this.catalog.disabled[id] : undefined);
      if (current !== expected) throw new Error("project_version_conflict");
      const active = { ...this.catalog.active };
      const disabled = { ...this.catalog.disabled };
      delete active[id];
      if (remove) delete disabled[id];
      else disabled[id] = expected;
      const next = { ...this.catalog, active, disabled };
      await this.store.save(next);
      this.catalog = next;
      const power = this.installed.get(id);
      if (power) await this.powers.remove(id, power);
      this.installed.delete(id);
      return { id, disabled: !remove, removed: remove };
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    this.engine.close();
    await this.chain;
  }
}
