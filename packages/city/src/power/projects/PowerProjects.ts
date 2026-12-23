/**
 * 每个 City 一份隔离 Power 目录。草稿与生效版本分离，管理变更串行，执行不持有管理锁。
 * 工程编译为标准 PowerDefinition。只在隔离执行器内执行源码，调用身份由真实 Work Session 或本机页面宿主绑定。
 */
import type { SessionProgramRef, SessionProgramResult, StorageProvider } from "@downcity/type";
import type { CityPowers } from "../../city/types/CityPower.js";
import { power_origin, set_power_origin } from "../PowerOrigin.js";
import { bind_session_adapter } from "../PowerTarget.js";
import type { PowerDefinition, PowerJsonValue } from "../index.js";
import { compile_worker_module } from "../WorkerModule.js";
import { project_name, project_version, project_schema, run_input, schema,
  type BindRead, type PowerProject, type ProjectCatalog, type Revision } from "./PowerProject.js";
import { page_runtime, page_request, type PageHost } from "./ProjectPageRuntime.js";
import { view_contract, validate_view_result } from "./ProjectViews.js";
import { ProjectStore } from "./ProjectStore.js";
import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { bind_plan_approval } from "../core/PowerActionApproval.js";
import { object_schema, validate_actions, type Fixtures } from "./ProjectResources.js";
import { begin_access, next_binding, workspace_scope } from "./ProjectAccess.js";
import { ProjectRecords } from "./ProjectRecords.js";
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
  /** 注册表会等待在途调用结束；替换前先中止该实例尚未提交的计划。 */
  private readonly lifetimes = new WeakMap<PowerDefinition, AbortController>();
  private readonly page_listeners = new Set<(id: string) => void>();
  /** 仅传递失效通知；各页面按自身权限重新查询，不广播业务数据。 */
  on_page_changed(listener: (id: string) => void) {
    this.page_listeners.add(listener);
    return () => this.page_listeners.delete(listener);
  }
  private changed(id: string) {
    for (const listener of this.page_listeners) {
      try { listener(id); } catch { console.warn("Power page refresh failed", id); }
    }
  }
  private readonly pages = new WeakMap<PowerDefinition, ReturnType<typeof page_runtime>>();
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
    this.lifetimes.set(power, new AbortController());
    if (project && module) {
      validate_actions(project, module.actions);
      const contract = view_contract(project, module);
      if (contract) this.pages.set(power, page_runtime(project, version, module, contract, this.store, this.engine,
        () => this.lifetimes.get(power)!.signal));
    }
    const manifests: readonly import("../WorkerModule.js").WorkerActionManifest[] = module?.actions ?? [
      { name: "run", access: "read", description: "Run an approved historical version." },
    ];
    for (const manifest of manifests) {
      const { name, description, access } = manifest;
      const write = access === "write";
      actions[name] = {
        access, description, timeout_ms: write ? 180000 : 20000,
        ...(write ? { approval: "always" as const } : {}),
        ...(!project ? { input_schema: schema(run_input) } : manifest.input ? { input_schema: schema(object_schema(manifest.input)) } : {}),
        execute: async ({ context, input }) => {
          const signal = AbortSignal.any([context.call.abort_signal, this.lifetimes.get(power)!.signal]);
          const check = () => {
            signal.throwIfAborted();
            if (this.installed.get(id) !== power) throw new Error("power_instance_changed");
            this.check_active(id, version);
          };
          check();
          const port = await this.bind(context, write);
          check();
          const read: typeof port = (request, signal) => { check(); return port(request, signal); };
          if ("project" in entry) {
            const data = entry.project.resources ? begin_access(this.store, entry.project, version, manifest,
              context, signal, async () => { await this.bind(context, write); check(); }) : undefined;
            if (write && !data) throw new Error("project_write_scope_required");
            await data?.check();
            const receipt = await data?.existing();
            if (receipt) return { success: true, data: { already_committed: true, receipt } };
            const result = await this.engine.action(entry.project, module!.body, name, input, read, signal, manifest, data?.records);
            check();
            if (!result.success) return result;
            const operation_id = await data?.finish();
            if (operation_id && module?.views) this.changed(id);
            return operation_id ? { ...result, message: `committed: ${operation_id}` } : result;
          }
          const legacy = run_input.parse(input);
          if (legacy.version !== version) throw new Error("project_version_unavailable");
          const data = await this.engine.legacy(entry.source, legacy.data, read, signal);
          check();
          return { success: true, data };
        },
      };
      if (write) bind_plan_approval(actions[name]!.execute);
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

  /** 本机产品目录只投影已激活页面的静态契约，不泄露草稿、源码和其他工作区授权。 */
  page_catalog() {
    return Array.from(this.installed, ([id, power]) => {
      const page = this.pages.get(power);
      return page && this.available(id, page.summary.version) ? structuredClone(page.summary) : undefined;
    }).filter(value => value !== undefined);
  }

  /** 仅供本机宿主，未挂载到管理 RPC、Agent 工具或 Work SDK。确认期间不持有目录锁。 */
  async page_call(id: string, request: unknown, host: PageHost): Promise<PowerJsonValue> {
    const args = page_request.parse(request);
    const { workspace_id } = args;
    const power = this.installed.get(id);
    const page = power && this.pages.get(power);
    if (!page || page.summary.generation !== args.generation) throw new Error("project_page_expired");
    const { version, contract } = page.summary;
    const check = () => {
      this.check_active(id, version);
      if (this.installed.get(id) !== power) throw new Error("project_page_expired");
      host.check(workspace_id);
    };
    check();
    if (args.op === "run") {
      const result = await page.run(args, host, check);
      if (contract.forms.some(form => form.action === args.action)) this.changed(id);
      return result;
    }
    const binding = this.store.data_scope(id).binding;
    if (!binding) throw new Error("project_binding_unavailable");
    const token = binding.page_grants?.find(item => item.workspace_id === workspace_id)?.token ?? null;
    if (args.op === "status") return { token, expected: binding.generation };
    if (args.op === "grant" ? token || args.expected !== binding.generation : args.token !== token) throw new Error("project_grant_conflict");
    const details = { power: id, version, workspace_id, collection: contract.table, actions: [...contract.actions] };
    if (await host.confirm(args.op, details) !== true) throw new Error("project_page_cancelled");
    return this.serial(async () => {
      check();
      if (this.catalog.bindings?.[id]?.generation !== binding.generation) throw new Error("project_grant_conflict");
      const page_grants = (binding.page_grants ?? []).filter(item => item.workspace_id !== workspace_id);
      const token = args.op === "grant" ? randomUUID() : null;
      if (token) page_grants.push({ workspace_id, token });
      const updated = { ...binding, page_grants, generation: randomUUID() };
      const next = { ...this.catalog, bindings: { ...this.catalog.bindings, [id]: updated } };
      await this.store.save(next);
      this.catalog = next;
      this.changed(id);
      return { token, expected: updated.generation };
    });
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
    author: string, signal: AbortSignal, check: () => void, fixtures: Fixtures = {}) {
    const project = project_schema.parse(input);
    this.check_reads(project);
    const module = compile_worker_module(project.files);
    const { body, actions } = module;
    validate_actions(project, actions);
    const contract = view_contract(project, module);
    if (!project.resources && Object.keys(fixtures).length) throw new Error("project_resources_required");
    const changes: Record<string, PowerJsonValue> = {};
    const names = actions.map(item => item.name);
    if (Object.keys(inputs).length !== names.length || names.some(name => !Object.hasOwn(inputs, name))
      || Object.keys(project.instructions ?? {}).some(name => !names.includes(name))) throw new Error("project_action_mismatch");
    const outputs: Record<string, PowerJsonValue> = Object.create(null);
    for (const manifest of actions) {
      const { name } = manifest;
      const records = project.resources && new ProjectRecords(project.resources, manifest.uses ?? [], fixtures);
      check();
      const output = await this.engine.action(project, body, name, inputs[name]!, async request => {
        const key = `${request.power}.${request.action}`;
        if (!Object.hasOwn(samples, key)) throw new Error(`project_sample_missing: ${key}`);
        return samples[key]!;
      }, signal, manifest, records);
      if (!output.success) throw new Error(`project_preview_failed: ${name}`);
      const diff = records?.seal(manifest.access === "write");
      if (contract) validate_view_result(contract, name, inputs[name], output.data, diff);
      if (diff) changes[name] = diff;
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
      const active_version = this.catalog.active[project.name] ?? null;
      const previous = active_version && this.revision(project.name, active_version);
      const before = previous && "project" in previous ? compile_worker_module(previous.project.files).actions : [];
      return { power: project.name, version, actions: names, outputs, active_version,
        ...(contract ? { page: contract } : {}),
        ...(project.resources ? { changes, permissions: { before, after: actions },
          affected_grants: this.catalog.bindings?.[project.name]?.grants.length ?? 0,
          affected_page_grants: this.catalog.bindings?.[project.name]?.page_grants?.length ?? 0 } : {}) };
    });
  }

  /** 当前主体只能管理自身在当前工作区的动作集合。替换授权须匹配既有授权代次。 */
  access(id: string, version: string, workspace_id: string, agent_id: string, check: () => void,
    change?: { /** 读取时的绑定代次。 */ generation: string; /** 完整动作集；空数组撤销。 */ actions: string[] }) {
    return this.serial(async () => {
      check();
      const binding = this.catalog.bindings?.[id];
      if (!binding || (this.catalog.active[id] ?? this.catalog.disabled[id]) !== version) throw new Error("project_binding_unavailable");
      const current = binding.grants.find(item => item.agent_id === agent_id && item.workspace_id === workspace_id);
      const revision = this.revision(id, version);
      if (!("project" in revision)) throw new Error("project_resources_required");
      const available = compile_worker_module(revision.project.files).actions;
      if (!change) return { id, version, workspace_id, agent_id, generation: binding.generation, actions: current?.actions ?? [], available };
      const actions = change.actions;
      if (binding.generation !== change.generation || new Set(actions).size !== actions.length ||
          actions.some(action => !available.some(item => item.name === action))) throw new Error("project_grant_conflict");
      if (actions.length) this.check_active(id, version);
      const grants = binding.grants.filter(item => item !== current);
      if (actions.length) grants.push({ agent_id, workspace_id, actions });
      const generation = randomUUID();
      const next = { ...this.catalog, bindings: { ...this.catalog.bindings, [id]: { ...binding, grants, generation } } };
      check();
      await this.store.save(next);
      this.catalog = next;
      return { id, version, workspace_id, agent_id, generation, actions };
    });
  }

  /** 只回读当前安装、工作区和调用主体的写入回执。 */
  receipt(id: string, workspace: string, agent: string, operation_id: string, check: () => void) {
    return this.serial(async () => {
      check();
      const binding = this.catalog.bindings?.[id];
      if (!binding) throw new Error("project_binding_unavailable");
      const { storage } = this.store.data_scope();
      const result = await storage.get(`${workspace_scope(binding.installation, workspace)}:$receipts`, operation_id);
      check();
      return result && typeof result === "object" && !Array.isArray(result) && result.agent_id === agent ? result : null;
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
      const bindings = { ...this.catalog.bindings };
      const prior = expected && this.revision(id, expected);
      const resources = "project" in entry ? entry.project.resources : undefined;
      if (prior && "project" in prior && prior.project.resources && !isDeepStrictEqual(prior.project.resources, resources)) {
        throw new Error("project_schema_migration_required");
      }
      if (resources) {
        this.store.data_scope();
        if (resume && !bindings[id]) throw new Error("project_binding_unavailable");
        bindings[id] = next_binding(bindings[id], resume);
      }
      const previous = this.installed.get(id);
      if (this.powers.get(id) !== (previous ?? null)) throw new Error("project_name_conflict");
      const power = this.definition(entry);
      if (previous) {
        this.lifetimes.get(previous)?.abort();
        try { await this.powers.refresh(power, previous); }
        finally { this.lifetimes.set(previous, new AbortController()); }
      } else await this.powers.add(power);
      try {
        check();
        this.check_reads(source);
        const disabled = { ...this.catalog.disabled };
        delete disabled[id];
        const next = { ...this.catalog, active: { ...this.catalog.active, [id]: version }, disabled, bindings };
        await this.store.save(next);
        this.catalog = next;
        this.installed.set(id, power);
        if (this.pages.has(power) || (previous && this.pages.has(previous))) this.changed(id);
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
      const bindings = { ...this.catalog.bindings };
      if (remove) delete bindings[id];
      else if (bindings[id]) bindings[id] = next_binding(bindings[id], true);
      const next = { ...this.catalog, active, disabled, bindings };
      await this.store.save(next);
      this.catalog = next;
      const power = this.installed.get(id);
      if (power) {
        this.lifetimes.get(power)?.abort();
        await this.powers.remove(id, power);
      }
      this.installed.delete(id);
      if (power && this.pages.has(power)) this.changed(id);
      return { id, disabled: !remove, removed: remove };
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    this.page_listeners.clear();
    for (const power of this.installed.values()) this.lifetimes.get(power)?.abort();
    this.engine.close();
    await this.chain;
  }
}
