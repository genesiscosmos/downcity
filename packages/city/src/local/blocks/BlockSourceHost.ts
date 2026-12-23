/**
 * 单个 Block 执行、校验及整批发布。City 唯一拥有 Block 生命周期，Block 运行唯一拥有
 * 模型、Downtown 与作者资源；失败的清理保留运行记录与门禁，禁止叠加另一套实例。
 */
import { select_block_renderer, validate_block_renderers, DESKTOP_REACT_RENDERER_PROTOCOL } from "../../block/RendererBindings.js";
import type { ClientModelReference } from "@downcity/type";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Downtown } from "@downcity/downtown";
import type { ModelClient } from "@downcity/type";
import type { CityCore as City } from "../../city/runtime/CityCore.js";
import type { CityBlockBatch } from "../../city/types/CityBlockBatch.js";
import { bind_block_source } from "./BlockSourceEntry.js";
import type { BlockSourceRuntime, BlockSourceRecord, BlockSourceCapabilityCounts, BlockSourceError } from "../types/BlockSource.js";
import type { BlockModule, BlockSourceContext, BlockSourceEntry } from "../types/BlockModule.js";
import type { BlockSourceHostOptions } from "../types/BlockSourceHost.js";
import { BlockRepository } from "../repositories/BlockRepository.js";
import { BlockSourceGate, track_block_source_stream } from "./BlockSourceGate.js";
import { SourceBlock } from "./SourceBlock.js";
import { set_block_origin } from "../../block/BlockOrigin.js";
import { BlockSourceFailure } from "./BlockSourceError.js";
import { BlockSourceConfigurationRequest } from "./BlockSourceConfiguration.js";
import { verify_block_source_snapshot } from "./BlockSourceCompiler.js";
import type { SourceBlockView, BlockSourceRendererArtifact } from "../types/BlockSourceRenderer.js";
import { compile_desktop_react_renderer, BLOCK_SOURCE_BROWSER_MODULES, read_block_source_renderer_resource } from "./DesktopReactRendererCompiler.js";
import { block_source_entry_id } from "./BlockSourceModelRegistry.js";

/** 每个运行代次的独立资源集合。 */
class BlockRun {
  /** 每次实际加载的随机代次，同一源码快照重新加载也轮换。 */
  readonly generation = randomUUID();
  readonly gate = new BlockSourceGate(true);
  readonly abort_controller = new AbortController();
  block_batch?: CityBlockBatch;
  readonly block_ids: string[] = [];
  readonly model_ids: string[] = [];
  readonly agent_ids: string[] = [];
  readonly downtown_ids: string[] = [];
  /** Town 统一目录中的直接模型 ID，和Block内部别名分开保存。 */
  readonly town_model_ids: ClientModelReference[] = [];
  /** Town 统一目录中的Block连接 ID。 */
  readonly town_downtown_ids: string[] = [];
  readonly cleanup = new Map<object, () => void | Promise<void>>();
  warnings: BlockSourceError[] = [];
  readonly blocks = new Map<string, SourceBlockView>();
  readonly renderers = new Map<string, BlockSourceRendererArtifact>();
  readonly assets = new Map<string, BlockSourceRendererArtifact>();
  published = false;

  constructor(readonly snapshot_id: string) {}
}

/** 宿主正常启动时装配，不属于离线管理路径。 */
export class BlockSourceHost implements BlockSourceRuntime {
  private readonly runs = new Map<string, BlockRun>();
  private readonly agent_owners = new Map<string, string>();

  /** Resolve exact published contribution ownership; IDs are never parsed as namespaces. */
  agent_owner(entry_id: string): string | undefined { return this.agent_owners.get(entry_id); }

  constructor(private readonly options: BlockSourceHostOptions) {}

  active_snapshot(block_id: string): string | null {
    const run = this.runs.get(block_id);
    return run?.published ? run.snapshot_id : null;
  }

  /** 稳定条目借用入口；整个 Block 暂停时不能进入新执行或取得连接。 */
  acquire(block_id: string, consumer: string): () => void {
    const run = this.runs.get(block_id);
    if (!run?.published) throw new BlockSourceFailure("block_unavailable", "BlockSource capability is unavailable", "load");
    return run.gate.acquire(consumer);
  }

  /** 只发布初始化完整成功的 Block/UI 目录；CLI 与 Desktop 读取同一绑定。 */
  block_catalog(): SourceBlockView[] { return [...this.runs.values()].flatMap((run) => run.published ? [...run.blocks.values()] : []); }

  /** 旧页面与旧 URL 即使缓存仍在，也不能读取已替换运行的资源。 */
  async renderer_resource(block_id: string, protocol_id: string, generation: string, resource: string): Promise<Response> {
    const view = this.block_catalog().find((item) => item.block_id === block_id && item.generation === generation && item.selected_renderer?.protocol_id === protocol_id);
    if (!view) return new Response("Renderer generation is no longer active", { status: 410 });
    const run = this.runs.get(view.block_id)!;
    const artifact = run.renderers.get(block_id);
    if (!artifact) return new Response("Not Found", { status: 404 });
    const release = run.gate.acquire(`renderer-resource:${block_id}`);
    try { return await read_block_source_renderer_resource(artifact, resource); } finally { release(); }
  }

  /** Read only declared immutable icon assets from the exact active run. */
  async asset_resource(block_id: string, generation: string, resource: string): Promise<Response> {
    const run = this.runs.get(block_id);
    if (!run?.published || run.generation !== generation) return new Response("Block generation expired", { status: 410 });
    const artifact = run.assets.get(block_id);
    if (!artifact) return new Response("Not Found", { status: 404 });
    const release = run.gate.acquire(`asset:${block_id}`);
    try { return await read_block_source_renderer_resource(artifact, resource); } finally { release(); }
  }

  /** UI 动作在检查代次与执行之间持有同一门禁，防止迟到调用进入新运行。 */
  async invoke_renderer(block_id: string, protocol_id: string, generation: string, surface: "mainview" | "config", action_id: string, input?: import("../../block/index.js").BlockJsonValue) {
    const view = this.block_catalog().find((item) => item.block_id === block_id && item.generation === generation && (item.selected_renderer?.protocol_id === protocol_id || (!item.selected_renderer && this.options.renderer_protocols?.includes(protocol_id))));
    if (!view) throw new BlockSourceFailure("renderer_generation_expired", "This Block page has been replaced or removed; reopen it", "load");
    if (surface !== "mainview" && surface !== "config") throw new BlockSourceFailure("renderer_surface_invalid", "Renderer action surface must be mainview or config", "load");
    const release = this.acquire(view.block_id, `renderer-action:${block_id}`);
    try { return surface === "config" ? await this.options.city.blocks.invoke_config(block_id, action_id, input) : await this.options.city.blocks.invoke(block_id, action_id, input); }
    finally { release(); }
  }

  /** 当前运行的非致命诊断。 */
  warnings(block_id: string): readonly BlockSourceError[] { return this.runs.get(block_id)?.warnings ?? []; }

  /** 当前连接绑定和活动 Session 由组合根补齐检查；门禁先关闭，不留新请求窗口。 */
  async close_gate(block_id: string): Promise<void> {
    const run = this.runs.get(block_id);
    if (!run) return;
    run.gate.close();
    try { await this.options.assert_idle(block_id); }
    catch (error) { run.gate.open(); throw error; }
  }

  /** 清理失败保留剩余资源，不将 Block 从运行集合隐藏。 */
  async release(block_id: string): Promise<void> {
    const run = this.runs.get(block_id);
    if (!run) return;
    run.published = false;
    run.abort_controller.abort();
    await run.gate.lifecycle(async () => await run.block_batch?.dispose());
    run.block_batch = undefined;
    run.block_ids.length = 0;
    const town = get_town(this.options.city);
    while (run.town_model_ids.length) { town.models.unregister(run.town_model_ids.at(-1)!); run.town_model_ids.pop(); }
    while (run.town_downtown_ids.length) { await town.remove(run.town_downtown_ids.at(-1)!); run.town_downtown_ids.pop(); }
    for (const id of run.agent_ids) this.options.catalog.agents.delete(id);
    for (const id of run.model_ids) this.options.catalog.models.remove(id);
    for (const id of run.downtown_ids) this.options.catalog.downtowns.delete(id);
    for (const [resource, callback] of [...run.cleanup].reverse()) {
      try { await run.gate.lifecycle(callback); run.cleanup.delete(resource); }
      catch { throw new BlockSourceFailure("cleanup_failed", "BlockSource resource cleanup failed; another runtime cannot be created", "dispose"); }
    }
    this.runs.delete(block_id);
    this.options.refresh_agents?.(block_id);
    this.options.invalidate({ kind: "block", id: block_id, operation: "updated" });
  }

  /** 只在准备完整且旧运行释放后调用；不接受半成功能力目录。 */
  async load(record: BlockSourceRecord, snapshot_path: string): Promise<BlockSourceCapabilityCounts> {
    if (this.runs.has(record.block_id)) throw new BlockSourceFailure("cleanup_failed", "Previous Block runtime has not been released", "dispose");
    if (this.options.city.blocks.get(record.block_id)) throw new BlockSourceFailure("block_id_conflict", `Block ID conflict: ${record.block_id}`, "load", 2);
    const snapshot = record.target_snapshot;
    if (!snapshot) throw new BlockSourceFailure("snapshot_invalid", "No Block snapshot was selected", "load");
    await verify_block_source_snapshot(snapshot_path, snapshot, this.options.host_modules);
    const run = new BlockRun(snapshot.snapshot_id);
    this.runs.set(record.block_id, run);
    const controller = run.abort_controller;
    const data_path = path.resolve(snapshot_path, "..", "..", "data", "shared");
    const context: BlockSourceContext = {
      block_id: record.block_id, config: Object.freeze(new BlockRepository(path.resolve(snapshot_path, "..", "..", "..", "..")).get_config(record.block_id)), data_path, signal: controller.signal,
      secrets: { get: async (name) => await this.options.secret(record.block_id, snapshot.configuration_version, name) },
      require_configuration: (fields) => { throw new BlockSourceConfigurationRequest(fields); },
      on_dispose: (callback, resource) => { run.cleanup.set(resource ?? callback, callback); },
    };
    try {
      await fs.mkdir(data_path, { recursive: true, mode: 0o700 });
      const entry_url = pathToFileURL(path.join(snapshot_path, snapshot.entry));
      entry_url.searchParams.set("generation", run.generation);
      const loaded = await import(entry_url.href) as BlockSourceEntry;
      // 先登记附属资源的清理责任，再校验具名导出；所有版本只允许一个目录身份。
      const candidate: BlockModule = { agents: loaded.agents, models: loaded.models, downtowns: loaded.downtowns };
      for (const entries of [candidate.models, candidate.downtowns]) {
        if (!Array.isArray(entries)) continue;
        for (const resource of entries) {
          if (resource && typeof resource === "object" && typeof resource.dispose === "function") run.cleanup.set(resource, async () => await resource.dispose());
        }
      }
      const definition = bind_block_source(loaded, context);
      const adapter = new SourceBlock(record.block_id, definition, run.gate);
      // 注册的是适配器；绑定本次已验证的快照，不读取模块自报的运行身份。
      set_block_origin(adapter, { source: record.source.kind, execution: "host", version: run.snapshot_id });
      run.block_batch = this.options.city.blocks.prepare([adapter]);
      const contributions = validate_block_contributions({ ...candidate, blocks: [definition] });
      for (const block of contributions.blocks ?? []) {
        const block_id = record.block_id;
        if ("renderer" in block) throw new BlockSourceFailure("renderer_invalid", "Declare renderers by protocol ID", "load", 2);
        const renderer_metadata = JSON.parse(await fs.readFile(path.join(snapshot_path, "renderers.json"), "utf8")) as { /** Validated protocol declarations. */ renderers: import("../../block/types/BlockRendererBinding.js").BlockRendererBindings; /** Immutable compiled renderer files. */ artifacts: Record<string, BlockSourceRendererArtifact>; /** Publishing icon URL or asset filename. */ icon?: string; /** Integrity-checked icon files. */ icon_artifact?: BlockSourceRendererArtifact };
        if (renderer_metadata.icon_artifact) run.assets.set(block_id, { ...renderer_metadata.icon_artifact, directory: path.join(snapshot_path, renderer_metadata.icon_artifact.directory) });
        const icon_url = renderer_metadata.icon ? renderer_metadata.icon_artifact ? `downcity-block://asset/${encodeURIComponent(block_id)}/${encodeURIComponent(run.generation)}/${encodeURIComponent(renderer_metadata.icon)}` : renderer_metadata.icon : undefined;
        const renderers = validate_block_renderers(renderer_metadata.renderers);
        const selected_renderer = select_block_renderer(renderers, this.options.renderer_protocols ?? []);
        if (selected_renderer) {
          const artifact = renderer_metadata.artifacts[selected_renderer.protocol_id];
          if (!artifact) throw new BlockSourceFailure("renderer_adapter_missing", "Selected protocol has no compiled renderer adapter", "load", 2);
          run.renderers.set(block_id, { ...artifact, directory: path.join(snapshot_path, artifact.directory) });
        }
        const artifact = run.renderers.get(block_id);
        run.blocks.set(block_id, { block_id, ...(icon_url ? { icon_url } : {}), title: block.title || block.name, ...(block.title_locales ? { title_locales: block.title_locales } : {}), description: block.description, generation: run.generation, renderers, ...(selected_renderer && artifact ? { selected_renderer, entry: artifact.entry, styles: artifact.styles } : {}) });
      }
      // ready 可能有数据库副作用，但此时所有资源已接管、执行门禁关闭且目录不可见。
      const town = get_town(this.options.city);
      for (const downtown of contributions.downtowns ?? []) {
        await downtown.ready();
        const downtown_id = block_source_entry_id(record.block_id, "downtown", downtown.id);
        const remove_guard = downtown.guard_requests(() => run.gate.acquire(`downtown:${downtown_id}`));
        run.cleanup.set(downtown, async () => { await downtown.dispose(); remove_guard(); });
        town.add(downtown_id, downtown, { name: downtown.name, auth_scope_id: `block:${randomUUID()}`, durable: false });
        run.town_downtown_ids.push(downtown_id);
      }
      await run.gate.lifecycle(async () => await run.block_batch!.initialize());
      const model_references = new Map<ModelClient, ModelClient>();
      for (const model of contributions.models ?? []) {
        const source_id = block_source_entry_id(record.block_id, "model", model.id);
        const guarded: ModelClient = {
          id: model.id, binding_id: model.binding_id, name: model.name, context_window: model.context_window, model_stream_policy: model.model_stream_policy,
          stream: async (call, signal) => {
            const release = run.gate.acquire(`model:${source_id}`);
            try { return track_block_source_stream(await model.stream(call, signal), release, signal); }
            catch (error) { release(); throw error; }
          },
        };
        const model_id = town.models.register({ source_id, client: guarded, name: model.name, durable: false });
        run.town_model_ids.push(model_id);
        const town_model = town.models.client(model_id);
        const registered = this.options.catalog.models.register(source_id, town_model, run.gate);
        model_references.set(model, registered);
        run.model_ids.push(source_id);
      }
      for (const block of contributions.blocks ?? []) {
        const id = record.block_id;
        run.block_ids.push(id);
        // 实例已由 City batch 接管，发布阶段不再执行异步初始化。
      }
      for (const agent of contributions.agents ?? []) {
        const id = block_source_entry_id(record.block_id, "agent", agent.id);
        const model = agent.behavior.model;
        this.agent_owners.set(id, record.block_id);
        this.options.catalog.agents.set(id, { ...agent, id, behavior: { ...agent.behavior, ...(model && model_references.has(model) ? { model: model_references.get(model)! } : {}) } });
        run.agent_ids.push(id);
      }
      for (const downtown of contributions.downtowns ?? []) {
        const id = block_source_entry_id(record.block_id, "downtown", downtown.id);
        this.options.catalog.downtowns.set(id, downtown);
        run.downtown_ids.push(id);
      }
      run.block_batch.publish();
      this.options.refresh_agents?.(record.block_id);
      run.published = true;
      run.gate.open();
      this.options.invalidate({ kind: "block", id: record.block_id, operation: "updated" });
      return { blocks: run.block_ids.length, agents: run.agent_ids.length, models: run.model_ids.length, downtowns: run.downtown_ids.length };
    } catch (error) {
      controller.abort();
      // 新运行未曾发布，不存在合法在途调用；失败清理仍需按唯一 owner 释放。
      try { await this.release(record.block_id); } catch (cleanup_error) { throw new AggregateError([error, cleanup_error], error instanceof Error ? error.message : String(error)); }
      throw error;
    }
  }
}

/** Block仅使用 City 唯一 Town，不读取全局连接或创建平行目录。 */
function get_town(city: City) { return city.town; }

/** 在初始化或发布任何条目前校验全部导出与各类型本地 ID。 */
function validate_block_contributions(value: unknown): BlockModule {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new BlockSourceFailure("exports_invalid", "Invalid Block contributions", "load", 2);
  const contributions = value as BlockModule;
  if (Object.keys(value).some((key) => !["blocks", "agents", "models", "downtowns"].includes(key))) throw new BlockSourceFailure("exports_invalid", "Block source contains unknown export fields", "load", 2);
  let total = 0;
  for (const kind of ["blocks", "agents", "models", "downtowns"] as const) {
    const entries = contributions[kind];
    if (entries === undefined) continue;
    if (!Array.isArray(entries)) throw new BlockSourceFailure("exports_invalid", `${kind} must be an array`, "load", 2);
    const ids = new Set<string>();
    for (const entry of entries) {
      const id = kind === "blocks" ? (entry as NonNullable<BlockModule["blocks"]>[number])?.name : (entry as { /** 原始本地条目身份。 */ id?: string })?.id;
      if (typeof id !== "string" || !id.trim() || ids.has(id)) throw new BlockSourceFailure("duplicate_or_invalid_id", `${kind} requires unique nonempty local IDs`, "load", 2);
      ids.add(id);
      if (kind === "models" && (typeof entry.stream !== "function" || !Number.isSafeInteger(entry.context_window) || Number(entry.context_window) <= 0)) throw new BlockSourceFailure("exports_invalid", "Text models require stream() and a positive context_window", "load", 2);
      if (kind === "downtowns" && !(entry instanceof Downtown)) throw new BlockSourceFailure("sdk_incompatible", "Downtown must use the host SDK instance", "load", 2);
      if (kind === "agents") {
        const behavior = entry.behavior;
        if (!behavior || typeof behavior !== "object" || Object.keys(behavior).some((key) => !["instruction", "tools", "session_hooks", "session_class", "session_composer", "model"].includes(key))) throw new BlockSourceFailure("exports_invalid", "Agent definition must provide only supported behavior fields", "load", 2);
      }
      total++;
    }
  }
  if (!total) throw new BlockSourceFailure("exports_empty", "This contributions exports no loadable capabilities", "load", 2);
  return contributions;
}
