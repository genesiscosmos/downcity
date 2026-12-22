/**
 * Agent 删除提交与恢复日志的唯一拥有者。
 * 数据库取消登记是逻辑提交点，目录隔离和递归删除是可重试的清理。
 * 重试清理只访问 operation_id 隔离目录，永远不会重新删除同名活动 Agent。
 * 提交调用方持有既有 root 写租约与 ResourceCoordinator 事务；物理清理只要求 root
 * 写租约，在操作级去重边界内执行，绝不占用全局资源变更锁。
 */
import fs from "node:fs/promises";
import path from "node:path";
import { write_file_atomically } from "../../workspace/file/FileAtomicWriter.js";
import { LocalRuntimeRecords } from "../../workspace/storage/LocalRuntimeRecords.js";
import { ResourceError, require_agent_id, require_resource_value } from "./ResourceError.js";
import type { AgentRepository } from "../repositories/AgentRepository.js";
import type { AgentDeletionOperation } from "./types/AgentDeletion.js";

/**
 * 同一进程、同一日志路径的清理共用一份 Promise，涵盖各 Store 句柄与失败后的重试。
 * 跨进程互斥继续由 root 独占租约保证；不创建另一套锁文件或后台任务引擎。
 */
const active_cleanups = new Map<string, Promise<AgentDeletionOperation>>();

/** 专属小型删除日志，不复用 Session receipt 的数据库身份。 */
export class AgentDeletionStore {
  private readonly directory: string;

  constructor(private readonly root_path: string, private readonly agents: AgentRepository) {
    this.directory = path.join(root_path, "runtimes", "city", "agent-deletions");
  }

  /** 语法验证发生在任何文件访问之前。 */
  assert_operation_id(operation_id: string): void {
    require_resource_value(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(operation_id), "operation_id must be a UUID v4");
  }

  /** 查询只读取，不创建日志目录或自动清理。 */
  async read(operation_id: string): Promise<AgentDeletionOperation | null> {
    this.assert_operation_id(operation_id);
    let record: AgentDeletionOperation;
    try { record = JSON.parse(await fs.readFile(this.record_path(operation_id), "utf8")) as AgentDeletionOperation; }
    catch (error) { if (is_missing(error)) return null; throw error; }
    if (record.operation_id !== operation_id || !["prepared", "committed", "completed", "needs_review"].includes(record.state)) throw new ResourceError("needs_review", "Agent deletion journal is invalid", 4);
    require_agent_id(record.agent_id);
    if (typeof record.revision !== "string" || typeof record.incarnation !== "string" || typeof record.committed !== "boolean" || typeof record.cleanup_pending !== "boolean") throw new ResourceError("needs_review", "Agent deletion journal is invalid", 4);
    // 数据库和成员关系已提交时，即使目录尚未隔离也能恢复肯定提交事实。
    if (!record.committed && this.agents.deletion_committed(operation_id)) return { ...record, state: "committed", committed: true, cleanup_pending: true };
    return record;
  }

  /** 启动只恢复未提交操作的入口关闭事实，不恢复删除或执行物理清理。 */
  async pending_agents(): Promise<string[]> {
    const entries = await fs.readdir(this.directory).catch((error: unknown) => { if (is_missing(error)) return []; throw error; });
    const agents = new Set<string>();
    for (const entry of entries) if (entry.endsWith(".json")) {
      const record = await this.read(entry.slice(0, -5));
      if (record && !record.committed) agents.add(record.agent_id);
    }
    return [...agents];
  }

  /** 活动目录身份，拒绝跟随符号链接；不读取任何会话正文。 */
  async incarnation(agent_id: string): Promise<string> {
    const stat = await fs.lstat(this.source_path(agent_id)).catch(error => { if (is_missing(error)) return null; throw error; });
    if (!stat) return "missing";
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new ResourceError("needs_review", "Agent scope must be an owned directory", 4);
    return `${stat.dev}:${stat.ino}:${stat.birthtimeMs}`;
  }

  /** 先记录身份再允许释放 runtime；失败重试必须继续使用原 UUID。 */
  async prepare(agent_id: string, revision: string, operation_id: string): Promise<AgentDeletionOperation> {
    this.assert_operation_id(operation_id);
    const current = await this.read(operation_id);
    if (current) {
      if (current.agent_id !== agent_id || current.revision !== revision) throw new ResourceError("operation_conflict", "operation_id belongs to a different Agent deletion request", 4);
      return current;
    }
    const now = new Date().toISOString();
    const record: AgentDeletionOperation = { operation_id, agent_id, revision, incarnation: await this.incarnation(agent_id), state: "prepared", committed: false, cleanup_pending: false, created_at: now, updated_at: now };
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    await this.save(record, false);
    return record;
  }

  /** 同 ID 新建前只检查未提交操作；已提交操作只拥有自己的隔离目录。 */
  async assert_reusable(agent_id: string, except_operation_id?: string): Promise<void> {
    const entries = await fs.readdir(this.directory).catch((error: unknown) => { if (is_missing(error)) return []; throw error; });
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      const record = await this.read(entry.slice(0, -5));
      if (record?.agent_id === agent_id && record.operation_id !== except_operation_id && (!record.committed ||
        (record.cleanup_pending && await this.incarnation(agent_id) === record.incarnation && record.incarnation !== "missing"))) throw new ResourceError("resource_busy", "Agent has an unresolved deletion operation", 4, false, { operation_id: record.operation_id, state: record.state });
    }
  }

  /** 先事务取消登记，然后隔离原目录；后续故障不倒退提交事实。 */
  async commit(record: AgentDeletionOperation): Promise<AgentDeletionOperation> {
    if (record.committed) return record;
    if (record.state !== "prepared" || await this.incarnation(record.agent_id) !== record.incarnation) {
      const next = await this.note_failure(record, "Original Agent directory identity changed", "needs_review");
      throw new ResourceError("needs_review", "Original Agent directory identity changed", 4, false, { operation: next });
    }
    this.agents.unregister(record.agent_id, record.operation_id);
    const committed: AgentDeletionOperation = { ...record, state: "committed", committed: true, cleanup_pending: true, updated_at: new Date().toISOString() };
    try { await this.isolate(committed); await this.save(committed); }
    catch (error) { return { ...committed, error: safe_error(error) }; }
    return committed;
  }

  /**
   * 物理清理独立于全局事务；同 UUID 的并发请求共享真实结果，不重复 rm/写日志。
   * 获取操作边界后重读权威日志，旧 committed 快照不能把 completed 写回 cleanup_pending。
   */
  async cleanup(record: AgentDeletionOperation): Promise<AgentDeletionOperation> {
    this.assert_operation_id(record.operation_id);
    const key = this.record_path(record.operation_id);
    let operation = active_cleanups.get(key);
    if (!operation) {
      operation = this.cleanup_current(record);
      active_cleanups.set(key, operation);
    }
    try {
      const result = await operation;
      this.assert_operation_identity(result, record);
      return result;
    } finally {
      if (active_cleanups.get(key) === operation) active_cleanups.delete(key);
    }
  }

  /** 释放 root 租约之前收口已接受的清理；只等待，不启动新清理或恢复。 */
  async settle_cleanup(): Promise<void> {
    const prefix = `${this.directory}${path.sep}`;
    await Promise.all([...active_cleanups].filter(([key]) => key.startsWith(prefix)).map(([, operation]) => operation));
  }

  /** 仅由操作级去重入口调用；崩溃后继续依据已提交日志和隔离目录恢复。 */
  private async cleanup_current(previous: AgentDeletionOperation): Promise<AgentDeletionOperation> {
    const record = await this.read(previous.operation_id);
    if (!record) throw new ResourceError("needs_review", "Agent deletion journal is missing; cleanup requires review", 4);
    this.assert_operation_identity(record, previous);
    if (!record.committed || record.state === "completed") return record;
    try {
      await this.save({ ...record, state: "committed", cleanup_pending: true });
      await this.isolate(record);
      await fs.rm(this.scope_path(record.operation_id), { recursive: true, force: true });
      const completed: AgentDeletionOperation = { ...record, state: "completed", cleanup_pending: false, updated_at: new Date().toISOString() };
      delete completed.error;
      await this.save(completed);
      return completed;
    } catch (error) {
      // completed 可能已经 rename 发布，只是后续目录 fsync 失败；不能用旧快照倒退日志。
      let latest: AgentDeletionOperation | null;
      try { latest = await this.read(record.operation_id); }
      catch { return { ...record, error: safe_error(error) }; }
      if (latest?.state === "completed") {
        this.assert_operation_identity(latest, record);
        return { ...latest, error: safe_error(error) };
      }
      return await this.note_failure({ ...record, state: "committed", cleanup_pending: true }, safe_error(error));
    }
  }

  /** 只搬移原身份的未登记目录；重试不能跟进同 ID 的新登记。 */
  private async isolate(record: AgentDeletionOperation): Promise<void> {
    if (await exists(this.scope_path(record.operation_id))) return;
    if (this.agents.get_summary(record.agent_id) || await this.incarnation(record.agent_id) !== record.incarnation) return;
    // 仅在永久删除已提交且仍是原主体时清理本地 Hook。先写空墓碑，禁止复用 ID 继承旧审批。
    if (await exists(path.join(this.root_path, "city.db"))) {
      const database = new LocalRuntimeRecords(this.root_path);
      try {
        const records = database.scope(["agents", record.agent_id, "hooks"]);
        const previous = await records.get("hooks", "rules");
        if (previous !== undefined && !await records.compare_exchange("hooks", "rules", previous, [])) {
          throw new Error("hook_store_changed");
        }
      } finally { database.close(); }
    }
    if (record.incarnation === "missing") return;
    await fs.mkdir(this.operation_path(record.operation_id), { recursive: true, mode: 0o700 });
    await fs.rename(this.source_path(record.agent_id), this.scope_path(record.operation_id));
    await this.sync_directory(path.join(this.root_path, "agents"));
    await this.sync_directory(this.operation_path(record.operation_id));
  }

  /** 故障记录失败仍返回已有事实，不能把提交后错误解释为未删除。 */
  async note_failure(record: AgentDeletionOperation, error: string, state = record.state): Promise<AgentDeletionOperation> {
    const next = { ...record, state, error, updated_at: new Date().toISOString() };
    try { await this.save(next); } catch { /* 原始提交事实继续返回，后续可由隔离目录恢复。 */ }
    return next;
  }

  /** 操作 ID 只属于原请求，不能借并发去重或旧快照清理其他目录实例。 */
  private assert_operation_identity(current: AgentDeletionOperation, expected: AgentDeletionOperation): void {
    if (current.operation_id !== expected.operation_id || current.agent_id !== expected.agent_id || current.revision !== expected.revision || current.incarnation !== expected.incarnation) {
      throw new ResourceError("operation_conflict", "Agent deletion cleanup belongs to a different operation identity", 4);
    }
  }

  private async save(record: AgentDeletionOperation, overwrite = true): Promise<void> {
    await write_file_atomically({ file_path: this.record_path(record.operation_id), content: Buffer.from(JSON.stringify(record)), overwrite, mode: 0o600 });
    await this.sync_directory(this.directory);
  }

  private async sync_directory(directory: string): Promise<void> {
    // Windows 不提供可移植的目录 fsync，文件 fsync 与 rename 仍由原子写入器保证。
    if (process.platform === "win32") return;
    const handle = await fs.open(directory, "r");
    try { await handle.sync(); } finally { await handle.close(); }
  }

  private source_path(agent_id: string): string { return path.join(this.root_path, "agents", agent_id); }
  private record_path(operation_id: string): string { return path.join(this.directory, `${operation_id}.json`); }
  private operation_path(operation_id: string): string { return path.join(this.directory, operation_id); }
  private scope_path(operation_id: string): string { return path.join(this.operation_path(operation_id), "agent"); }
}

/** 仅明确缺失可视为空集合，权限与 I/O 错误继续阻止删除。 */
function is_missing(error: unknown): boolean { return error instanceof Error && "code" in error && error.code === "ENOENT"; }
async function exists(file_path: string): Promise<boolean> { try { await fs.lstat(file_path); return true; } catch (error) { if (is_missing(error)) return false; throw error; } }
function safe_error(error: unknown): string { return error instanceof Error ? error.message : "Agent deletion storage failed"; }
