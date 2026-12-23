/**
 * Block 来源操作协调器。共享 CLI/Desktop 同一持久协议，不自取根租约、不创建 City。
 * 源码准备与入口执行分离；切换目标先原子写入 Block 自有记录，重启依据该目标而非文件时间恢复。
 */
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { BlockRepository } from "../repositories/BlockRepository.js";
import { with_block_source_update } from "./BlockSourceUpdate.js";
import { import_block_source } from "./BlockSourceInstall.js";
import { BlockSourceRepository } from "../repositories/BlockSourceRepository.js";
import type { BlockSourceRecord, BlockSourceResult, BlockSourceManagerOptions, BlockOrigin, BlockSourceConfigurationView } from "../types/BlockSource.js";
import { normalize_block_source, resolve_block_source_ref } from "./BlockOrigin.js";
import { prepare_block_source_snapshot, verify_block_source_snapshot } from "./BlockSourceCompiler.js";
import { BlockSourceConfigurationRequest } from "./BlockSourceConfiguration.js";
import { BlockSourceSecrets } from "./BlockSourceSecrets.js";
import { BlockSourceFailure, block_source_error } from "./BlockSourceError.js";

/** 一份数据根只装配一份实例，跨进程互斥由外层租约保证。 */
export class BlockSourceManager {
  /** 关闭请求入口与占用检查期间也必须拒绝同Block操作。 */
  private readonly operations = new Set<string>();
  /** 来源解析尚未固定Block ID 的 add 保持串行。 */
  private adding = false;

  constructor(private readonly repository: BlockSourceRepository, private readonly options: BlockSourceManagerOptions) {}

  /** 真实活动运行来自宿主，持久 ready 不能在离线查询时冒充在线。 */
  list(): BlockSourceResult[] { return this.repository.list().map((record) => this.result(record)); }

  /** 唯一选择器为完整 block_id。 */
  show(block_id: string): BlockSourceResult { return this.result(this.require_record(block_id)); }

  /** 相同操作 ID 必须有相同输入，结果在断开连接后仍可查询。 */
  operation(operation_id: string) { return this.repository.get_operation(operation_id); }

  /** 添加同来源不隐式重新加载；已移除来源恢复原身份。 */
  async add(input: string, cwd = process.cwd(), ref?: string, operation_id: string = randomUUID()): Promise<BlockSourceResult> {
    if (this.adding) throw new BlockSourceFailure("block_busy", "Another Block source is being resolved; retry", "source", 4);
    this.adding = true;
    try {
      let source = await normalize_block_source(input, cwd, ref);
      // 无 ref 来源先查保留记录，远端默认分支变更不能改变旧身份。
      if (source.kind === "git" && !source.ref) {
        const existing = this.repository.list(true).find((record) => record.source.identity.split("#", 1)[0] === source.identity && record.source.default_ref);
        source = existing?.source ?? await resolve_block_source_ref(source);
      } else if (source.kind === "git") source = await resolve_block_source_ref(source);
      const previous = this.repository.get_operation(operation_id);
      if (previous) {
        const fingerprint = createHash("sha256").update(`add\0${source.identity}`).digest("hex");
        if (previous.fingerprint !== fingerprint) throw new BlockSourceFailure("operation_conflict", "operation_id was already used with different input", "source", 2);
        if (previous.result) return previous.result;
        throw new BlockSourceFailure("block_busy", "Operation is already accepted; query its contributions", "host", 4);
      }
      const existing = this.repository.find_source(source.identity);
      if (existing && existing.status !== "removed") return this.result(existing);
      const block_id = existing?.block_id ?? await import_block_source(this.options.root_path, source, this.options.assert_block_id);
      const occupied = this.repository.get(block_id);
      if (occupied && occupied.source.identity !== source.identity) throw new BlockSourceFailure("block_id_conflict", `Block ID conflict: ${block_id}`, "source", 2);
      const record = existing ?? this.new_record(block_id, source);
      return await this.mutate(record, "add", operation_id, source.identity, async () => await this.prepare(record));
    } finally { this.adding = false; }
  }

  /** 失败准备保留旧目标与活动运行；只有进入切换阶段才发布新启动目标。 */
  async reload(block_id: string, operation_id: string = randomUUID()): Promise<BlockSourceResult> {
    const record = this.require_record(block_id);
    if (record.status === "removed") throw new BlockSourceFailure("block_removed", "Add the contributions source again before reloading", "source", 2);
    return await this.mutate(record, "reload", operation_id, block_id, async () => await this.prepare(record));
  }

  /** Explicitly synchronize the saved local/Git origin, preserving unbuilt local edits. */
  async update(block_id: string, operation_id: string = randomUUID()): Promise<BlockSourceResult> {
    const record = this.require_record(block_id);
    if (record.status === "removed") throw new BlockSourceFailure("block_removed", "Install this Block before updating", "source", 2);
    return await this.mutate(record, "update", operation_id, block_id, async () => await with_block_source_update(this.options.root_path, record, async () => await this.prepare(record)));
  }

  /** 配置视图返回普通值和已保存秘密字段名，绝不回传秘密本身。 */
  async configuration(block_id: string): Promise<BlockSourceConfigurationView> {
    const record = this.require_record(block_id);
    const secrets = await new BlockSourceSecrets(this.options.root_path).read(block_id, record.configuration_version);
    return { fields: record.configuration_fields ?? [], config: new BlockRepository(this.options.root_path).get_config(block_id), configured_secrets: Object.keys(secrets), staged_version: record.configuration_version, applied_version: record.active_snapshot?.configuration_version ?? record.target_snapshot?.configuration_version ?? null };
  }

  /** 普通配置版本只作为待应用值，实际生效须用户重新加载。 */
  async configure(block_id: string, configuration: Record<string, unknown>, operation_id: string = randomUUID(), secrets: Record<string, string> = {}): Promise<BlockSourceResult> {
    const record = this.require_record(block_id);
    for (const name of Object.keys(configuration)) {
      if (record.configuration_fields?.some((field) => field.name === name && field.secret)) throw new BlockSourceFailure("configuration_invalid", "Secret fields must be submitted through the private input channel", "load", 2);
    }
    for (const [name, value] of Object.entries(secrets)) {
      if (typeof value !== "string" || !record.configuration_fields?.some((field) => field.name === name && field.secret)) throw new BlockSourceFailure("configuration_invalid", "Only requested secret fields can be submitted", "load", 2);
    }
    return await this.mutate(record, "configure", operation_id, JSON.stringify([configuration, secrets]), async () => {
      const version = randomUUID();
      const store = new BlockSourceSecrets(this.options.root_path);
      const previous = await store.read(block_id, record.configuration_version);
      await store.write(block_id, version, { ...previous, ...secrets });
      const config_store = new BlockRepository(this.options.root_path);
      config_store.set_config(block_id, { ...config_store.get_config(block_id), ...configuration } as import("@downcity/type").JsonObject);
      record.configuration_version = version;
      record.error = null;
    });
  }

  /** 保留身份、配置与 data；源码原目录从不属于清理范围。 */
  async remove(block_id: string, operation_id: string = randomUUID()): Promise<BlockSourceResult> {
    const record = this.require_record(block_id);
    return await this.mutate(record, "remove", operation_id, block_id, async () => {
      if (record.status === "removed") return;
      // Block Downtown 已登记到 Town，卸载由运行时连接租约检查，不读取全局 selected 绑定。
      await this.options.runtime?.close_gate(block_id);
      await this.options.runtime?.release(block_id);
      record.status = "removed";
      record.active_snapshot = null;
      record.pending_snapshot = null;
      record.target_snapshot = null;
      record.capability_counts = null;
      // 先提交移除事实，崩溃后残留缓存不得被当成启动目标。
      this.repository.save(record);
      await fs.rm(path.join(this.block_path(block_id), "dist"), { recursive: true, force: true });
    });
  }

  /** Restore one verified immutable build without recompiling or importing mutable sources. */
  async restore_block(block_id: string): Promise<BlockSourceResult> {
    if (!this.options.runtime) throw new BlockSourceFailure("host_required", "A Block runtime is required", "host", 5);
    const record = this.require_record(block_id);
    if (!record.target_snapshot) throw new BlockSourceFailure("snapshot_invalid", "Block has no prepared build; reload it", "load", 2);
    return await this.mutate(record, "restore", randomUUID(), record.target_snapshot.snapshot_id, async () => {
      await verify_block_source_snapshot(this.snapshot_path(record), record.target_snapshot!, this.options.host_modules);
      await this.load(record);
    });
  }

  /** 宿主在恢复 Agent 之前调用。每Block只尝试一次，隔离单项失败。 */
  async restore(): Promise<BlockSourceResult[]> {
    if (!this.options.runtime) throw new BlockSourceFailure("host_required", "An Block runtime is required for restore", "host", 5);
    const results: BlockSourceResult[] = [];
    for (const record of this.repository.list()) {
      if (!record.target_snapshot) { results.push(this.result(record)); continue; }
      results.push(await this.mutate(record, "restore", randomUUID(), record.target_snapshot.snapshot_id, async () => {
        await verify_block_source_snapshot(this.snapshot_path(record), record.target_snapshot!, this.options.host_modules);
        await this.load(record);
      }));
    }
    return results;
  }

  private async prepare(record: BlockSourceRecord): Promise<void> {
    const previous_active = record.active_snapshot;
    const snapshot = await prepare_block_source_snapshot(record.source, { ...this.options, block_id: record.block_id, configuration_version: record.configuration_version, previous_snapshot: record.target_snapshot });
    // 门禁实现必须原子暂停入口并检查所有使用者，busy 不能改变持久目标。
    await this.options.runtime?.close_gate(record.block_id);
    record.target_snapshot = snapshot;
    record.pending_snapshot = snapshot;
    record.status = "pending";
    record.error = null;
    this.repository.save(record);
    if (this.options.runtime) {
      await this.options.runtime.release(record.block_id);
      record.active_snapshot = null;
      record.status = "loading";
      this.repository.save(record);
      try { await this.load(record); }
      catch (error) {
        // A disposed instance is never revived by restoring a pointer. Re-import and initialize
        // the previous verified build under a fresh run generation, preserving the failed target.
        if (previous_active) {
          try {
            await this.options.runtime.release(record.block_id);
            const recovery = { ...record, target_snapshot: previous_active };
            record.capability_counts = await this.options.runtime.load(recovery, path.join(this.block_path(record.block_id), "dist", previous_active.snapshot_id));
            record.active_snapshot = previous_active;
            record.target_snapshot = previous_active;
            record.pending_snapshot = snapshot;
          } catch (recovery_error) { throw new AggregateError([error, recovery_error], error instanceof Error ? error.message : String(error)); }
        }
        throw error;
      }
    }
  }

  private async load(record: BlockSourceRecord): Promise<void> {
    const counts = await this.options.runtime!.load(record, this.snapshot_path(record));
    record.active_snapshot = record.target_snapshot;
    record.successful_snapshot = record.target_snapshot;
    record.pending_snapshot = null;
    record.capability_counts = counts;
    record.status = "ready";
    record.error = null;
  }

  private async mutate(record: BlockSourceRecord, method: string, operation_id: string, input: string, execute: () => Promise<void>): Promise<BlockSourceResult> {
    if (!operation_id.trim()) throw new BlockSourceFailure("operation_invalid", "operation_id is required", "source", 2);
    const fingerprint = createHash("sha256").update(`${method}\0${input}`).digest("hex");
    const previous = this.repository.get_operation(operation_id);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new BlockSourceFailure("operation_conflict", "operation_id was already used with different input", "source", 2);
      if (previous.result) return previous.result;
      throw new BlockSourceFailure("block_busy", "Operation was accepted and has no final result yet; query the contributions", "host", 4);
    }
    if (this.operations.has(record.block_id)) throw new BlockSourceFailure("block_busy", "Another contributions operation is in progress", "host", 4);
    this.operations.add(record.block_id);
    record.operation_id = operation_id;
    const operation = { operation_id, fingerprint, block_id: record.block_id, result: null as BlockSourceResult | null };
    this.repository.commit(record, operation);
    try {
      await execute();
      record.error = null;
    } catch (error) {
      record.error = block_source_error(error, "load");
      if (error instanceof BlockSourceConfigurationRequest) record.configuration_fields = error.fields;
      const active = this.options.runtime?.active_snapshot(record.block_id);
      if (active) record.status = "ready";
      else if (error instanceof BlockSourceFailure && error.code === "configuration_required") record.status = "needs_configuration";
      else if (!record.target_snapshot || this.options.runtime) record.status = "error";
    } finally {
      operation.result = this.result(record);
      this.repository.commit(record, operation);
      try { this.options.changed?.({ kind: "block", id: record.block_id, operation: method === "remove" && record.status === "removed" ? "removed" : method === "add" ? "created" : "updated" }); } catch { console.warn("BlockSource change subscriber failed"); }
      this.operations.delete(record.block_id);
    }
    return operation.result;
  }

  private result(record: BlockSourceRecord): BlockSourceResult {
    const active = this.options.runtime?.active_snapshot(record.block_id);
    const active_snapshot = active && active === record.active_snapshot?.snapshot_id ? record.active_snapshot : null;
    return { block_id: record.block_id, operation_id: record.operation_id, source: structuredClone(record.source), name: record.target_snapshot?.name ?? record.name, status: record.status === "ready" && !active_snapshot ? "pending" : record.status, active_snapshot, pending_snapshot: record.pending_snapshot, capability_counts: active_snapshot ? record.capability_counts : null, error: record.error, warnings: this.options.runtime?.warnings?.(record.block_id) ?? [] };
  }

  private require_record(block_id: string): BlockSourceRecord {
    const record = this.repository.get(block_id);
    if (!record) throw new BlockSourceFailure("block_not_found", "BlockSource contributions was not found", "source", 2);
    return record;
  }

  private new_record(block_id: string, source: BlockOrigin): BlockSourceRecord {
    return { block_id, source, name: path.basename(source.location), operation_id: null, status: "pending", active_snapshot: null, pending_snapshot: null, target_snapshot: null, successful_snapshot: null, capability_counts: null, error: null, configuration_version: "initial" };
  }

  private block_path(block_id: string): string { return path.join(this.options.root_path, "blocks", block_id); }
  private snapshot_path(record: BlockSourceRecord): string { return path.join(this.block_path(record.block_id), "dist", record.target_snapshot!.snapshot_id); }
}
