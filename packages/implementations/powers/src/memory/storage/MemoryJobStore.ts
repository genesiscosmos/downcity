/** Memory Job 文件账本：串行读改写、稳定请求键与有界来源，正文不进入普通状态接口。 */
import { MemoryAgentLifecycle, memory_job_agent_ids } from "./MemoryAgentLifecycle.js";
import { is_model_reference } from "@downcity/type";
import { createHash } from "node:crypto";
import path from "node:path";
import { with_memory_scope_lock } from "./MemoryScopeLock.js";
import { canonical_memory_json } from "./MemoryRecordStore.js";
import { FileMemoryStorageAdapter } from "../adapters/FileMemoryStorageAdapter.js";
import type { MemoryJobContinuation } from "../types/MemoryAgentLifecycle.js";
import type { MemoryJob, MemoryJobInput } from "../types/MemoryJob.js";
import type { MemoryModelBinding } from "../types/MemoryModelBinding.js";

/** 在写入之前计算请求身份，允许先持久化完成反馈订阅以封闭崩溃窗口。 */
export function memory_job_identity(input: MemoryJobInput): string {
  return createHash("sha256").update(JSON.stringify([
    input.access.agent_id, input.access.workspace_id, input.scope, input.memory_kind, input.kind, input.request_key,
  ])).digest("hex");
}

/** 一个 Memory Power 生命周期持有的内部处理账本。 */
export class MemoryJobStore {
  /** 仅封装本 Power 的处理记录目录。 */
  private readonly storage: FileMemoryStorageAdapter;
  /** 防止同一实例内读改写互相覆盖。 */
  private chain: Promise<unknown> = Promise.resolve();
  /** 真实执行中的 Job 才允许 Session stage 跨队列继续原受理。 */
  private readonly execution_continuations = new Map<string, MemoryJobContinuation>();

  constructor(private readonly root_path: string, private readonly agent_lifecycle?: MemoryAgentLifecycle) {
    this.storage = new FileMemoryStorageAdapter({ root_path });
  }

  /** 初始化独立账本。 */
  async initialize(): Promise<void> { await this.storage.initialize(); }

  /** 校验并解析固定格式的 Job 地址。 */
  private key(job_id: string): string {
    if (!/^[a-f0-9]{64}$/u.test(job_id)) throw new Error("Invalid Memory Job ID");
    return `records-v2/jobs/${job_id}.json`;
  }

  /** 以请求范围和请求键收敛重复提交。 */
  async create(input: MemoryJobInput): Promise<MemoryJob> {
    if (!input.sources.length || input.sources.length > 100) throw new Error("Memory Job requires 1–100 sources");
    if (input.sources.reduce((count, source) => count + source.text.length, 0) > 64_000) throw new Error("Memory Job source budget exceeded");
    const job_id = memory_job_identity(input);
    return await this.serial(async () => {
      const existing = await this.read(job_id);
      if (existing) {
        await this.assert_lifetime(existing);
        const fingerprint = (value: MemoryJobInput) => canonical_memory_json({ kind: value.kind, instruction: value.instruction,
          access: { agent_id: value.access.agent_id, workspace_id: value.access.workspace_id }, scope: value.scope, memory_kind: value.memory_kind,
          memory_id: value.memory_id, expected_version: value.expected_version, inventory: value.inventory, input_scope_version: value.input_scope_version,
          sources: value.sources.map(source => ({ ...source, bound_source: source.bound_source ? { ...source.bound_source, captured_at: undefined } : undefined })) });
        if (fingerprint(existing) !== fingerprint(input)) throw new Error("Memory request key reused with different input");
        return existing;
      }
      const now = new Date().toISOString();
      if (input.model !== undefined && !is_model_reference(input.model)) throw new Error("Invalid Memory Job model");
      if (input.binding_id !== undefined && (typeof input.binding_id !== "string" || !input.binding_id.trim())) throw new Error("Invalid Memory Job binding_id");
      const configured = Boolean(input.model && input.binding_id);
      const job: MemoryJob = { ...input, job_id, status: configured ? "queued" : "failed", attempt: 0, created_at: now, updated_at: now,
        ...(!configured ? { error: "memory_model_configuration_required: explicitly select a model and durable authorization binding before submitting a new Job" } : {}) };
      await this.write_job(job);
      return job;
    });
  }

  /** 精确读取内部记录；公开入口必须另行检查访问范围。 */
  async read(job_id: string): Promise<MemoryJob | null> {
    const content = await this.storage.read(this.key(job_id));
    return content ? JSON.parse(content) as MemoryJob : null;
  }

  /** 终态旧账本没有可靠生命期证据时只允许审计；不能把历史请求绑定到同名新 Agent。 */
  async assert_lifetime(job: MemoryJob): Promise<void> {
    if (!this.agent_lifecycle) return;
    if (!job.agent_generations && !["queued", "running", "committing", "retry_wait"].includes(job.status)) {
      throw new Error("Memory Job has no Agent lifetime binding; submit a new request instead of replaying this historical Job");
    }
    await this.agent_lifecycle.run(memory_job_agent_ids(job), job, async () => {}, job);
  }

  /** 新 attempt 在创建会话前原子固定模型；已开始的 attempt 不能经此入口换模。 */
  async begin_attempt(job_id: string, binding: MemoryModelBinding): Promise<MemoryJob> {
    if (!is_model_reference(binding.model) || !binding.binding_id.trim()) throw new Error("Invalid Memory attempt model");
    return await this.serial(async () => {
      const job = await this.read(job_id);
      if (!job || !["queued", "retry_wait"].includes(job.status) || job.session_id) throw new Error("Memory Job is not ready for a new attempt");
      const updated: MemoryJob = { ...job, model: { ...binding.model }, binding_id: binding.binding_id,
        status: "running", attempt: job.attempt + 1, updated_at: new Date().toISOString() };
      await this.write_job(updated);
      return updated;
    });
  }

  /** 原子替换一个已存在 Job，身份与已固定的模型不能经此路径改写。 */
  async update(job_id: string, change: Partial<Pick<MemoryJob,
    "status" | "attempt" | "session_id" | "turn_id" | "scope_version" | "changes" | "change_details" | "skip_reason" | "memory_ids" | "error"
  >>): Promise<MemoryJob> {
    return await this.serial(async () => {
      const job = await this.read(job_id);
      if (!job) throw new Error("Memory Job not found");
      const updated = { ...job, ...change, updated_at: new Date().toISOString() };
      await this.write_job(updated);
      return updated;
    });
  }

  /** 在同一账本锁内检查执行身份并暂存唯一结果，拒绝并行工具互相覆盖。 */
  async stage(job_id: string, session_id: string, outcome: Pick<MemoryJob, "changes" | "change_details" | "skip_reason">): Promise<void> {
    await this.serial(async () => {
      const job = await this.read(job_id);
      if (!job || job.session_id !== session_id || job.status !== "running") throw new Error("Memory Job is no longer running in this Session");
      if (job.changes || job.skip_reason) throw new Error("Memory Job already has a staged outcome");
      await this.write_job({ ...job, ...outcome, updated_at: new Date().toISOString() });
    });
  }

  /** 扫描持久化状态，供恢复及经过范围过滤的管理入口使用。 */
  async list(): Promise<MemoryJob[]> {
    return (await this.storage.list("records-v2/jobs")).map((entry) => JSON.parse(entry.content) as MemoryJob)
      .sort((left, right) => right.created_at.localeCompare(left.created_at));
  }

  /** 同一 Job 在多个本机 City 实例中只允许一个计算者；账本写锁使用独立目录。 */
  async with_execution<T>(job_id: string, run: () => Promise<T>): Promise<T> {
    this.key(job_id);
    const job = await this.read(job_id);
    const execute = () => with_memory_scope_lock(path.join(this.root_path, "executions", job_id), async () => {
      const continuation = this.agent_lifecycle?.bind_job_continuation();
      if (continuation) this.execution_continuations.set(job_id, continuation);
      try { return await run(); }
      finally { this.execution_continuations.delete(job_id); }
    });
    return this.agent_lifecycle && job
      ? await this.agent_lifecycle.run(memory_job_agent_ids(job), job, execute, job)
      : await execute();
  }

  /** 所有状态写共用准入，运行中 Session 的 stage 也不能绕过生命周期。 */
  private async write_job(job: MemoryJob): Promise<void> {
    const write = () => this.storage.write(this.key(job.job_id), JSON.stringify(job));
    const commit = () => this.agent_lifecycle ? this.agent_lifecycle.run(memory_job_agent_ids(job), job, write, job) : write();
    const continuation = this.execution_continuations.get(job.job_id);
    if (continuation) await continuation(commit);
    else await commit();
  }

  /** 等待正在提交的内部状态写入。 */
  async dispose(): Promise<void> { await this.chain; await this.storage.dispose(); }

  /** 保证本实例的创建、修改操作顺序。 */
  private async serial<T>(run: () => Promise<T>): Promise<T> {
    const current = this.chain.catch(() => undefined).then(() => with_memory_scope_lock(this.root_path, run));
    this.chain = current.catch(() => undefined);
    return await current;
  }
}
