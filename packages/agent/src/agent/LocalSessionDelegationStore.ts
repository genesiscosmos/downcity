/**
 * Agent 私有委派存储：每条工作使用独立 JSON 快照及文件事务锁。
 * 依赖受控 FileSystem，独立 SDK 的内存存储与 City 的持久化存储使用同一协议。
 * 数据损坏明确失败；执行与投递更新读取最新记录，避免停止和完成互相覆盖。
 */
import { decode_utf8 } from "@downcity/type/workspace";
import { delegation_lifecycle_header, encode_lifecycle_record } from "./AgentLifecycleHeader.js";
import { createHash } from "node:crypto";
import type { FileSystem } from "@downcity/type";
import type { SessionDelegationRecord, SessionDelegationStore } from "@/types/agent/SessionDelegation.js";

/** 基于 Agent 私有文件能力的委派存储。 */
export class LocalSessionDelegationStore implements SessionDelegationStore {
  constructor(private readonly files: FileSystem, private readonly acquire_resource?: (allow_stopping: boolean) => () => void) {}

  /** 在首个目录创建前进入 Agent 自有写入边界，覆盖文件锁等待和原子发布。 */
  private async with_resource<T>(operation: () => Promise<T>, allow_stopping = true): Promise<T> {
    const release = this.acquire_resource?.(allow_stopping);
    try { return await operation(); } finally { release?.(); }
  }

  /** 读取单条快照；原子写入保证读取不会看到半条 JSON。 */
  async get(delegation_id: string): Promise<SessionDelegationRecord | undefined> {
    const path = this.record_path(delegation_id);
    if (!(await this.files.path_exists(path))) return undefined;
    const record = JSON.parse(decode_utf8(await this.files.read_file(path))) as SessionDelegationRecord;
    // 无效期限会令最早到期时间变成 NaN，使整个 Agent 的定时器持续空转。
    if (record.delegation_id !== delegation_id || !record.caller?.session_id || !record.work_session_id
      || (record.delivery_state === "pending" && (!Number.isSafeInteger(record.retry_at) || record.retry_at < 0
        || !Number.isSafeInteger(record.attempt_count) || record.attempt_count < 0))) {
      throw new Error(`Invalid delegation record: ${delegation_id}`);
    }
    return record;
  }

  /** 同一工具调用只创建一条委派。 */
  async create(record: SessionDelegationRecord): Promise<SessionDelegationRecord> {
    return await this.with_resource(async () => await this.create_admitted(record), false);
  }

  private async create_admitted(record: SessionDelegationRecord): Promise<SessionDelegationRecord> {
    if (!record.caller.execution_id) throw new Error("Session input requires a parent execution identity");
    await this.files.ensure_directory("delegations");
    // 创建与父执行取消共用事务锁；重复请求复用记录，独立请求可创建多个子会话。
    return await this.files.with_file_lock("delegations/create.lock", async () => {
      const existing = await this.get(record.delegation_id);
      if (await this.files.path_exists(this.cancelled_execution_path(record.caller.agent_id,
        record.caller.type, record.caller.session_id, record.caller.turn_id, record.caller.execution_id))) {
        throw new Error("Parent execution was cancelled; cannot accept input from this execution");
      }
      if (existing) return existing;
      await this.save(record);
      return record;
    });
  }

  /** 串行更新一条记录，保留其他调用已经提交的状态。 */
  async update(delegation_id: string, mutate: (record: SessionDelegationRecord) => SessionDelegationRecord): Promise<SessionDelegationRecord> {
    return await this.transaction(delegation_id, async () => {
      const record = await this.get(delegation_id);
      if (!record) throw new Error(`Delegation not found: ${delegation_id}`);
      const next = mutate(record);
      if (next.delegation_id !== delegation_id) throw new Error("Delegation identity cannot change");
      await this.save(next);
      return next;
    });
  }

  /** 显式恢复时一次遍历补齐生命周期头并收集待处理记录。删除预检不调用此写入入口。 */
  async prepare_lifecycle_evidence(): Promise<SessionDelegationRecord[]> {
    return await this.with_resource(async () => {
      const pending: SessionDelegationRecord[] = [];
      for await (const record of this.list_records()) {
        const current = "lifecycle_header" in record ? record : await this.transaction(record.delegation_id, async () => {
          const latest = await this.get(record.delegation_id);
          if (latest && !("lifecycle_header" in latest)) await this.save(latest);
          return latest;
        });
        if (current?.delivery_state === "pending") pending.push(current);
      }
      return pending;
    });
  }

  /** 返回待执行或待投递的记录；不把终态委派重新启动。 */
  async pending(): Promise<SessionDelegationRecord[]> {
    const pending: SessionDelegationRecord[] = [];
    for await (const record of this.list_records()) {
      if (record.delivery_state === "pending") pending.push(record);
    }
    return pending;
  }

  /** 从创建记录恢复全部直接子关系，包含已结束和已归档的子会话。 */
  async children(agent_id: string, type: string, session_id: string): Promise<SessionDelegationRecord[]> {
    const children: SessionDelegationRecord[] = [];
    for await (const record of this.list_records()) {
      if (!record.followup && record.caller.agent_id === agent_id && record.caller.type === type
        && record.caller.session_id === session_id) children.push(record);
    }
    return children;
  }

  /** 取消与创建共用事务锁，只拒绝所属执行代次的迟到请求。 */
  async cancel_execution(agent_id: string, type: string, session_id: string, turn_id: string, execution_id: string): Promise<void> {
    return await this.with_resource(async () => await this.cancel_admitted(agent_id, type, session_id, turn_id, execution_id));
  }

  private async cancel_admitted(agent_id: string, type: string, session_id: string, turn_id: string, execution_id: string): Promise<void> {
    await this.files.ensure_directory("delegations");
    await this.files.with_file_lock("delegations/create.lock", async () => {
      await this.files.ensure_directory("delegations/cancelled");
      await this.files.write_file_atomically(this.cancelled_execution_path(agent_id, type, session_id, turn_id, execution_id), "cancelled");
    });
  }

  /** 持久化执行代次的取消身份，跨重启仍拒绝旧请求且不影响新执行。 */
  private cancelled_execution_path(agent_id: string, type: string, session_id: string, turn_id: string, execution_id: string): string {
    const key = createHash("sha256").update(JSON.stringify([agent_id, type, session_id, turn_id, execution_id])).digest("hex");
    return `delegations/cancelled/${key}`;
  }

  /** 逐条读取权威快照，调用方只保留命中项，避免同时持有整段历史的输入和结果。 */
  private async *list_records(): AsyncGenerator<SessionDelegationRecord> {
    if (!(await this.files.path_exists("delegations"))) return;
    for (const entry of await this.files.read_directory("delegations")) {
      if (!entry.is_file || !/^[a-f0-9]{64}\.json$/.test(entry.name)) continue;
      const record = await this.get(entry.name.slice(0, -5));
      if (record) yield record;
    }
  }

  /** 校验稳定标识后映射到 Agent 私有相对路径。 */
  private record_path(delegation_id: string): string {
    if (!/^[a-f0-9]{64}$/.test(delegation_id)) throw new Error("Invalid delegation id");
    return `delegations/${delegation_id}.json`;
  }

  /** 完整快照以原子替换方式提交。 */
  private async save(record: SessionDelegationRecord): Promise<void> {
    await this.files.write_file_atomically(this.record_path(record.delegation_id), encode_lifecycle_record(record, delegation_lifecycle_header(record)));
  }

  /** 文件锁由 FileSystem 管理，存储不持有 Session 或执行对象。 */
  private async transaction<T>(delegation_id: string, action: () => Promise<T>): Promise<T> {
    return await this.with_resource(async () => {
      const path = this.record_path(delegation_id);
      await this.files.ensure_directory("delegations");
      return await this.files.with_file_lock(`${path}.lock`, action);
    });
  }
}
