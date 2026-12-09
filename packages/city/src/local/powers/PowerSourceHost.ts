/**
 * 单个 Power 执行、校验及整批发布。City 唯一拥有 Power 生命周期，Power 运行唯一拥有
 * 模型、Downtown 与作者资源；失败的清理保留运行记录与门禁，禁止叠加另一套实例。
 */
import { select_power_renderer, validate_power_renderers, DESKTOP_REACT_RENDERER_PROTOCOL } from "../../power/RendererBindings.js";
import type { ClientModelReference } from "@downcity/type";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Downtown } from "@downcity/downtown";
import type { ModelClient } from "@downcity/type";
import type { City } from "../../city/runtime/City.js";
import type { CityPowerBatch } from "../../city/types/CityPowerBatch.js";
import type { PowerDefinition } from "../../power/index.js";
import type { PowerSourceRuntime, PowerSourceRecord, PowerSourceCapabilityCounts, PowerSourceError } from "../types/PowerSource.js";
import type { PowerModule, PowerSourceContext, PowerSourceEntry } from "../types/PowerModule.js";
import type { PowerSourceHostOptions } from "../types/PowerSourceHost.js";
import { PowerRepository } from "../repositories/PowerRepository.js";
import { PowerSourceGate, track_power_source_stream } from "./PowerSourceGate.js";
import { SourcePower } from "./SourcePower.js";
import { PowerSourceFailure } from "./PowerSourceError.js";
import { PowerSourceConfigurationRequest } from "./PowerSourceConfiguration.js";
import { verify_power_source_snapshot } from "./PowerSourceCompiler.js";
import type { SourcePowerView, PowerSourceRendererArtifact } from "../types/PowerSourceRenderer.js";
import { compile_desktop_react_renderer, POWER_SOURCE_BROWSER_MODULES, read_power_source_renderer_resource } from "./DesktopReactRendererCompiler.js";
import { power_source_entry_id } from "./PowerSourceModelRegistry.js";

/** 每个运行代次的独立资源集合。 */
class PowerRun {
  /** 每次实际加载的随机代次，同一源码快照重新加载也轮换。 */
  readonly generation = randomUUID();
  readonly gate = new PowerSourceGate(true);
  readonly abort_controller = new AbortController();
  power_batch?: CityPowerBatch;
  readonly power_ids: string[] = [];
  readonly model_ids: string[] = [];
  readonly agent_ids: string[] = [];
  readonly downtown_ids: string[] = [];
  /** Town 统一目录中的直接模型 ID，和Power内部别名分开保存。 */
  readonly town_model_ids: ClientModelReference[] = [];
  /** Town 统一目录中的Power连接 ID。 */
  readonly town_downtown_ids: string[] = [];
  readonly cleanup = new Map<object, () => void | Promise<void>>();
  warnings: PowerSourceError[] = [];
  readonly powers = new Map<string, SourcePowerView>();
  readonly renderers = new Map<string, PowerSourceRendererArtifact>();
  readonly assets = new Map<string, PowerSourceRendererArtifact>();
  published = false;

  constructor(readonly snapshot_id: string) {}
}

/** 宿主正常启动时装配，不属于离线管理路径。 */
export class PowerSourceHost implements PowerSourceRuntime {
  private readonly runs = new Map<string, PowerRun>();
  private readonly agent_owners = new Map<string, string>();

  /** Resolve exact published contribution ownership; IDs are never parsed as namespaces. */
  agent_owner(entry_id: string): string | undefined { return this.agent_owners.get(entry_id); }

  constructor(private readonly options: PowerSourceHostOptions) {}

  active_snapshot(power_id: string): string | null {
    const run = this.runs.get(power_id);
    return run?.published ? run.snapshot_id : null;
  }

  /** 稳定条目借用入口；整个 Power 暂停时不能进入新执行或取得连接。 */
  acquire(power_id: string, consumer: string): () => void {
    const run = this.runs.get(power_id);
    if (!run?.published) throw new PowerSourceFailure("power_unavailable", "PowerSource capability is unavailable", "load");
    return run.gate.acquire(consumer);
  }

  /** 只发布初始化完整成功的 Power/UI 目录；CLI 与 Desktop 读取同一绑定。 */
  power_catalog(): SourcePowerView[] { return [...this.runs.values()].flatMap((run) => run.published ? [...run.powers.values()] : []); }

  /** 旧页面与旧 URL 即使缓存仍在，也不能读取已替换运行的资源。 */
  async renderer_resource(power_id: string, protocol_id: string, generation: string, resource: string): Promise<Response> {
    const view = this.power_catalog().find((item) => item.power_id === power_id && item.generation === generation && item.selected_renderer?.protocol_id === protocol_id);
    if (!view) return new Response("Renderer generation is no longer active", { status: 410 });
    const run = this.runs.get(view.power_id)!;
    const artifact = run.renderers.get(power_id);
    if (!artifact) return new Response("Not Found", { status: 404 });
    const release = run.gate.acquire(`renderer-resource:${power_id}`);
    try { return await read_power_source_renderer_resource(artifact, resource); } finally { release(); }
  }

  /** Read only declared immutable icon assets from the exact active run. */
  async asset_resource(power_id: string, generation: string, resource: string): Promise<Response> {
    const run = this.runs.get(power_id);
    if (!run?.published || run.generation !== generation) return new Response("Power generation expired", { status: 410 });
    const artifact = run.assets.get(power_id);
    if (!artifact) return new Response("Not Found", { status: 404 });
    const release = run.gate.acquire(`asset:${power_id}`);
    try { return await read_power_source_renderer_resource(artifact, resource); } finally { release(); }
  }

  /** UI 动作在检查代次与执行之间持有同一门禁，防止迟到调用进入新运行。 */
  async invoke_renderer(power_id: string, protocol_id: string, generation: string, surface: "mainview" | "config", action_id: string, input?: import("../../power/index.js").PowerJsonValue) {
    const view = this.power_catalog().find((item) => item.power_id === power_id && item.generation === generation && (item.selected_renderer?.protocol_id === protocol_id || (!item.selected_renderer && this.options.renderer_protocols?.includes(protocol_id))));
    if (!view) throw new PowerSourceFailure("renderer_generation_expired", "This Power page has been replaced or removed; reopen it", "load");
    if (surface !== "mainview" && surface !== "config") throw new PowerSourceFailure("renderer_surface_invalid", "Renderer action surface must be mainview or config", "load");
    const release = this.acquire(view.power_id, `renderer-action:${power_id}`);
    try { return surface === "config" ? await this.options.city.powers.invoke_config(power_id, action_id, input) : await this.options.city.powers.invoke(power_id, action_id, input); }
    finally { release(); }
  }

  /** 当前运行的非致命诊断。 */
  warnings(power_id: string): readonly PowerSourceError[] { return this.runs.get(power_id)?.warnings ?? []; }

  /** 当前连接绑定和活动 Session 由组合根补齐检查；门禁先关闭，不留新请求窗口。 */
  async close_gate(power_id: string): Promise<void> {
    const run = this.runs.get(power_id);
    if (!run) return;
    run.gate.close();
    try { await this.options.assert_idle(power_id); }
    catch (error) { run.gate.open(); throw error; }
  }

  /** 清理失败保留剩余资源，不将 Power 从运行集合隐藏。 */
  async release(power_id: string): Promise<void> {
    const run = this.runs.get(power_id);
    if (!run) return;
    run.published = false;
    run.abort_controller.abort();
    await run.gate.lifecycle(async () => await run.power_batch?.dispose());
    run.power_batch = undefined;
    run.power_ids.length = 0;
    const town = get_town(this.options.city);
    while (run.town_model_ids.length) { town.models.unregister(run.town_model_ids.at(-1)!); run.town_model_ids.pop(); }
    while (run.town_downtown_ids.length) { await town.remove(run.town_downtown_ids.at(-1)!); run.town_downtown_ids.pop(); }
    for (const id of run.agent_ids) this.options.catalog.agents.delete(id);
    for (const id of run.model_ids) this.options.catalog.models.remove(id);
    for (const id of run.downtown_ids) this.options.catalog.downtowns.delete(id);
    for (const [resource, callback] of [...run.cleanup].reverse()) {
      try { await run.gate.lifecycle(callback); run.cleanup.delete(resource); }
      catch { throw new PowerSourceFailure("cleanup_failed", "PowerSource resource cleanup failed; another runtime cannot be created", "dispose"); }
    }
    this.runs.delete(power_id);
    this.options.refresh_agents?.(power_id);
    this.options.invalidate({ kind: "power", id: power_id, operation: "updated" });
  }

  /** 只在准备完整且旧运行释放后调用；不接受半成功能力目录。 */
  async load(record: PowerSourceRecord, snapshot_path: string): Promise<PowerSourceCapabilityCounts> {
    if (this.runs.has(record.power_id)) throw new PowerSourceFailure("cleanup_failed", "Previous Power runtime has not been released", "dispose");
    if (this.options.city.powers.get(record.power_id)) throw new PowerSourceFailure("power_id_conflict", `Power ID conflict: ${record.power_id}`, "load", 2);
    const snapshot = record.target_snapshot;
    if (!snapshot) throw new PowerSourceFailure("snapshot_invalid", "No Power snapshot was selected", "load");
    await verify_power_source_snapshot(snapshot_path, snapshot, this.options.host_modules);
    const run = new PowerRun(snapshot.snapshot_id);
    this.runs.set(record.power_id, run);
    const controller = run.abort_controller;
    const data_path = path.resolve(snapshot_path, "..", "..", "data", "shared");
    const context: PowerSourceContext = {
      power_id: record.power_id, config: Object.freeze(new PowerRepository(path.resolve(snapshot_path, "..", "..", "..", "..")).get_config(record.power_id)), data_path, signal: controller.signal,
      secrets: { get: async (name) => await this.options.secret(record.power_id, snapshot.configuration_version, name) },
      require_configuration: (fields) => { throw new PowerSourceConfigurationRequest(fields); },
      on_dispose: (callback, resource) => { run.cleanup.set(resource ?? callback, callback); },
    };
    try {
      await fs.mkdir(data_path, { recursive: true, mode: 0o700 });
      const entry_url = pathToFileURL(path.join(snapshot_path, snapshot.entry));
      entry_url.searchParams.set("generation", run.generation);
      const loaded = await import(entry_url.href) as { /** Unique backend instance or factory. */ default?: PowerSourceEntry; /** Optional Agent behavior contributions. */ agents?: PowerModule["agents"]; /** Optional model contributions. */ models?: PowerModule["models"]; /** Optional Downtown contributions. */ downtowns?: PowerModule["downtowns"] };
      const raw = typeof loaded.default === "function" ? await loaded.default(context) : loaded.default;
      // 在整个协议校验前接管可识别资源，即使另一个条目无效也不会丢失清理责任。
      const candidate: PowerModule = { powers: raw && typeof raw === "object" ? [raw] : [], agents: loaded.agents, models: loaded.models, downtowns: loaded.downtowns };
      for (const entries of [candidate.models, candidate.downtowns]) {
        if (!Array.isArray(entries)) continue;
        for (const resource of entries) {
          if (resource && typeof resource === "object" && typeof resource.dispose === "function") run.cleanup.set(resource, async () => await resource.dispose());
        }
      }
      const powers: PowerDefinition[] = Array.isArray(candidate.powers) ? candidate.powers.filter((power) => power && typeof power.name === "string" && typeof power.compile_tool === "function" && typeof power.compile_hooks === "function") : [];
      const unique_powers = [...new Set(powers)];
      const adapters = unique_powers.map((power, index) => {
        // 无效的重复本地 ID 也先取得不同清理上下文，随后统一协议校验拒绝发布。
        const duplicated = unique_powers.filter((item) => item.name === power.name).length > 1;
        const local_id = duplicated ? `${power.name}\0invalid-${index}` : power.name;
        return new SourcePower(record.power_id, power, run.gate);
      });
      run.power_batch = this.options.city.powers.prepare(adapters);
      if (!raw || typeof raw !== "object" || raw.name !== record.power_id) throw new PowerSourceFailure("power_id_conflict", "Entry must default export one Power whose name matches its directory ID", "load", 2);
      for (const power of powers) run.cleanup.delete(power);
      const contributions = validate_power_contributions(candidate);
      for (const power of contributions.powers ?? []) {
        const power_id = record.power_id;
        if ("renderer" in power) throw new PowerSourceFailure("renderer_invalid", "Declare renderers by protocol ID", "load", 2);
        const renderer_metadata = JSON.parse(await fs.readFile(path.join(snapshot_path, "renderers.json"), "utf8")) as { /** Validated protocol declarations. */ renderers: import("../../power/types/PowerRendererBinding.js").PowerRendererBindings; /** Immutable compiled renderer files. */ artifacts: Record<string, PowerSourceRendererArtifact>; /** Publishing icon URL or asset filename. */ icon?: string; /** Integrity-checked icon files. */ icon_artifact?: PowerSourceRendererArtifact };
        if (renderer_metadata.icon_artifact) run.assets.set(power_id, { ...renderer_metadata.icon_artifact, directory: path.join(snapshot_path, renderer_metadata.icon_artifact.directory) });
        const icon_url = renderer_metadata.icon ? renderer_metadata.icon_artifact ? `downcity-power://asset/${encodeURIComponent(power_id)}/${encodeURIComponent(run.generation)}/${encodeURIComponent(renderer_metadata.icon)}` : renderer_metadata.icon : undefined;
        const renderers = validate_power_renderers(renderer_metadata.renderers);
        const selected_renderer = select_power_renderer(renderers, this.options.renderer_protocols ?? []);
        if (selected_renderer) {
          const artifact = renderer_metadata.artifacts[selected_renderer.protocol_id];
          if (!artifact) throw new PowerSourceFailure("renderer_adapter_missing", "Selected protocol has no compiled renderer adapter", "load", 2);
          run.renderers.set(power_id, { ...artifact, directory: path.join(snapshot_path, artifact.directory) });
        }
        const artifact = run.renderers.get(power_id);
        run.powers.set(power_id, { power_id, ...(icon_url ? { icon_url } : {}), title: power.title || power.name, ...(power.title_locales ? { title_locales: power.title_locales } : {}), description: power.description, generation: run.generation, renderers, ...(selected_renderer && artifact ? { selected_renderer, entry: artifact.entry, styles: artifact.styles } : {}) });
      }
      // ready 可能有数据库副作用，但此时所有资源已接管、执行门禁关闭且目录不可见。
      const town = get_town(this.options.city);
      for (const downtown of contributions.downtowns ?? []) {
        await downtown.ready();
        const downtown_id = power_source_entry_id(record.power_id, "downtown", downtown.id);
        const remove_guard = downtown.guard_requests(() => run.gate.acquire(`downtown:${downtown_id}`));
        run.cleanup.set(downtown, async () => { await downtown.dispose(); remove_guard(); });
        town.add(downtown_id, downtown, { name: downtown.name, auth_scope_id: `power:${randomUUID()}`, durable: false });
        run.town_downtown_ids.push(downtown_id);
      }
      await run.gate.lifecycle(async () => await run.power_batch!.initialize());
      const model_references = new Map<ModelClient, ModelClient>();
      for (const model of contributions.models ?? []) {
        const source_id = power_source_entry_id(record.power_id, "model", model.id);
        const guarded: ModelClient = {
          id: model.id, binding_id: model.binding_id, name: model.name, context_window: model.context_window, model_stream_policy: model.model_stream_policy,
          stream: async (call, signal) => {
            const release = run.gate.acquire(`model:${source_id}`);
            try { return track_power_source_stream(await model.stream(call, signal), release, signal); }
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
      for (const power of contributions.powers ?? []) {
        const id = record.power_id;
        run.power_ids.push(id);
        // 实例已由 City batch 接管，发布阶段不再执行异步初始化。
      }
      for (const agent of contributions.agents ?? []) {
        const id = power_source_entry_id(record.power_id, "agent", agent.id);
        const model = agent.behavior.model;
        this.agent_owners.set(id, record.power_id);
        this.options.catalog.agents.set(id, { ...agent, id, behavior: { ...agent.behavior, ...(model && model_references.has(model) ? { model: model_references.get(model)! } : {}) } });
        run.agent_ids.push(id);
      }
      for (const downtown of contributions.downtowns ?? []) {
        const id = power_source_entry_id(record.power_id, "downtown", downtown.id);
        this.options.catalog.downtowns.set(id, downtown);
        run.downtown_ids.push(id);
      }
      run.power_batch.publish();
      this.options.refresh_agents?.(record.power_id);
      run.published = true;
      run.gate.open();
      this.options.invalidate({ kind: "power", id: record.power_id, operation: "updated" });
      return { powers: run.power_ids.length, agents: run.agent_ids.length, models: run.model_ids.length, downtowns: run.downtown_ids.length };
    } catch (error) {
      controller.abort();
      // 新运行未曾发布，不存在合法在途调用；失败清理仍需按唯一 owner 释放。
      try { await this.release(record.power_id); } catch (cleanup_error) { throw new AggregateError([error, cleanup_error], error instanceof Error ? error.message : String(error)); }
      throw error;
    }
  }
}

/** Power仅使用 City 唯一 Town，不读取全局连接或创建平行目录。 */
function get_town(city: import("../../city/runtime/City.js").City) { return city.town; }

/** 在初始化或发布任何条目前校验全部导出与各类型本地 ID。 */
function validate_power_contributions(value: unknown): PowerModule {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new PowerSourceFailure("exports_invalid", "Entry must default export a contributions object or one configuration function", "load", 2);
  const contributions = value as PowerModule;
  if (Object.keys(value).some((key) => !["powers", "agents", "models", "downtowns"].includes(key))) throw new PowerSourceFailure("exports_invalid", "Power source contains unknown export fields", "load", 2);
  let total = 0;
  for (const kind of ["powers", "agents", "models", "downtowns"] as const) {
    const entries = contributions[kind];
    if (entries === undefined) continue;
    if (!Array.isArray(entries)) throw new PowerSourceFailure("exports_invalid", `${kind} must be an array`, "load", 2);
    const ids = new Set<string>();
    for (const entry of entries) {
      const id = kind === "powers" ? (entry as NonNullable<PowerModule["powers"]>[number])?.name : (entry as { /** 原始本地条目身份。 */ id?: string })?.id;
      if (typeof id !== "string" || !id.trim() || ids.has(id)) throw new PowerSourceFailure("duplicate_or_invalid_id", `${kind} requires unique nonempty local IDs`, "load", 2);
      ids.add(id);
      if (kind === "powers" && (typeof entry.compile_tool !== "function" || typeof entry.compile_hooks !== "function")) throw new PowerSourceFailure("exports_invalid", "Power must implement the SDK Power protocol", "load", 2);
      if (kind === "models" && (typeof entry.stream !== "function" || !Number.isSafeInteger(entry.context_window) || Number(entry.context_window) <= 0)) throw new PowerSourceFailure("exports_invalid", "Text models require stream() and a positive context_window", "load", 2);
      if (kind === "downtowns" && !(entry instanceof Downtown)) throw new PowerSourceFailure("sdk_incompatible", "Downtown must use the host SDK instance", "load", 2);
      if (kind === "agents") {
        const behavior = entry.behavior;
        if (!behavior || typeof behavior !== "object" || Object.keys(behavior).some((key) => !["instruction", "tools", "hooks", "session_class", "session_composer", "model"].includes(key))) throw new PowerSourceFailure("exports_invalid", "Agent definition must provide only supported behavior fields", "load", 2);
      }
      total++;
    }
  }
  if (!total) throw new PowerSourceFailure("exports_empty", "This contributions exports no loadable capabilities", "load", 2);
  return contributions;
}
