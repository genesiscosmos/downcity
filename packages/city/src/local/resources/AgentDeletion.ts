/**
 * Agent 永久删除：确认本地身份、关闭并停止自身会话、隔离私有目录后清理。
 * 只在登记与提交时持有 City 变更锁；停止和清理期间其他资源可继续操作。
 * 外部消费者保留自己的记录，不参与删除判定或存储清理。
 */
import { randomUUID } from "node:crypto";
import { AgentDeletionStore } from "./AgentDeletionStore.js";
import { ResourceError, require_agent_id } from "./ResourceError.js";
import { assert_resource_revision, resource_revision } from "./ResourceCoordinator.js";
import type { ResourceDependencies } from "./types.js";
import type { AgentDeletionInspection, AgentDeletionOperation, AgentDeletionResult, AgentDeletionOperationResult } from "./types/AgentDeletion.js";

/** 只拥有删除顺序与操作事实，不拥有各领域资源。 */
export class AgentDeletion {
  readonly store: AgentDeletionStore;

  /** 每个请求的独立收尾；同一请求断开重试时复用原操作。 */
  private readonly active_requests = new Map<string, { /** 请求参数指纹。 */ key: string; /** 原请求的完整结果。 */ result: Promise<AgentDeletionResult> }>();

  constructor(private readonly dependencies: ResourceDependencies) {
    this.store = new AgentDeletionStore(dependencies.root_path, dependencies.agents);
  }

  /** 释放宿主资源前让已接受的删除完成，后续才释放 root 租约。 */
  async settle(): Promise<void> {
    await Promise.allSettled([...this.active_requests.values()].map(request => request.result));
    await this.store.settle_cleanup();
  }

  /** 宿主启动先恢复未提交操作的门禁；不隐式继续删除或清理。 */
  async restore_admission(): Promise<void> {
    for (const agent_id of await this.store.pending_agents()) this.dependencies.coordinator.blocked_agents.add(agent_id);
  }

  /** 仅绑定即将确认的文件定义和目录身份，不打开 Session 库。 */
  async inspect(agent_id: string): Promise<AgentDeletionInspection> {
    require_agent_id(agent_id);
    const config = this.require_registered(agent_id);
    return { agent_id, revision: resource_revision(config), incarnation: await this.store.incarnation(agent_id) };
  }

  /** 只读查询操作，不恢复执行、不隐式启动宿主或执行清理。 */
  async operation_result(agent_id: string, operation_id: string): Promise<AgentDeletionOperationResult> {
    require_agent_id(agent_id);
    const operation = await this.store.read(operation_id);
    if (operation && operation.agent_id !== agent_id) throw new ResourceError("operation_conflict", "operation_id belongs to a different Agent", 4);
    return { operation };
  }

  /** 同 UUID 重试只继续原操作；已提交操作永远不会重新解析活动 Agent 目录。 */
  async execute(agent_id: string, if_revision?: string, operation_id: string = randomUUID(), if_incarnation?: string): Promise<AgentDeletionResult> {
    require_agent_id(agent_id);
    this.store.assert_operation_id(operation_id);
    const key = JSON.stringify([agent_id, if_revision, if_incarnation]);
    const active = this.active_requests.get(operation_id);
    if (active) {
      if (active.key !== key) throw new ResourceError("operation_conflict", "operation_id belongs to a different deletion request", 4);
      return await active.result;
    }
    const result = this.run(agent_id, operation_id, if_revision, if_incarnation);
    this.active_requests.set(operation_id, { key, result });
    try { return await result; }
    finally { this.active_requests.delete(operation_id); }
  }

  private async run(agent_id: string, operation_id: string, if_revision?: string, if_incarnation?: string): Promise<AgentDeletionResult> {
    const { coordinator, host } = this.dependencies;
    let operation = await this.operation_result(agent_id, operation_id).then(result => result.operation);
    if (operation) this.assert_request_identity(operation, if_revision, if_incarnation);
    if (operation?.committed) return { agent_id, deleted: true, operation: await this.cleanup_committed(operation) };
    operation = await coordinator.mutate(async () => {
      const existing = (await this.operation_result(agent_id, operation_id)).operation;
      if (existing) {
        this.assert_request_identity(existing, if_revision, if_incarnation);
        if (existing.committed) return existing;
        if (existing.state === "needs_review") throw new ResourceError("needs_review", "Deletion operation requires review", 4, false, { operation: existing });
      }
      await this.store.assert_reusable(agent_id, operation_id);
      const config = this.require_registered(agent_id);
      assert_resource_revision(config, if_revision);
      const revision = resource_revision(config);
      const incarnation = await this.store.incarnation(agent_id);
      if (if_incarnation !== undefined && incarnation !== if_incarnation) throw new ResourceError("revision_conflict", "Agent instance changed; inspect it before confirming deletion", 4);
      if (existing && (existing.revision !== revision || existing.incarnation !== incarnation)) throw new ResourceError("needs_review", "Original Agent identity changed", 4, false, { operation: existing });
      const prepared = existing ?? await this.store.prepare(agent_id, revision, operation_id);
      coordinator.blocked_agents.add(agent_id);
      return prepared;
    });
    if (operation.committed) return { agent_id, deleted: true, operation: await this.cleanup_committed(operation) };

    try {
      if (host) {
        const agent = host.city.agents.get(agent_id);
        if (agent) {
          await agent.stop_sessions_for_removal();
          await host.city.agents.remove(agent_id);
        }
        await host.release_agent(agent_id);
      }
      const prepared = operation;
      operation = await coordinator.mutate(async () => {
        assert_resource_revision(this.require_registered(agent_id), prepared.revision);
        const committed = await this.store.commit(prepared);
        coordinator.blocked_agents.delete(agent_id);
        await host?.sync_groups?.();
        try { host?.invalidate({ kind: "agent", id: agent_id, operation: "removed" }); } catch { /* 视图失败不改变提交事实。 */ }
        return committed;
      });
    } catch (error) {
      operation = await this.store.read(operation_id) ?? operation;
      operation = await this.store.note_failure(operation, error instanceof Error ? error.message : "Agent deletion failed");
      throw new ResourceError("partial_failure", operation.error ?? "Agent deletion failed", 9, false, { operation_id, committed: operation.committed, deleted: operation.committed, cleanup_pending: operation.cleanup_pending, operation });
    }
    return { agent_id, deleted: true, operation: await this.cleanup_committed(operation) };
  }

  /** 清理脱离提交事务后，读取/校验失败仍必须向调用方保留肯定提交事实。 */
  private async cleanup_committed(operation: AgentDeletionOperation): Promise<AgentDeletionOperation> {
    try { return await this.store.cleanup(operation); }
    catch (error) {
      throw new ResourceError("partial_failure", "Agent deletion committed; cleanup state requires review", 9, false, {
        operation_id: operation.operation_id, committed: operation.committed, deleted: operation.committed,
        cleanup_pending: operation.cleanup_pending, operation,
        reason: error instanceof Error ? error.message : "Cleanup verification failed",
      });
    }
  }

  private assert_request_identity(operation: AgentDeletionOperation, revision?: string, incarnation?: string): void {
    if ((revision !== undefined && operation.revision !== revision) || (incarnation !== undefined && operation.incarnation !== incarnation)) {
      throw new ResourceError("operation_conflict", "operation_id belongs to a different Agent revision or instance", 4);
    }
  }

  private require_registered(agent_id: string) {
    const config = this.dependencies.agents.get(agent_id);
    if (!config) throw new ResourceError("resource_not_found", `Agent is not registered: ${agent_id}`, 3);
    return config;
  }
}
