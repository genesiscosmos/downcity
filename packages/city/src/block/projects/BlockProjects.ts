/**
 * 每个 City 一份 Block 目录。草稿与生效版本分离，管理变更串行，执行不持有管理锁。
 * 工程编译为标准 BlockDefinition。原生工程加载已批准的构建产物，调用身份由真实 Work Session 或本机页面宿主绑定。
 */
import { z } from "zod";
import type { SessionProgramRef, SessionProgramResult, StorageProvider } from "@downcity/type";
import type { CityBlocks } from "../../city/types/CityBlock.js";
import { installations as instance_ids } from "../authoring/InstanceStorage.js";
import { set_block_origin } from "../BlockOrigin.js";
import { bind_session_adapter } from "../BlockTarget.js";
import type { BlockDefinition, BlockJsonValue } from "../index.js";
import { method_schemas } from "../authoring/Signature.js";
import { compile_worker_module } from "../WorkerModule.js";
import { declared_reads, project_name, project_version, run_input, schema,
  type BindRead, type ProjectSubmission, type BlockProject, type ProjectCatalog, type Revision } from "./BlockProject.js";
import { project_events } from "./ProjectEvents.js";
import { page_runtime, page_request, type PageHost } from "./ProjectPageRuntime.js";
import { view_contract, validate_view_result } from "./ProjectViews.js";
import { ProjectStore } from "./ProjectStore.js";
import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { bind_plan_approval } from "../core/BlockActionApproval.js";
import { object_schema, validate_actions, type Fixtures } from "./ProjectResources.js";
import { begin_access, next_binding, workspace_scope } from "./ProjectAccess.js";
import { ProjectRecords } from "./ProjectRecords.js";
import { ProjectNetwork, type NetworkPort } from "./ProjectNetwork.js";
import { stream_events, run_stream } from "./ProjectStreams.js";
import { ServiceInstances } from "./ServiceInstance.js";
import { editable_project, load_native, preview_native, submitted_project } from "./NativeProject.js";
import { WorkerRuntime } from "./WorkerRuntime.js";

/** 已安装的只读 Block 可被 Subscription 读取；危险操作仍由 Action 审批策略拦截。 */
export function assert_readable(block: BlockDefinition | null, action: string): void {
  const item = block?.actions && Object.hasOwn(block.actions, action) ? block.actions[action] : undefined;
  if (!item || item.access !== "read" || item.approval || !block) {
    throw new Error(`generated_read_denied: ${block?.name ?? "missing"}.${action}`);
  }
}

export class BlockProjects {
  private readonly store: ProjectStore;
  /** 注册表会等待在途调用结束；替换前先中止该实例尚未提交的计划。 */
  private readonly lifetimes = new WeakMap<BlockDefinition, AbortController>();
  private readonly page_listeners = new Set<(id: string) => void>();
  /** 仅传递失效通知；各页面按自身权限重新查询，不广播业务数据。 */
  on_page_changed(listener: (id: string) => void) {
    this.page_listeners.add(listener);
    return () => this.page_listeners.delete(listener);
  }
  private changed(id: string) {
    for (const listener of this.page_listeners) {
      try { listener(id); } catch { console.warn("Block page refresh failed", id); }
    }
  }
  private readonly pages = new WeakMap<BlockDefinition, ReturnType<typeof page_runtime>>();
  private readonly native = new WeakMap<BlockDefinition, () => void>();
  private readonly services = new WeakMap<BlockDefinition, ReturnType<ServiceInstances["create"]>>();
  private readonly shutdown = new AbortController();
  private readonly installed = new Map<string, BlockDefinition>();
  private catalog: ProjectCatalog = { versions: [], active: {}, disabled: {} };
  private chain: Promise<void>;
  private closed = false;
  private broken = false;
  readonly ready: Promise<void>;

  constructor(storage: StorageProvider, private readonly blocks: CityBlocks, private readonly bind: BindRead,
    /** 只传递固定版本引用的归属和标识；不读取运行结果或事件内容。 */
    readonly dependents: (id: string, version: string, agent: string, workspace: string) => Promise<{
      /** 当前主体、当前项目可以直接管理的规则。 */
      hooks: string[];
      /** 其他已装载主体或项目的引用数，不泄露其规则名。 */
      other_count: number;
    }>, private readonly engine = new WorkerRuntime(),
    private readonly network: NetworkPort = new ProjectNetwork()) {
    this.store = new ProjectStore(storage);
    this.ready = this.restore().catch(() => { this.broken = true; });
    this.chain = this.ready;
  }

  /** 恢复、正式提交和回滚都必须先建立唯一可用实例，再启动外部输入。 */
  private activate(id: string, block: BlockDefinition) {
    this.installed.set(id, block);
    if (this.closed) return;
    this.native.get(block)?.();
    this.services.get(block)?.activate(this.network, this.lifetimes.get(block)!.signal, () => {
      if (this.installed.get(id) !== block) throw new Error("block_instance_changed");
      this.check_active(id, block.version!);
    });
  }

  private async restore(): Promise<void> {
    this.catalog = await this.store.load();
    // 初次为已批准的原生工程建立身份。先落盘再执行，绝不从同名目录推断所有权。
    const ids = { ...this.catalog.installations };
    let changed = false;
    for (const [id, version] of Object.entries(this.catalog.active)) {
      const entry = this.revision(id, version);
      if ("project" in entry && entry.project.execution === "native" && !Object.hasOwn(ids, id)) {
        ids[id] = randomUUID();
        changed = true;
      }
    }
    if (changed) {
      this.catalog = { ...this.catalog, installations: ids };
      await this.store.save(this.catalog);
    }
    for (const id of Object.keys(this.catalog.active)) {
      if (this.closed) return;
      // 与宿主同名时不接管该名称；目录保留不可用状态供管理者查看和停用。
      try {
        const block = await this.definition(this.revision(id, this.catalog.active[id]!), "approved");
        await this.blocks.add(block);
        this.activate(id, block);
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

  /** 缓存不可变快照的静态依赖；每次调用仍按当前注册实例复核可读性。 */
  private readonly dependencies = new WeakMap<BlockProject, ReturnType<typeof declared_reads>>();

  private check_reads(source: BlockProject | Required<Pick<BlockProject, "reads">>) {
    let reads = source.reads;
    if ("files" in source && source.execution === "native") return;
    if ("files" in source && !reads) {
      reads = this.dependencies.get(source) ?? declared_reads(compile_worker_module(source.files, "approved").actions);
      this.dependencies.set(source, reads);
    }
    for (const read of reads ?? []) assert_readable(this.blocks.get(read.block), read.action);
  }

  private revision(id: string, version: string): Revision {
    const entry = this.catalog.versions.find(item => item.version === version && project_name(item) === id);
    if (!entry) throw new Error("project_preview_required");
    return entry;
  }

  private check_active(id: string, version: string): void {
    const block = this.installed.get(id);
    if (this.closed || this.broken || !block || this.blocks.get(id) !== block || this.catalog.active[id] !== version) {
      throw new Error("project_version_unavailable");
    }
    const entry = this.revision(id, version);
    this.check_reads("project" in entry ? entry.project : entry.source);
  }

  private available(id: string, version: string): boolean {
    try {
      this.check_active(id, version);
      const runtime = this.services.get(this.installed.get(id)!)?.runtime;
      return !runtime || runtime.state === "running";
    } catch { return false; }
  }

  /** 所有 Action 都经同一 Registry，声明由静态编译器读取，真实调用才绑定读取端口。 */
  private async definition(entry: Revision, mode: "new" | "approved", ids = this.catalog.installations): Promise<BlockDefinition> {
    const id = project_name(entry);
    const { version } = entry;
    const project = "project" in entry ? entry.project : undefined;
    if ("project" in entry && entry.project.execution === "native") {
      if (!entry.artifact) throw new Error("native_artifact_required");
      const installation = ids?.[id];
      if (!installation) throw new Error("native_installation_required");
      const lifetime = new AbortController();
      const signal = AbortSignal.any([lifetime.signal, this.shutdown.signal]);
      const instance = await load_native(entry.project, entry.artifact, version, this.network, () => {
        signal.throwIfAborted();
        this.check_active(id, version);
      }, signal, entry.npm, () => this.store.npm_cache());
      const { block } = instance;
      instance_ids.set(block, installation);
      set_block_origin(block, { source: "project", execution: "host", version });
      this.lifetimes.set(block, lifetime);
      this.native.set(block, instance.activate);
      return block;
    }
    const module = project && compile_worker_module(project.files, mode);
    const actions: NonNullable<BlockDefinition["actions"]> = Object.create(null);
    const service = module?.service && ServiceInstances.for_city(this.blocks).create(id, version, module, false, actions);
    const channel = project_events(module?.events, version, () =>
      this.catalog.active[id] === version ? this.catalog.bindings?.[id]?.grants ?? [] : []);
    const block: BlockDefinition = service?.block ?? {
      events: { ...channel.events, ...stream_events(module?.streams ?? {}, id, version, module?.body ?? "",
        this.engine, this.network, () => this.lifetimes.get(block)!.signal, () => {
          this.check_active(id, version);
          if (this.installed.get(id) !== block) throw new Error("block_instance_changed");
        }) },
      name: id, title: module?.title ?? id, description: module?.description ?? id, actions,
    };
    if (service) this.services.set(block, service);
    this.lifetimes.set(block, new AbortController());
    if (project && module) {
      validate_actions(project, module.actions, !!module.service);
      const contract = view_contract(project, module);
      if (contract) this.pages.set(block, page_runtime(project, version, module, contract, this.store, this.engine,
        () => this.lifetimes.get(block)!.signal, channel.committed));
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
        ...(!project ? { input_schema: schema(run_input) }
          : manifest.signature ? method_schemas(manifest.signature)
          : manifest.input ? { input_schema: schema(object_schema(manifest.input)) } : {}),
        execute: async ({ context, input }) => {
          const signal = AbortSignal.any([context.call.abort_signal, this.lifetimes.get(block)!.signal]);
          const check = () => {
            signal.throwIfAborted();
            if (this.installed.get(id) !== block) throw new Error("block_instance_changed");
            this.check_active(id, version);
          };
          check();
          const port = await this.bind(context, write);
          check();
          if (service) {
            const data = await service.invoke(manifest.signature!, input, signal);
            check();
            return { success: true, data };
          }
          const read: typeof port = (request, signal) => { check(); return port(request, signal); };
          if ("project" in entry) {
            const data = entry.project.resources ? begin_access(this.store, entry.project, version, manifest,
              context, signal, async () => { await this.bind(context, write); check(); }) : undefined;
            if (write && !data) throw new Error("project_write_scope_required");
            await data?.check();
            const receipt = await data?.existing();
            if (receipt) return { success: true, data: { already_committed: true, receipt } };
            const result = await this.engine.action(entry.project, module!.body, name, input, read, signal, manifest, data?.records,
              manifest.http ? async abort => {
                check();
                return this.network.get(manifest.http!, id, version, input, abort);
              } : undefined);
            check();
            if (!result.success) return result;
            const operation_id = await data?.finish(channel.committed);
            if (operation_id && module?.views) this.changed(id);
            return operation_id ? { ...result, message: `committed: ${operation_id}` } : result;
          }
          const legacy = run_input.parse(input);
          if (legacy.version !== version) throw new Error("project_version_unavailable");
          const data = await this.engine.program(entry.source, legacy.data, read, signal);
          check();
          return { success: true, data };
        },
      };
      if (write) bind_plan_approval(actions[name]!.execute);
    }
    set_block_origin(block, { source: "project", execution: "worker", version });
    bind_session_adapter(block, {
      available: requested => requested === version && this.available(id, version),
      ...(!project ? { payload: (version: string, data: BlockJsonValue) => ({ version, data }) } : {}),
      result: (action, output) => {
        if (!project) return output.data as SessionProgramResult;
        if (!output.handoff) return { kind: "done", value: output.data ?? null };
        const instruction = project.instructions?.[action];
        if (!instruction) throw new Error("project_instruction_required");
        return { kind: "ask", instruction, data: output.data ?? null };
      },
    });
    return block;
  }

  /** 本机产品目录只投影已激活页面的静态契约，不泄露草稿、源码和其他工作区授权。 */
  page_catalog() {
    return Array.from(this.installed, ([id, block]) => {
      const page = this.pages.get(block);
      return page && this.available(id, page.summary.version) ? structuredClone(page.summary) : undefined;
    }).filter(value => value !== undefined);
  }

  /** 仅供受信本机页面管理调用，不向 Agent 工具或 Work SDK 开放。确认期间不持有目录锁。 */
  async page_call(id: string, request: unknown, host: PageHost): Promise<BlockJsonValue> {
    const args = page_request.parse(request);
    const { workspace_id } = args;
    const block = this.installed.get(id);
    const page = block && this.pages.get(block);
    if (!page || page.summary.generation !== args.generation) throw new Error("project_page_expired");
    const { version, contract } = page.summary;
    const check = () => {
      this.check_active(id, version);
      if (this.installed.get(id) !== block) throw new Error("project_page_expired");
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
    const details = { block: id, version, workspace_id, collection: contract.table, actions: [...contract.actions] };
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
    return { block: ref.id, action: "run", version: ref.version };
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
        const installed = this.installed.get(id);
        const runtime = installed && this.catalog.active[id] === item.version && this.services.get(installed)?.runtime;
        return { id, ...(runtime ? { service_state: runtime.state } : {}), version: item.version, active_version: this.catalog.active[id] ?? null,
          disabled_version: this.catalog.disabled[id] ?? null, available: this.available(id, item.version),
          ...("project" in item && item.project.execution ? { execution: item.project.execution } : {}),
          ...(manage && version ? ("project" in item ? { project: editable_project(item.project), author: item.author } : item) : {}) };
      });
      return structuredClone({ entries, next_offset: offset + 10 < rows.length ? offset + 10 : null });
    });
  }

  /** 原生类仅静态编译；隔离工程使用样例和替身执行。 */
  async preview(input: ProjectSubmission, inputs: Record<string, BlockJsonValue>, samples: Record<string, BlockJsonValue>,
    author: string, signal: AbortSignal, check: () => void, fixtures: Fixtures = {}) {
    const project = submitted_project(input);
    if (project.execution === "native") {
      check();
      signal.throwIfAborted();
      if (Object.keys(inputs).length || Object.keys(samples).length || Object.keys(fixtures).length) throw new Error("native_static_preview_only");
      const targets = this.blocks.snapshots().flatMap(({ name, status }) => {
        if (status !== "ready" || name === project.name) return [];
        const block = this.blocks.get(name);
        return block ? [block] : [];
      });
      const { esm, imports, plan, packages } = await preview_native(project,
        AbortSignal.any([signal, this.shutdown.signal]), () => this.store.npm_cache(), targets);
      const version = project_version(project, esm, packages?.snapshot);
      return this.serial(async () => {
        check();
        signal.throwIfAborted();
        if (!this.catalog.versions.some(item => item.version === version)) {
          const next = { ...this.catalog, versions: [...this.catalog.versions, { version, project, author, artifact: esm, ...(packages && { npm: packages.snapshot }) }] };
          await this.store.save(next);
          this.catalog = next;
        }
        return { block: project.name, version, execution: "native" as const, static_only: true, imports, ...(packages && { dependencies: packages.versions }),
          permissions: "Full Node.js host permissions, including files, network and processes. Code runs at import and startup.",
          active_version: this.catalog.active[project.name] ?? null, actions: plan.methods.map(method => method.name),
          methods: plan.methods, hooks: plan.hooks, outputs: {}, persistent: plan.persistent,
          events: Object.fromEntries(plan.events.map(event => [event.name, event])),
          ...(plan.socket ? { websocket: plan.socket } : {}) };
      });
    }
    const module = compile_worker_module(project.files);
    const { body, actions } = module;
    validate_actions(project, actions, !!module.service);
    const reads = declared_reads(actions);
    this.check_reads({ reads });
    const contract = view_contract(project, module);
    if (!project.resources && Object.keys(fixtures).length) throw new Error("project_resources_required");
    const changes: Record<string, BlockJsonValue> = {};
    const names = actions.map(item => item.name);
    if (Object.keys(inputs).length !== names.length || names.some(name => !Object.hasOwn(inputs, name))
      || Object.keys(project.instructions ?? {}).some(name => !names.includes(name))) throw new Error("project_action_mismatch");
    const outputs: Record<string, BlockJsonValue> = Object.create(null);
    let websocket: BlockJsonValue | undefined;
    if (module.service) {
      check();
      const preview = ServiceInstances.for_city(this.blocks).create(project.name, project_version(project), module, true);
      const abort = AbortSignal.any([signal, this.shutdown.signal]);
      await preview.start(abort);
      try {
        if (module.service.socket) {
          const messages = z.array(z.json()).min(1).max(16).parse(samples.websocket);
          for (const message of messages) {
            check();
            if (Buffer.byteLength(JSON.stringify(message)) > 65536) throw new Error("block_socket_message_limit");
            await preview.sample(message, abort);
          }
          websocket = { ...module.service.socket, events: preview.samples };
        }
        for (const method of module.service.methods) {
          check();
          const data = await preview.invoke(method, inputs[method.name]!, abort);
          outputs[method.name] = { success: true, data };
        }
      } finally { await preview.stop(); }
    } else for (const manifest of actions) {
      const { name } = manifest;
      if (manifest.http && !Object.hasOwn(samples, `http.${name}`)) throw new Error(`project_sample_missing: http.${name}`);
      const records = project.resources && new ProjectRecords(project.resources, manifest.uses ?? [], fixtures);
      check();
      const output = await this.engine.action(project, body, name, inputs[name]!, async request => {
        const key = `${request.block}.${request.action}`;
        if (!Object.hasOwn(samples, key)) throw new Error(`project_sample_missing: ${key}`);
        return samples[key]!;
      }, signal, manifest, records, async () => samples[`http.${name}`]!);
      if (!output.success) throw new Error(`project_preview_failed: ${name}`);
      const diff = records?.seal(manifest.access === "write");
      if (contract) validate_view_result(contract, name, inputs[name], output.data, diff);
      if (diff) changes[name] = diff;
      outputs[name] = output;
    }
    const network = Object.fromEntries(actions.filter(item => item.http).map(item => [item.name, item.http!]));
    const streams: Record<string, BlockJsonValue> = {};
    for (const [name, spec] of Object.entries(module.streams ?? {})) {
      check();
      const { legacy, ...declaration } = spec;
      if (legacy) throw new Error("project_stream_methods_required: subscribe, receive");
      const sample = z.union([
        z.strictObject({ input: z.json(), message: z.json() }),
        z.strictObject({ input: z.json(), messages: z.array(z.json()).min(1).max(16) }),
      ]).parse(samples[`websocket.${name}`]);
      const { frame } = await run_stream(this.engine, body, name, spec, sample.input, signal);
      let state: BlockJsonValue = null;
      const events: BlockJsonValue[] = [];
      for (const message of "messages" in sample ? sample.messages : [sample.message]) {
        check();
        const next = await run_stream(this.engine, body, name, spec, sample.input, signal, message, state);
        state = next.state;
        events.push(next.event);
      }
      if (!events.some(Boolean)) throw new Error(`project_stream_sample_filtered: ${name}`);
      streams[name] = { ...declaration, frame, ...("messages" in sample ? { events } : { event: events[0]! }) };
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
      const before = previous && "project" in previous && !previous.project.execution ? compile_worker_module(previous.project.files, "approved").actions : [];
      return { block: project.name, version, actions: names, outputs, active_version,
        ...(websocket ? { websocket } : {}),
        ...(module.service ? { persistent: true, events: Object.fromEntries(module.service.events.map(event => [event.name, event])) } : {}),
        ...(reads.length ? { reads } : {}),
        ...(Object.keys(network).length ? { http: network } : {}),
        ...(module.events || module.streams ? { events: { ...module.events, ...streams } } : {}),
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
      const available = compile_worker_module(revision.project.files, "approved").actions;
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
  /** 原生审批必须引用已预览的精确产物，不能仅用提交的源码计算批准版本。 */
  private approved(project: BlockProject, version?: string) {
    if (project.execution === "native" && !version) throw new Error("native_approved_version_required");
    if (project.execution === "native") return version!;
    const expected = project_version(project);
    if (version && expected !== version) throw new Error("project_approval_mismatch");
    return expected;
  }

  install(input: ProjectSubmission, check: () => void, version?: string) {
    const project = submitted_project(input);
    return this.publish(project.name, this.approved(project, version), null, false, check, project);
  }

  update(input: ProjectSubmission, expected: string, check: () => void, version?: string) {
    const project = submitted_project(input);
    return this.publish(project.name, this.approved(project, version), expected, false, check, project);
  }

  enable(id: string, version: string, check: () => void) {
    return this.publish(id, version, null, true, check);
  }

  /** 新实例先进入注册表，只有版本指针持久化后才允许执行。写入失败恢复原实例。 */
  private publish(id: string, version: string, expected: string | null, resume: boolean, check: () => void, submitted?: BlockProject) {
    return this.serial(async () => {
      check();
      if ((this.catalog.active[id] ?? null) !== expected || this.catalog.disabled[id] !== (resume ? version : undefined)) {
        throw new Error("project_version_conflict");
      }
      const entry = this.revision(id, version);
      if (submitted?.execution === "native" && (!("project" in entry) || !entry.artifact || project_version(submitted, entry.artifact, entry.npm) !== version))
        throw new Error("project_approval_mismatch");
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
      if (this.blocks.get(id) !== (previous ?? null)) throw new Error("project_name_conflict");
      const installations = { ...this.catalog.installations };
      if ("project" in entry && entry.project.execution === "native") {
        if (!Object.hasOwn(installations, id)) installations[id] = randomUUID();
      } else delete installations[id];
      const block = await this.definition(entry, resume ? "approved" : "new", installations);
      check();
      const replace = previous && (this.services.has(previous) || this.services.has(block) || this.native.has(previous) || this.native.has(block));
      if (previous) {
        this.lifetimes.get(previous)?.abort();
        if (replace) {
          if (!await this.blocks.remove(id, previous)) throw new Error("block_instance_changed");
          this.installed.delete(id);
        } else {
          try { await this.blocks.refresh(block, previous); }
          finally { this.lifetimes.set(previous, new AbortController()); }
        }
      }
      try {
        if (!previous || replace) await this.blocks.add(block);
        this.shutdown.signal.throwIfAborted();
        check();
        this.check_reads(source);
        const disabled = { ...this.catalog.disabled };
        delete disabled[id];
        const next = { ...this.catalog, active: { ...this.catalog.active, [id]: version }, disabled, bindings, installations };
        await this.store.save(next);
        this.catalog = next;
        this.activate(id, block);
        if (this.pages.has(block) || (previous && this.pages.has(previous))) this.changed(id);
        return { block: id, version, actions: Object.keys(block.actions!) };
      } catch (error) {
        this.lifetimes.get(block)?.abort();
        try {
          if (previous && !replace) await this.blocks.refresh(previous, block);
          else {
            if (this.blocks.get(id) === block) await this.blocks.remove(id, block);
            // 旧实例已经销毁，必须从仍然生效的批准快照重新创建。
            if (replace && prior && !this.closed) {
              const restored = await this.definition(prior, "approved");
              await this.blocks.add(restored);
              this.activate(id, restored);
            }
          }
        } catch (rollback) {
          throw new AggregateError([error, rollback], "project_rollback_failed");
        }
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
      const installations = { ...this.catalog.installations };
      if (remove) delete installations[id];
      const next = { ...this.catalog, active, disabled, bindings, installations };
      await this.store.save(next);
      this.catalog = next;
      const block = this.installed.get(id);
      if (block) {
        this.lifetimes.get(block)?.abort();
        await this.blocks.remove(id, block);
      }
      this.installed.delete(id);
      if (block && this.pages.has(block)) this.changed(id);
      return { id, disabled: !remove, removed: remove };
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    this.shutdown.abort();
    this.page_listeners.clear();
    for (const block of this.installed.values()) this.lifetimes.get(block)?.abort();
    this.engine.close();
    await this.chain;
  }
}
