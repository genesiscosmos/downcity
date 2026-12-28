/**
 * City 独占的 Block 生命周期与清理责任。
 *
 * 同 ID 修改按完整结算串行；取消通过队列外的 Controller 同步送达。
 * Registry 可见性与资源所有权分开：清理失败的记录继续占有 ID 和存储上下文，
 * 只有成功的释放步骤才标记完成。此处不抢占执行中的 Hook，也不提前放弃初始化。
 */
import { bind_instance_sessions } from "./InstanceSessionHost.js";
import { revoke_secrets } from "../../block/authoring/InstanceSecrets.js";
import { Block, assert_channel_origin, attach_city, revoke_city, attach_secrets } from "../../block/authoring/Block.js";
import { installations, instance_storage } from "../../block/authoring/InstanceStorage.js";
import { LocalStorageProvider } from "../../workspace/storage/LocalStorageProvider.js";
import { validate_block_definition } from "../../block/core/BlockCompiler.js";
import { get_logger } from "@downcity/agent";
import type { CityBlockBatch } from "../types/CityBlockBatch.js";
import type { CityBlockInput } from "@/city/types/CityBlock.js";
import type { CityBlockRecord, CityBlockRuntimeOptions } from "@/city/types/CityBlockRuntime.js";
import { block_origin } from "../../block/BlockOrigin.js";
import { block_manifest } from "../../block/core/BlockCatalog.js";
import type { BlockDefinition, CityBlockRegistration, BlockLifecycleContext, BlockSnapshot } from "@/block/index.js";
import type { BlockRegistry } from "@/block/core/BlockRegistry.js";

/** 生命周期所需的同一 City 端口，不创建第二份 Registry 或实例事实源。 */
interface CityBlockLifecycleOptions {
  /** 当前 City 的统一执行宿主。 */
  readonly host: import("../../block/types/BlockCallSite.js").BlockRuntimeHost;
  /** City 唯一的存储和宿主配置。 */
  readonly runtime: CityBlockRuntimeOptions;
  /** City 唯一的执行 Registry，移除时先撤销能力再清理资源。 */
  readonly registry: BlockRegistry;
  /** 为新记录创建稳定上下文，包含该次初始化的取消信号。 */
  readonly create_context: (record: Pick<CityBlockRecord, "block_id" | "logger" | "host_actions" | "config_actions" | "initialization_abort">, storage: BlockLifecycleContext["storage"]) => BlockLifecycleContext;
  /** Registry 改变后原子发布能力。 */
  readonly changed: () => void;
  /** Block 资源清理成功后释放可信执行配置。 */
  readonly release_profiles: (block_id: string) => void;
}

/** 持有全部实例、失败投影、串行链和在途初始化取消句柄。 */
export class CityBlockLifecycle {
  /** 尚未完成清理的唯一实例，包括不可执行的失败记录。 */
  readonly records = new Map<string, CityBlockRecord>();
  /** 清理已完成的初始化失败仅保留诊断，不再持有实例资源。 */
  readonly failed_snapshots = new Map<string, BlockSnapshot>();
  /** 同 ID 完整修改的串行链。 */
  private readonly chains = new Map<string, Promise<void>>();
  /** 从提交时开始登记，覆盖尚未进入串行链的初始化。 */
  private readonly pending = new Map<string, Set<AbortController>>();
  /** 关闭等待全部已提交生命周期结算，单项失败不污染屏障。 */
  settlement: Promise<void> = Promise.resolve();
  /** 关闭后拒绝新登记和执行，失败释放仍允许重试。 */
  private status: "active" | "disposing" | "disposed" = "active";
  /** 并发关闭共享当前尝试，失败后清除以允许重试。 */
  private dispose_promise?: Promise<void>;

  constructor(private readonly options: CityBlockLifecycleOptions) {}

  /** 删除引用复核期间固定当前所有者集合，不阻塞任何普通 Block 调用。 */
  private membership_guards = 0;

  /** 只允许稳定空闲的集合获取；在途初始化/清理不等待、不取消。 */
  guard_membership(): () => void {
    this.assert_active();
    if (this.chains.size || this.pending.size || [...this.records.values()].some(record => record.staged)) throw new Error("resource_busy: Block membership is changing");
    this.membership_guards++;
    let released = false;
    return () => { if (!released) { released = true; this.membership_guards--; } };
  }

  private assert_membership_available(): void {
    if (this.membership_guards) throw new Error("resource_busy: Block membership is guarded");
  }

  /** 不等待同 ID 队列，立即取消指定或全部已提交的初始化。 */
  cancel_initialization(block_id?: string): void {
    const entries = block_id === undefined ? this.pending.values() : [this.pending.get(block_id.trim())];
    for (const controllers of entries) {
      for (const controller of controllers ?? []) controller.abort(new Error("City Block initialization cancelled"));
    }
  }

  /** 封闭新工作并同步取消初始化，已开始工作仍须结算。 */
  begin_shutdown(): void {
    if (this.status === "active") this.status = "disposing";
    this.cancel_initialization();
  }

  /** 拒绝关闭后新增生命周期或宿主执行。 */
  assert_active(): void {
    if (this.status !== "active") throw new Error(`City Block Runtime is ${this.status}`);
  }

  /** 提交初始化；Controller 在串行操作开始前就登记。 */
  add(input: CityBlockInput): Promise<void> {
    return this.submit(input, false);
  }

  /** 无长期资源的定义可原地更新；不可执行的旧实例必须先清理。 */
  refresh(input: CityBlockInput, expected?: BlockDefinition): Promise<void> {
    return this.submit(input, true, expected);
  }

  /** 共用提交边界，使取消同时覆盖 add 与不存在 ID 的 refresh。 */
  private submit(input: CityBlockInput, refresh: boolean, expected?: BlockDefinition): Promise<void> {
    this.assert_active();
    this.assert_membership_available();
    const registration = normalize_registration(input);
    const block_id = normalize_id(registration.block.name);
    const controller = new AbortController();
    const controllers = this.pending.get(block_id) ?? new Set<AbortController>();
    controllers.add(controller);
    this.pending.set(block_id, controllers);
    const operation = this.enqueue(block_id, async () => {
      this.assert_active();
      controller.signal.throwIfAborted();
      const existing = this.records.get(block_id);
      if (expected && existing?.block !== expected) throw new Error("block_instance_changed");
      if (refresh && existing) {
        this.assert_ready(existing);
        // 原地更新只能更换纯声明，不能让旧连接失去释放入口或跳过新版本初始化。
        // Worker 工程事件只有宿主提交回调，没有长期连接。注册表替换后订阅按实例重绑。
        if ([existing.block, registration.block].some(block => block instanceof Block || block.initialize || block.dispose ||
          (Object.keys(block.events ?? {}).length && block_origin(block).execution !== "worker"))) {
          throw new Error(`Stateful Block requires remove/add or directory reload: ${block_id}`);
        }
        existing.registration = registration;
        existing.block = registration.block;
        existing.updated_at = Date.now();
        await this.options.registry.register(existing.block);
        this.options.changed();
        return;
      }
      await this.add_block(block_id, registration, controller);
    }).finally(() => {
      controllers.delete(controller);
      if (controllers.size === 0 && this.pending.get(block_id) === controllers) this.pending.delete(block_id);
    });
    this.track(operation);
    return operation;
  }

  /** 接管全部实例与清理上下文，初始化和目录发布由独立检查点控制。 */
  prepare(inputs: readonly CityBlockInput[]): CityBlockBatch {
    this.assert_active();
    this.assert_membership_available();
    const registrations = inputs.map(normalize_registration);
    const ids = new Set<string>();
    for (const registration of registrations) {
      const id = normalize_id(registration.block.name);
      if (ids.has(id) || this.records.has(id)) throw new Error(`Block already exists in City: ${id}`);
      ids.add(id);
    }
    const records = registrations.map((registration) => this.create_record(registration, new AbortController()));
    for (const record of records) { record.staged = true; this.records.set(record.block_id, record); }
    let initialization: Promise<void> | undefined;
    let published = false;
    return {
      initialize: () => {
        this.assert_membership_available();
        initialization ??= (async () => {
          for (const record of records) { record.ready = this.initialize(record); await record.ready; }
        })();
        this.track(initialization);
        return initialization;
      },
      publish: () => {
        this.assert_active();
        this.assert_membership_available();
        if (published) return;
        for (const record of records) {
          if (record.state !== "ready" || this.records.get(record.block_id) !== record) throw new Error("Block batch has not initialized");
          record.initialization_abort.signal.throwIfAborted();
        }
        for (const record of records) record.staged = false;
        this.options.registry.register_batch(records.map((record) => record.block));
        published = true;
        this.options.changed();
      },
      dispose: async () => {
        this.assert_membership_available();
        for (const record of [...records].reverse()) {
          if (this.records.get(record.block_id) !== record) continue;
          await this.revoke(record); await this.cleanup(record);
        }
      },
    };
  }

  /** 同步分配唯一生命周期上下文，尚未运行 initialize。 */
  private create_record(registration: CityBlockRegistration, initialization_abort: AbortController): CityBlockRecord {
    const block_id = normalize_id(registration.block.name);
    const provider = this.options.runtime.storage;
    const installation = installations.get(registration.block);
    const segments = ["blocks", block_id, "data", installation ?? "shared"];
    const scope = provider.open_scope(segments);
    let records = scope.records;
    if (registration.block instanceof Block) {
      records ??= provider.records?.(...segments) ?? (provider instanceof LocalStorageProvider ? provider.runtime_records(segments) : undefined);
      attach_secrets(registration.block, this.options.runtime, this.options.runtime.host?.secrets?.({ block_id, installation: installation ?? null }));
      const storage = instance_storage({ path: scope.root_path, files: scope.files, records });
      Object.defineProperty(registration.block, "storage", { value: storage, configurable: true });
    }
    const logger = get_logger();
    logger.bind_storage(scope.files, scope.root_path);
    const host_actions: CityBlockRecord["host_actions"] = new Map();
    const config_actions: CityBlockRecord["config_actions"] = new Map();
    const lifecycle_context = this.options.create_context({ block_id, logger, host_actions, config_actions, initialization_abort }, Object.freeze({ path: scope.root_path, files: scope.files, ...(records ? { records } : {}) }));
    const instance = registration.block;
    if (instance instanceof Block) {
      const { runtime_access, city_id } = this.options.runtime;
      const registry = this.options.registry;
      const host = this.options.host;
      const version = installation && block_origin(instance).version;
      const channel = this.options.runtime.host?.channel_instances?.has(instance,
        installation && version ? { installation, version } : null) === true;
      const sessions = bind_instance_sessions(this.options.runtime, lifecycle_context.system, block_id, installation, initialization_abort.signal, channel);
      const interaction = channel
        ? this.options.runtime.interaction.channel(initialization_abort.signal, assert_channel_origin) : undefined;
      attach_city(instance, city_id, sessions, interaction, parent => ({
        get: id => registry.get(id),
        run_action: ({block, action, payload}) => {
          const lifetime = initialization_abort.signal;
          const abort_signal = parent ? AbortSignal.any([parent, lifetime]) : lifetime;
          abort_signal.throwIfAborted();
          return registry.dispatch({ host, site: { caller_block: block_id, abort_signal }, block, action, payload });
        },
      }), {
        get: id => runtime_access.get_agent(id), list: () => runtime_access.list_agents(),
      }, { list: () => runtime_access.list_workspaces() });
    }
    const current_time = Date.now();
    return { block_id, registration, block: instance, logger, lifecycle_context, host_actions, config_actions, initialization_abort, ready: Promise.resolve(), active_host_calls: 0, lifecycle_active: true, state: "initializing", registered_at: current_time, updated_at: current_time };
  }

  /** 等待真实初始化后发布；失败清理结算前始终保留实例所有权。 */
  private async add_block(block_id: string, registration: CityBlockRegistration, initialization_abort: AbortController): Promise<void> {
    const existing = this.records.get(block_id);
    if (existing) {
      this.assert_ready(existing);
      if (existing.block === registration.block) return;
      throw new Error(`Block already exists in City: ${block_id}`);
    }
    this.failed_snapshots.delete(block_id);
    const record = this.create_record(registration, initialization_abort);
    this.records.set(block_id, record);
    record.ready = this.initialize(record);
    void record.ready.catch(() => undefined);
    try {
      await record.ready;
      initialization_abort.signal.throwIfAborted();
      this.assert_active();
      await this.options.registry.register(record.block);
      // register 可等待旧 Hook 的既有结算；等待期间收到取消也不能迟到发布。
      initialization_abort.signal.throwIfAborted();
      this.assert_active();
      this.options.changed();
    } catch (error) {
      record.initialization_error = error;
      record.last_error = error_message(error);
      let failure = error;
      try {
        await this.revoke(record);
        await this.cleanup(record);
      } catch (cleanup_error) {
        failure = new AggregateError([error, cleanup_error], `City Block initialization cleanup failed: ${block_id}`);
      }
      if (this.records.get(block_id) !== record) {
        this.failed_snapshots.set(block_id, { ...to_block_snapshot(record), status: "error", last_error: error_message(failure) });
      }
      this.options.changed();
      throw failure;
    }
  }

  /** 取消立即送达，撤销及清理仍在同 ID 链内结算；失败可再次 remove。 */
  remove(block_id_input: string, expected?: BlockDefinition): Promise<boolean> {
    this.assert_active();
    this.assert_membership_available();
    const block_id = normalize_id(block_id_input);
    if (!expected) this.cancel_initialization(block_id);
    const operation = this.enqueue(block_id, async () => {
      const record = this.records.get(block_id);
      if (expected && record?.block !== expected) return false;
      if (!record) return this.failed_snapshots.delete(block_id);
      await this.revoke(record);
      await this.cleanup(record);
      this.failed_snapshots.delete(block_id);
      return true;
    });
    this.track(operation);
    return operation;
  }

  /** 可查询状态始终来自 City；失败实例与纯诊断投影不会重复。 */
  snapshots(): BlockSnapshot[] {
    return [...this.records.values()].filter((record) => !record.staged).map(to_block_snapshot).concat([...this.failed_snapshots.values()])
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  /** 当前实例只允许 ready 状态执行，失败清理不恢复可见性。 */
  assert_ready(record: CityBlockRecord): void {
    if (record.staged || record.state !== "ready") throw new Error(`Block is unavailable in City: ${record.block_id}: ${record.last_error || record.state}`);
  }

  /** 失败关闭可重试；成功清理的记录已移除，不会重复调用 dispose。 */
  async dispose(): Promise<void> {
    if (this.status === "disposed") return;
    this.begin_shutdown();
    if (!this.dispose_promise) {
      const operation = this.dispose_runtime();
      this.dispose_promise = operation;
      void operation.then(() => { this.status = "disposed"; }, () => {
        if (this.dispose_promise === operation) this.dispose_promise = undefined;
      });
    }
    await this.dispose_promise;
  }

  /** 全部初始化结算后按逆序清理，失败保留记录与上下文。 */
  private async dispose_runtime(): Promise<void> {
    await this.settlement;
    const errors: unknown[] = [];
    for (const record of [...this.records.values()].reverse()) {
      try { await this.revoke(record); await this.cleanup(record); }
      catch (error) { errors.push(error); }
    }
    this.options.changed();
    if (errors.length) throw new AggregateError(errors, "City Block Runtime shutdown failed");
    this.failed_snapshots.clear();
  }

  /** 已接受的初始化完整结算，取消后不发布 ready。 */
  private async initialize(record: CityBlockRecord): Promise<void> {
    try {
      record.initialization_abort.signal.throwIfAborted();
      await record.block.initialize?.(record.lifecycle_context);
      record.initialization_abort.signal.throwIfAborted();
      record.state = "ready";
    } catch (error) {
      record.state = "error";
      record.initialization_error = error;
      record.last_error = error_message(error);
      throw error;
    } finally { record.updated_at = Date.now(); }
  }

  /** 先封闭宿主执行，再使用 Registry 原有 Hook 结算语义撤销能力。 */
  private async revoke(record: CityBlockRecord): Promise<void> {
    record.state = "disposing";
    record.initialization_abort.abort(new Error('block_instance_released'));
    record.updated_at = Date.now();
    this.options.changed();
    try { await this.options.registry.unregister(record.block_id); }
    catch (error) { this.cleanup_failed(record, error); throw error; }
    this.options.changed();
  }

  /** 真实工作及宿主管理调用结算后才释放；成功步骤在重试时跳过。 */
  private async cleanup(record: CityBlockRecord): Promise<void> {
    await record.ready.catch(() => undefined);
    if (record.active_host_calls > 0) {
      record.host_calls_idle ??= new Promise<void>((resolve) => { record.resolve_host_calls_idle = resolve; });
      await record.host_calls_idle;
    }
    try {
      if (record.lifecycle_active) {
        record.initialization_abort.abort(new Error('block_instance_released'));
        revoke_city(record.block);
        revoke_secrets(record.block);
        await record.block.dispose?.(record.lifecycle_context);
        record.lifecycle_active = false;
      }
      this.options.release_profiles(record.block_id);
      if (this.records.get(record.block_id) === record) this.records.delete(record.block_id);
    } catch (error) {
      this.cleanup_failed(record, error);
      throw error;
    } finally { record.updated_at = Date.now(); }
  }

  /** 保留首个清理失败原始原因，最近一次失败仍可由 last_error 查询。 */
  private cleanup_failed(record: CityBlockRecord, error: unknown): void {
    record.cleanup_error ??= error;
    record.last_error = error_message(error);
    record.state = "cleanup_failed";
    record.updated_at = Date.now();
    this.options.changed();
  }

  /** 生命周期失败只影响调用者；关闭仍等待所有已接受任务。 */
  track(operation: Promise<unknown>): void {
    this.settlement = Promise.all([this.settlement, operation.then(() => undefined, () => undefined)]).then(() => undefined);
  }

  /** 同 ID 串行链包含初始化、能力撤销和清理的全部结算。 */
  private enqueue<TResult>(block_id: string, operation: () => Promise<TResult>): Promise<TResult> {
    const previous = this.chains.get(block_id);
    const result = previous ? previous.then(operation, operation) : operation();
    const settled = result.then(() => undefined, () => undefined);
    this.chains.set(block_id, settled);
    void settled.then(() => { if (this.chains.get(block_id) === settled) this.chains.delete(block_id); });
    return result;
  }
}

/** 内部记录的稳定诊断投影，原始异常对象仅由 City 持有。 */
function to_block_snapshot(record: CityBlockRecord): BlockSnapshot {
  return {
    ...block_manifest(record.block), name: record.block_id,
    status: record.state, registered_at: record.registered_at, updated_at: record.updated_at,
    ...(record.last_error ? { last_error: record.last_error } : {}),
    ...(record.initialization_error !== undefined ? { initialization_error: error_message(record.initialization_error) } : {}),
    ...(record.cleanup_error !== undefined ? { cleanup_error: error_message(record.cleanup_error) } : {}),
  };
}

/** 聚合失败保留每个原因的可展示文本。 */
function error_message(error: unknown): string {
  if (error instanceof AggregateError) return error.errors.map(error_message).join("; ") || error.message;
  return error instanceof Error ? error.message : String(error);
}

/** 统一直接 Block 与注册项输入。 */
function normalize_registration(input: CityBlockInput): CityBlockRegistration {
  validate_block_definition("block" in input ? input.block : input);
  if ("block" in input) return input;
  return { block: input, readme: "", has_config: false, has_mainview: false };
}

/** 拒绝空的生命周期标识。 */
function normalize_id(value: string): string {
  const id = String(value || "").trim();
  if (!id) throw new Error("block_id is required");
  return id;
}
