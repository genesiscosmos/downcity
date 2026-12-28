/**
 * 本地产品的 Block 目录与附属能力组合根。City 和数据根由产品显式提供；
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
import type { BlockSourceCatalog } from "../types/BlockSourceHost.js";
import type { BlockModule } from "../types/BlockModule.js";
import { get_local_block_path } from '../runtime/LocalPaths.js';
import { read_block_manifest, resolve_block_entry, has_worker_manifest } from "./BlockManifest.js";
import { BlockSourceSecrets } from "./BlockSourceSecrets.js";
import { BlockSourceHost } from "./BlockSourceHost.js";
import { BlockSourceManager } from "./BlockSourceManager.js";
import { BlockSourceRepository } from "../repositories/BlockSourceRepository.js";
import { BlockSourceService } from "./BlockSourceService.js";
import { BlockSourceModelRegistry } from "./BlockSourceModelRegistry.js";
import { resolve_block_source_host_modules } from "./BlockSourceModules.js";
import { BlockSourceFailure } from "./BlockSourceError.js";

/** 扩展使用已注册的模型句柄，宿主负责解析配置地址。 */
type LocalAgentDefaults = Partial<AgentOptions> & AgentBehavior;

/** 每个产品根只装配一份；构造不执行作者代码，attach 连接 City 后才能加载 Block。 */
export class LocalBlockPlatform {
  readonly catalog: BlockSourceCatalog = { agents: new Map(), downtowns: new Map(), models: new BlockSourceModelRegistry() };
  readonly repository: BlockSourceRepository;
  readonly service: BlockSourceService;
  readonly manager: BlockSourceManager;
  private runtime?: BlockSourceHost;
  private invalidate: (change: import("../resources/types/ResourceChange.js").ResourceChange) => void = () => {};
  private city?: City;
  private readonly reserved_block_ids = new Set<string>();
  private readonly agent_defaults = new Map<string, LocalAgentDefaults>();

  constructor(readonly root_path: string, private readonly agents: AgentRepository, private readonly renderer_protocols: readonly string[] = []) {
    this.repository = new BlockSourceRepository(root_path, true);
    this.manager = new BlockSourceManager(this.repository, { root_path, assert_block_id: (block_id) => {
      if (this.reserved_block_ids.has(block_id) || this.city?.blocks.get(block_id)) throw new BlockSourceFailure("block_id_conflict", `Block ID conflict: ${block_id}`, "source", 2);
    }, changed: (change) => this.invalidate(change), host_modules: resolve_block_source_host_modules(), runtime: {
      active_snapshot: (id) => this.runtime?.active_snapshot(id) ?? null,
      warnings: (id) => this.runtime?.warnings(id) ?? [],
      close_gate: async (id) => await this.require_runtime().close_gate(id),
      release: async (id) => await this.require_runtime().release(id),
      load: async (record, filename) => await this.require_runtime().load(record, filename),
    } });
    this.service = new BlockSourceService(this.manager, this);
  }

  /** 先连接 Block 运行端口，再加载目录；产品随后恢复依赖已发布行为定义的 Agent。 */
  attach(city: City, invalidate: (change: import("../resources/types/ResourceChange.js").ResourceChange) => void): void {
    if (this.runtime) throw new Error("Local Block platform is already attached");
    this.city = city;
    this.invalidate = invalidate;
    this.runtime = new BlockSourceHost({ city, renderer_protocols: this.renderer_protocols, catalog: this.catalog, host_modules: resolve_block_source_host_modules(), invalidate, refresh_agents: (block_id) => this.refresh_agents(block_id), secret: async (block_id, version, name) => (await new BlockSourceSecrets(this.root_path).read(block_id, version))[name], assert_idle: async (block_id) => {
      // Downtown 连接由 City Town 独立登记；Block 卸载只检查自身执行租约，不读取全局当前连接。
      for (const config of this.agents.list()) {
        if (typeof config.execution?.definition_id !== "string" || this.runtime?.agent_owner(config.execution.definition_id) !== block_id) continue;
        const agent = city.agents.get(config.agent_id);
        if (agent?.sessions.has_live_execution()) throw new BlockSourceFailure("block_busy", "An Agent using this Block has active work", "dispose", 4, { agent_id: agent.id });
      }
    } });
  }

  /** Reserve product-supplied Block identities before editable directories are admitted. */
  reserve_block_ids(block_ids: readonly string[]): void {
    for (const block_id of block_ids) this.reserved_block_ids.add(block_id);
  }

  /** Product adapter for city.blocks.load_directory; explicit roots only, no home scanning. */
  async load_directory(directory: string): Promise<void> {
    const collection = path.resolve(this.root_path, "blocks");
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
          const source = await fs.access(path.join(root, "src", "block.ts")).then(() => true, () => false);
          const manifest = await fs.access(path.join(root, "block.json")).then(() => true, () => false);
          if (record || source || manifest) await this.load_directory(root);
        } catch (error) { errors.push(error); }
      }
      if (errors.length) throw new AggregateError(errors, "Some Blocks failed to load; inspect their runtime diagnostics");
      return;
    }
    const block_id = path.basename(requested);
    if (this.reserved_block_ids.has(block_id)) {
      const source = await fs.access(path.join(requested, "src", "block.ts")).then(() => true, () => false);
      const record = this.repository.get(block_id);
      const manifest = await fs.access(path.join(requested, "block.json")).then(() => true, () => false);
      if (source || manifest || record) throw new BlockSourceFailure("block_id_conflict", `Block ID conflicts with a product-supplied Block: ${block_id}`, "source", 2);
      return;
    }
    const record = requested === path.join(collection, block_id) ? this.repository.get(block_id) : null;
    if (!record) {
      if (requested === path.join(collection, block_id) && (await this.city?.projects.owns_directory(block_id) || await has_worker_manifest(requested))) {
        throw new BlockSourceFailure("block_id_conflict", "Worker projects require preview and approval", "source", 2);
      }
      const result = await this.manager.add(requested);
      if (result.error) throw new BlockSourceFailure(result.error.code, result.error.message, result.error.stage);
      return;
    }
    if (this.runtime?.active_snapshot(block_id)) return;
    if (!record.target_snapshot) {
      const result = await this.manager.reload(block_id);
      if (result.error) throw new BlockSourceFailure(result.error.code, result.error.message, result.error.stage);
      return;
    }
    const result = await this.manager.restore_block(block_id);
    if (result.error) throw new BlockSourceFailure(result.error.code, result.error.message, result.error.stage);
  }

  /** Reload completes build preparation and backend/UI generation replacement together. */
  async reload(block_id: string): Promise<void> {
    const result = await this.manager.reload(block_id);
    if (result.error) throw new BlockSourceFailure(result.error.code, result.error.message, result.error.stage);
  }

  /** 初始化完成的同源 Block/UI 目录。 */
  block_catalog() { return this.runtime?.block_catalog() ?? []; }

  /** Snapshot active generations and failed registrations together, without source paths. */
  async source_catalog() {
    const entries = this.manager.list().map(({ block_id, name, status, error }) => ({ block_id, name, status, message: error?.message }));
    return { entries, views: this.block_catalog() };
  }

  /** Resolve Markdown only from the current registered source, never from a client path. */
  async source_readme(id: string) {
    if (!this.manager.list().some(item => item.block_id === id)) throw new Error('Unknown Block source');
    const root = get_local_block_path(this.root_path, id);
    try {
      const manifest = await read_block_manifest(root);
      const file = await resolve_block_entry(root, manifest.readme ?? 'README.md');
      if (!file.toLowerCase().endsWith('.md')) throw new Error('Block README must be a Markdown file');
      return await fs.readFile(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
      throw error;
    }
  }

  /** Preserve response status, MIME and binary content over JSON IPC. */
  async source_resource(id: string, generation: string, resource: string, protocol: string | null) {
    if (![id, generation, resource].every(value => typeof value === 'string' && value.length > 0)
      || (protocol !== null && typeof protocol !== 'string')) throw new Error('Invalid Block resource');
    const response = protocol === null ? await this.asset_resource(id, generation, resource)
      : await this.renderer_resource(id, protocol, generation, resource);
    return { status: response.status, headers: Object.fromEntries(response.headers.entries()),
      body: Buffer.from(await response.arrayBuffer()).toString('base64') };
  }


  /** 仅当前代次可访问编译资产。 */
  async renderer_resource(block_id: string, protocol_id: string, generation: string, resource: string): Promise<Response> { return await this.require_runtime().renderer_resource(block_id, protocol_id, generation, resource); }

  /** Read a generation-bound declared Block icon without exposing source files. */
  async asset_resource(block_id: string, generation: string, resource: string): Promise<Response> { return await this.require_runtime().asset_resource(block_id, generation, resource); }

  /** UI 动作必须携带该页面的原运行代次，不允许旧页面调用新实例。 */
  async invoke_renderer(block_id: string, protocol_id: string, generation: string, surface: "mainview" | "config", action: string, input?: import("../../block/index.js").BlockJsonValue) { return await this.require_runtime().invoke_renderer(block_id, protocol_id, generation, surface, action, input); }

  /** 返回Block 提供的连接目录；没有 selected 字段，避免形成全局连接绑定。 */
  connections() {
    return { items: [...this.catalog.downtowns].map(([entry_id, downtown]) => ({ entry_id, name: downtown.name, url: downtown.url, source: "block" as const })), unavailable: false };
  }

  /** Block 提供的连接不能被切换为全局当前 Downtown；调用者应直接选择 Town 来源。 */
  select_connection(_entry_id: string | null): never {
    throw new BlockSourceFailure("connection_selection_removed", "BlockSource connections are selected by Town model or service source", "source", 2);
  }

  /** Block 提供的模型永不回退到 Downtown。句柄每次执行解析当前目录代次。 */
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
      if (!current) throw new BlockSourceFailure("agent_definition_unavailable", "The Agent definition's Block is unavailable", "load");
      return this.require_runtime().acquire(this.owner_block_id(id), `agent:${config.agent_id}`);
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
  private refresh_agents(block_id: string): void {
    for (const config of this.agents.list()) {
      if (typeof config.execution?.definition_id !== "string" || this.runtime?.agent_owner(config.execution.definition_id) !== block_id) continue;
      const agent = this.city?.agents.get(config.agent_id);
      if (!agent) continue;
      const behavior = this.agent_behavior(config, this.agent_defaults.get(config.agent_id) ?? {});
      agent.reconfigure_behavior(behavior);
    }
  }

  private owner_block_id(entry_id: string): string {
    const block_id = this.require_runtime().agent_owner(entry_id);
    if (!block_id) throw new BlockSourceFailure("entry_invalid", "Block contribution identity is unavailable", "load", 2);
    return block_id;
  }

  /** 供创建选择器展示真实已发布定义。 */
  definitions(): NonNullable<BlockModule["agents"]> { return [...this.catalog.agents.values()]; }

  /** 宿主退出时只释放运行，不改变持久启动目标。City 必须仍可执行 Block 清理。 */
  async dispose(): Promise<void> {
    if (!this.runtime) return;
    for (const record of this.repository.list().reverse()) {
      if (this.runtime.active_snapshot(record.block_id)) await this.runtime.close_gate(record.block_id);
      await this.runtime.release(record.block_id);
    }
  }

  private require_runtime(): BlockSourceHost {
    if (!this.runtime || !this.city) throw new BlockSourceFailure("host_unavailable", "BlockSource host is not initialized", "host", 5);
    return this.runtime;
  }
}
