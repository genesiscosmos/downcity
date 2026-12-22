/**
 * 本地产品的 Power 目录与附属能力组合根。City 和数据根由产品显式提供；
 * CLI 与 Desktop 复用目录加载、运行恢复、模型解析与管理操作。
 */
import fs from "node:fs/promises";
import path from "node:path";
import { is_model_reference, type ModelReference } from "@downcity/type";
import type { AgentBehavior, AgentOptions } from "@downcity/agent";
import type { ModelClient } from "@downcity/type";
import type { CityCore as City } from "../../city/runtime/CityCore.js";
import type { AgentRepository } from "../repositories/AgentRepository.js";
import type { LocalAgentConfig } from "../types/LocalConfig.js";
import type { PowerSourceCatalog } from "../types/PowerSourceHost.js";
import type { PowerModule } from "../types/PowerModule.js";
import { has_worker_manifest } from "./PowerManifest.js";
import { PowerSourceSecrets } from "./PowerSourceSecrets.js";
import { PowerSourceHost } from "./PowerSourceHost.js";
import { PowerSourceManager } from "./PowerSourceManager.js";
import { PowerSourceRepository } from "../repositories/PowerSourceRepository.js";
import { PowerSourceService } from "./PowerSourceService.js";
import { PowerSourceModelRegistry } from "./PowerSourceModelRegistry.js";
import { resolve_power_source_host_modules } from "./PowerSourceModules.js";
import { PowerSourceFailure } from "./PowerSourceError.js";

/** 扩展使用已注册的模型句柄，宿主负责解析配置地址。 */
type LocalAgentDefaults = Partial<AgentOptions> & AgentBehavior;

/** 每个产品根只装配一份；构造不执行作者代码，attach 连接 City 后才能加载 Power。 */
export class LocalPowerPlatform {
  readonly catalog: PowerSourceCatalog = { agents: new Map(), downtowns: new Map(), models: new PowerSourceModelRegistry() };
  readonly repository: PowerSourceRepository;
  readonly service: PowerSourceService;
  readonly manager: PowerSourceManager;
  private runtime?: PowerSourceHost;
  private invalidate: (change: import("../resources/types/ResourceChange.js").ResourceChange) => void = () => {};
  private city?: City;
  private readonly reserved_power_ids = new Set<string>();
  private readonly agent_defaults = new Map<string, LocalAgentDefaults>();

  constructor(readonly root_path: string, private readonly agents: AgentRepository, private readonly renderer_protocols: readonly string[] = []) {
    this.repository = new PowerSourceRepository(root_path, true);
    this.manager = new PowerSourceManager(this.repository, { root_path, assert_power_id: (power_id) => {
      if (this.reserved_power_ids.has(power_id) || this.city?.powers.get(power_id)) throw new PowerSourceFailure("power_id_conflict", `Power ID conflict: ${power_id}`, "source", 2);
    }, changed: (change) => this.invalidate(change), host_modules: resolve_power_source_host_modules(), runtime: {
      active_snapshot: (id) => this.runtime?.active_snapshot(id) ?? null,
      warnings: (id) => this.runtime?.warnings(id) ?? [],
      close_gate: async (id) => await this.require_runtime().close_gate(id),
      release: async (id) => await this.require_runtime().release(id),
      load: async (record, filename) => await this.require_runtime().load(record, filename),
    } });
    this.service = new PowerSourceService(this.manager, this);
  }

  /** 先连接 Power 运行端口，再加载目录；产品随后恢复依赖已发布行为定义的 Agent。 */
  attach(city: City, invalidate: (change: import("../resources/types/ResourceChange.js").ResourceChange) => void): void {
    if (this.runtime) throw new Error("Local Power platform is already attached");
    this.city = city;
    this.invalidate = invalidate;
    this.runtime = new PowerSourceHost({ city, renderer_protocols: this.renderer_protocols, catalog: this.catalog, host_modules: resolve_power_source_host_modules(), invalidate, refresh_agents: (power_id) => this.refresh_agents(power_id), secret: async (power_id, version, name) => (await new PowerSourceSecrets(this.root_path).read(power_id, version))[name], assert_idle: async (power_id) => {
      // Downtown 连接由 City Town 独立登记；Power 卸载只检查自身执行租约，不读取全局当前连接。
      for (const config of this.agents.list()) {
        if (typeof config.execution?.definition_id !== "string" || this.runtime?.agent_owner(config.execution.definition_id) !== power_id) continue;
        const agent = city.agents.get(config.agent_id);
        if (agent?.sessions.has_live_execution()) throw new PowerSourceFailure("power_busy", "An Agent using this Power has active work", "dispose", 4, { agent_id: agent.id });
      }
    } });
  }

  /** Reserve product-supplied Power identities before editable directories are admitted. */
  reserve_power_ids(power_ids: readonly string[]): void {
    for (const power_id of power_ids) this.reserved_power_ids.add(power_id);
  }

  /** Product adapter for city.powers.load_directory; explicit roots only, no home scanning. */
  async load_directory(directory: string): Promise<void> {
    const collection = path.resolve(this.root_path, "powers");
    const requested = path.resolve(directory);
    if (requested === collection) {
      const entries = await fs.readdir(collection, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return [];
        throw error;
      });
      const errors: unknown[] = [];
      for (const entry of entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).sort((left, right) => left.name.localeCompare(right.name))) {
        try {
          const root = path.join(collection, entry.name);
          const record = this.repository.get(entry.name);
          if (record?.status === "removed") continue;
          // Worker 副本不是本机扩展发现源。保留已有独立登记的宿主实例，不让草稿新增第二个执行入口。
          if (!record && (await this.city?.projects.owns_directory(entry.name) || await has_worker_manifest(root))) continue;
          const source = await fs.access(path.join(root, "src", "power.ts")).then(() => true, () => false);
          const manifest = await fs.access(path.join(root, "power.json")).then(() => true, () => false);
          if (record || source || manifest) await this.load_directory(root);
        } catch (error) { errors.push(error); }
      }
      if (errors.length) throw new AggregateError(errors, "Some Powers failed to load; inspect their runtime diagnostics");
      return;
    }
    const power_id = path.basename(requested);
    if (this.reserved_power_ids.has(power_id)) {
      const source = await fs.access(path.join(requested, "src", "power.ts")).then(() => true, () => false);
      const record = this.repository.get(power_id);
      const manifest = await fs.access(path.join(requested, "power.json")).then(() => true, () => false);
      if (source || manifest || record) throw new PowerSourceFailure("power_id_conflict", `Power ID conflicts with a product-supplied Power: ${power_id}`, "source", 2);
      return;
    }
    const record = requested === path.join(collection, power_id) ? this.repository.get(power_id) : null;
    if (!record) {
      if (requested === path.join(collection, power_id) && (await this.city?.projects.owns_directory(power_id) || await has_worker_manifest(requested))) {
        throw new PowerSourceFailure("power_id_conflict", "Worker projects require preview and approval", "source", 2);
      }
      const result = await this.manager.add(requested);
      if (result.error) throw new PowerSourceFailure(result.error.code, result.error.message, result.error.stage);
      return;
    }
    if (this.runtime?.active_snapshot(power_id)) return;
    if (!record.target_snapshot) {
      const result = await this.manager.reload(power_id);
      if (result.error) throw new PowerSourceFailure(result.error.code, result.error.message, result.error.stage);
      return;
    }
    const result = await this.manager.restore_power(power_id);
    if (result.error) throw new PowerSourceFailure(result.error.code, result.error.message, result.error.stage);
  }

  /** Reload completes build preparation and backend/UI generation replacement together. */
  async reload(power_id: string): Promise<void> {
    const result = await this.manager.reload(power_id);
    if (result.error) throw new PowerSourceFailure(result.error.code, result.error.message, result.error.stage);
  }

  /** 初始化完成的同源 Power/UI 目录。 */
  power_catalog() { return this.runtime?.power_catalog() ?? []; }

  /** 仅当前代次可访问编译资产。 */
  async renderer_resource(power_id: string, protocol_id: string, generation: string, resource: string): Promise<Response> { return await this.require_runtime().renderer_resource(power_id, protocol_id, generation, resource); }

  /** Read a generation-bound declared Power icon without exposing source files. */
  async asset_resource(power_id: string, generation: string, resource: string): Promise<Response> { return await this.require_runtime().asset_resource(power_id, generation, resource); }

  /** UI 动作必须携带该页面的原运行代次，不允许旧页面调用新实例。 */
  async invoke_renderer(power_id: string, protocol_id: string, generation: string, surface: "mainview" | "config", action: string, input?: import("../../power/index.js").PowerJsonValue) { return await this.require_runtime().invoke_renderer(power_id, protocol_id, generation, surface, action, input); }

  /** 返回Power 提供的连接目录；没有 selected 字段，避免形成全局连接绑定。 */
  connections() {
    return { items: [...this.catalog.downtowns].map(([entry_id, downtown]) => ({ entry_id, name: downtown.name, url: downtown.url, source: "power" as const })), unavailable: false };
  }

  /** Power 提供的连接不能被切换为全局当前 Downtown；调用者应直接选择 Town 来源。 */
  select_connection(_entry_id: string | null): never {
    throw new PowerSourceFailure("connection_selection_removed", "PowerSource connections are selected by Town model or service source", "source", 2);
  }

  /** Power 提供的模型永不回退到 Downtown。句柄每次执行解析当前目录代次。 */
  model(model: ModelReference): ModelClient | undefined {
    if (!("client" in model) || !this.catalog.models.owns(model.client)) return undefined;
    const client = this.catalog.models.handle(model.client);
    return client.id === model.id ? client : undefined;
  }

  /** 创建新 Agent 前解析定义并只返回行为，不接管身份或存储。 */
  behavior(config: LocalAgentConfig): LocalAgentDefaults {
    const id = config.execution?.definition_id;
    if (typeof id !== "string") return {};
    const definition = this.catalog.agents.get(id);
    const acquire_execution = () => {
      const current = this.catalog.agents.get(id);
      if (!current) throw new PowerSourceFailure("agent_definition_unavailable", "The Agent definition's Power is unavailable", "load");
      return this.require_runtime().acquire(this.owner_power_id(id), `agent:${config.agent_id}`);
    };
    // 缺失定义仍能恢复身份和历史；只有执行入口报不可用。
    return { ...(definition?.behavior ?? {}), acquire_execution };
  }

  /** 保存产品默认工具等装配输入，用于重载时更新原 Agent 而不新建身份。 */
  agent_behavior(config: LocalAgentConfig, defaults: LocalAgentDefaults): LocalAgentDefaults {
    this.agent_defaults.set(config.agent_id, defaults);
    const behavior = this.behavior(config);
    return { ...defaults, ...behavior, instruction: config.instruction || behavior.instruction || defaults.instruction, tools: { ...defaults.tools, ...behavior.tools }, model: is_model_reference(config.execution?.model) ? this.model(config.execution.model) ?? defaults.model : behavior.model ?? defaults.model };
  }

  /** 同步发布点更新行为；Session ID/存储不变，旧运行引用不得复用。 */
  private refresh_agents(power_id: string): void {
    for (const config of this.agents.list()) {
      if (typeof config.execution?.definition_id !== "string" || this.runtime?.agent_owner(config.execution.definition_id) !== power_id) continue;
      const agent = this.city?.agents.get(config.agent_id);
      if (!agent) continue;
      const behavior = this.agent_behavior(config, this.agent_defaults.get(config.agent_id) ?? {});
      agent.reconfigure_behavior(behavior);
    }
  }

  private owner_power_id(entry_id: string): string {
    const power_id = this.require_runtime().agent_owner(entry_id);
    if (!power_id) throw new PowerSourceFailure("entry_invalid", "Power contribution identity is unavailable", "load", 2);
    return power_id;
  }

  /** 供创建选择器展示真实已发布定义。 */
  definitions(): NonNullable<PowerModule["agents"]> { return [...this.catalog.agents.values()]; }

  /** 宿主退出时只释放运行，不改变持久启动目标。City 必须仍可执行 Power 清理。 */
  async dispose(): Promise<void> {
    if (!this.runtime) return;
    for (const record of this.repository.list().reverse()) {
      if (this.runtime.active_snapshot(record.power_id)) await this.runtime.close_gate(record.power_id);
      await this.runtime.release(record.power_id);
    }
  }

  private require_runtime(): PowerSourceHost {
    if (!this.runtime || !this.city) throw new PowerSourceFailure("host_unavailable", "PowerSource host is not initialized", "host", 5);
    return this.runtime;
  }
}
