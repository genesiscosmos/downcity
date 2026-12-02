/**
 * 薄的 Agent 永久删除编排：同源预检、关入口复核、空闲 runtime 释放、提交与恢复。
 * 所有者提供引用和占用报告；本模块不解释 Power 类型、业务表或消息 JSON。
 * root 租约由宿主持有，短提交复用 ResourceCoordinator，UI 与网络超时不参与事务。
 */
import { randomUUID } from "node:crypto";
import { AgentDeletionStore } from "./AgentDeletionStore.js";
import { ResourceError, require_agent_id } from "./ResourceError.js";
import { assert_resource_revision, resource_revision } from "./ResourceCoordinator.js";
import type { ResourceDependencies } from "./types.js";
import type { AgentDeletionFinding, AgentDeletionInspection, AgentDeletionOperation, AgentDeletionOwner, AgentDeletionResult, AgentDeletionOperationResult } from "./types/AgentDeletion.js";

/** 只拥有删除顺序与操作事实，不拥有各领域资源。 */
export class AgentDeletion {
  readonly store: AgentDeletionStore;

  constructor(private readonly dependencies: ResourceDependencies, private readonly owners: readonly AgentDeletionOwner[]) {
    this.store = new AgentDeletionStore(dependencies.root_path);
    if (new Set(owners.map(owner => owner.id)).size !== owners.length) throw new Error("Duplicate Agent deletion owner");
  }

  /** 宿主启动先恢复未提交操作的门禁；不隐式继续删除或清理。 */
  async restore_admission(): Promise<void> {
    for (const agent_id of await this.store.pending_agents()) this.dependencies.coordinator.blocked_agents.add(agent_id);
  }

  /** 常规预检不关入口、不释放资源；执行时仍须在入口关闭后复核。 */
  async inspect(agent_id: string): Promise<AgentDeletionInspection> {
    require_agent_id(agent_id);
    const config = this.require_registered(agent_id);
    const incarnation = await this.store.incarnation(agent_id);
    const findings: AgentDeletionFinding[] = [];
    for (const owner of this.owners) {
      try { findings.push(...await owner.inspect(agent_id)); }
      catch (error) { findings.push({ owner: owner.id, status: "unknown", kind: "inspection_failed", details: { reason: error instanceof Error ? error.message : "Owner inspection failed" } }); }
    }
    if (!this.owners.length) findings.push({ owner: "host", status: "unknown", kind: "owners_unavailable", details: {} });
    return { agent_id, revision: resource_revision(config), incarnation, status: findings.some(item => item.status === "unknown") ? "needs_review" : findings.length ? "blocked" : "ready", findings };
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
    const previous = (await this.operation_result(agent_id, operation_id)).operation;
    if (previous && if_revision !== undefined && previous.revision !== if_revision) throw new ResourceError("operation_conflict", "operation_id has a different revision", 4);
    if (previous?.committed) return { agent_id, deleted: true, operation: await this.cleanup_committed(previous) };
    if (previous?.state === "needs_review") throw new ResourceError("needs_review", "Deletion operation requires review", 4, false, { operation: previous });
    const preflight = await this.inspect(agent_id);
    if (if_incarnation !== undefined && preflight.incarnation !== if_incarnation) throw new ResourceError("revision_conflict", "Agent instance changed; inspect it before confirming deletion", 4);
    this.assert_ready(preflight, operation_id);
    const committed_result = await this.dependencies.coordinator.mutate(async () => {
      // 排队期间另一个同 UUID 请求可能已经提交，先查 receipt，绝不再次解析活动目录。
      const existing = (await this.operation_result(agent_id, operation_id)).operation;
      if (existing?.committed) return { agent_id, deleted: true, operation: existing };
      await this.store.assert_reusable(agent_id, operation_id);
      const config = this.require_registered(agent_id);
      assert_resource_revision(config, if_revision ?? preflight.revision);
      if (await this.store.incarnation(agent_id) !== preflight.incarnation) throw new ResourceError("revision_conflict", "Agent instance changed before deletion", 4);
      if (existing && (existing.revision !== resource_revision(config) || existing.incarnation !== await this.store.incarnation(agent_id))) throw new ResourceError("needs_review", "Original Agent identity changed", 4, false, { operation: existing });
      const releases: (() => void)[] = [];
      let operation = existing;
      let committed = false;
      const coordinator = this.dependencies.coordinator;
      const was_blocked = coordinator.blocked_agents.has(agent_id);
      coordinator.blocked_agents.add(agent_id);
      try {
        for (const owner of this.owners) if (owner.guard) {
          try { releases.push(await owner.guard(agent_id)); }
          catch (error) {
            if (error instanceof ResourceError) throw new ResourceError(error.code, error.message, error.exit_code, error.retryable, { ...error.details, operation_id, owner: owner.id });
            throw new ResourceError("resource_busy", "Agent owner could not close its admission gate", 4, true, {
              operation_id, owner: owner.id, reason: error instanceof Error ? error.message : "Owner guard failed",
            });
          }
        }
        const final_check = await this.inspect(agent_id);
        this.assert_ready(final_check, operation_id);
        if (final_check.incarnation !== preflight.incarnation) throw new ResourceError("revision_conflict", "Agent instance changed during inspection", 4);
        assert_resource_revision(this.require_registered(agent_id), final_check.revision);
        operation = await this.store.prepare(agent_id, final_check.revision, operation_id);
        const host = this.dependencies.host;
        if (host) {
          await host.release_agent(agent_id);
          if (host.city.agents.get(agent_id)) await host.city.agents.remove(agent_id);
        }
        operation = await this.store.commit(operation);
        committed = operation.committed;
        if (committed) {
          try { host?.invalidate({ kind: "agent", id: agent_id, operation: "removed" }); } catch { /* 视图失败不改变提交事实。 */ }
        }
        return { agent_id, deleted: committed, operation };
      } catch (error) {
        if (operation) {
          // rename 后确认丢失时重新读提交证据；不能根据异常猜测未提交。
          operation = await this.store.read(operation_id) ?? operation;
          committed = operation.committed;
          operation = await this.store.note_failure(operation, error instanceof Error ? error.message : "Agent deletion failed");
          throw new ResourceError("partial_failure", operation.error ?? "Agent deletion failed", 9, false, { operation_id, committed, deleted: committed, cleanup_pending: operation.cleanup_pending, operation });
        }
        throw error;
      } finally {
        for (const release of releases.reverse()) release();
        // 未提交日志保留阻止新执行；同操作可恢复。预检拒绝不遗留门禁。
        if (committed || (!operation && !was_blocked)) coordinator.blocked_agents.delete(agent_id);
      }
    });
    // 目录已隔离且旧 runtime 已释放；大目录递归清理仅持有原操作的去重边界。
    // 这里必须在 mutate 返回之后执行，不能把清理 Promise 带回全局变更事务。
    if (!committed_result.deleted) return committed_result;
    return { ...committed_result, operation: await this.cleanup_committed(committed_result.operation) };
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

  private assert_ready(inspection: AgentDeletionInspection, operation_id: string): void {
    if (inspection.status === "ready") return;
    throw new ResourceError(inspection.status === "needs_review" ? "needs_review" : "dependency_conflict", "Agent deletion is blocked by owner reports", 4, false, { operation_id, inspection });
  }

  private require_registered(agent_id: string) {
    const config = this.dependencies.agents.get(agent_id);
    if (!config) throw new ResourceError("resource_not_found", `Agent is not registered: ${agent_id}`, 3);
    return config;
  }
}
