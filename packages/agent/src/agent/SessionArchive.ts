/**
 * Session 子树归档流程。
 *
 * Worker持久化固定后序UUID计划，集合预留全部待提交地址并检查缓存节点空闲。
 * 按计划归档；部分失败用原operation_id恢复，不重新扫描或选取重建后的活动记录。
 * 宿主通知不在这里等待，避免回调延长关系保护或在重入时产生死锁。
 */
import { randomUUID as random_uuid } from "node:crypto";
import { SessionArchiveOperationError } from "./SessionArchiveOperationError.js";
import type { AgentArchivePlan } from "@/types/store/AgentArchivePlan.js";
import { normalize_session_id } from "@/session/SessionIdentity.js";
import { normalize_session_type, SESSION_TYPE_WORK } from "@downcity/type";
import type { AgentLocalArchiveInput, AgentArchiveSessionResult } from "@/types/agent/SessionTypes.js";
import type { SessionArchiveOptions } from "@/types/agent/SessionArchive.js";
import type { AgentManagedSession } from "@/types/session/SessionOptions.js";

/** 在集合扫描保护内生成计划，预留后只操作待归档子树。 */
export async function archive_session_subtree(input: AgentLocalArchiveInput, options: SessionArchiveOptions): Promise<AgentArchiveSessionResult> {
  const session_id = normalize_session_id(input?.id || "");
  if (!session_id) throw new Error("sessions.archive requires a non-empty id");
  const type = normalize_session_type(input.type ?? SESSION_TYPE_WORK);
  if (input.root_session_id !== undefined && input.root_session_id !== session_id) throw new Error("session_archive_operation_conflict");
  const operation_id = input.operation_id ?? random_uuid();
  const locked = new Map<string, AgentManagedSession>();
  let plan: AgentArchivePlan | undefined;
  try {
    plan = await options.store.prepare_archive({ operation_id, session_id, type });
    if (input.expected_workspace_id !== undefined || input.expected_kind !== undefined) {
      const root = plan.nodes.find(node => node.session_id === session_id && node.type === type);
      if (!root || (input.expected_workspace_id !== undefined && root.workspace_id !== input.expected_workspace_id)
        || (input.expected_kind !== undefined && root.kind !== input.expected_kind)) {
        throw new SessionArchiveOperationError(operation_id, undefined, plan, session_id, "session_archive_address_conflict");
      }
    }
    // 校验权威固定计划，覆盖跨 Workspace 后代和重试；全部通过后才关闭输入或提交。
    for (const node of plan.nodes) if (node.workspace_id) options.assert_workspace_access?.(node.workspace_id);
    const pending = plan.nodes.filter(node => node.committed_at === null);
    options.reserve_sessions(pending.map(node => ({ id: node.session_id, type: node.type })));
    // 恢复后会沿用 UUID。旧计划重试只能释放仍属于原归档版本的句柄。
    const committed = plan.nodes.filter(node => node.committed_at !== null);
    const archived_versions = new Map(committed.length
      ? (await options.store.archive_entries()).map(entry => [entry.session_id, entry.archived_at] as const) : []);
    for (const node of committed) {
      const cached = options.get_cached(node.session_id, node.type);
      if (!cached) continue;
      if (archived_versions.get(node.session_id) !== node.committed_at || (await cached.get_info()).id !== node.session_id) continue;
      cached.begin_archive();
      await options.store.commit_archive_node({ operation_id, root_session_id: plan.root_session_id, fingerprint: plan.fingerprint, position: node.position });
      cached.finish_archive(true); cached.dispose_title_generation?.(); cached.clear_secrets();
      options.remove_cached(node.session_id, node.type);
      options.record_removal({ action: "archived", session_id: node.session_id, type: node.type,
        kind: node.kind, ...(node.workspace_id ? { workspace_id: node.workspace_id } : {}) });
    }
    // 先预留全部逻辑地址，再核对缓存真实UUID并关闭输入；不取得重建记录的句柄。
    for (const node of pending) {
      const cached = options.get_cached(node.session_id, node.type);
      if (!cached) continue;
      const info = await cached.get_info();
      if (info.id !== node.session_id) throw new Error("session_archive_record_changed");
      cached.begin_archive(); locked.set(node.session_id, cached);
    }
    for (const node of pending) {
      plan = await options.store.commit_archive_node({ operation_id, root_session_id: plan.root_session_id,
        fingerprint: plan.fingerprint, position: node.position });
      const cached = locked.get(node.session_id);
      cached?.finish_archive(true); locked.delete(node.session_id);
      cached?.dispose_title_generation?.(); cached?.clear_secrets();
      if (cached) options.remove_cached(node.session_id, node.type);
      options.record_removal({ action: "archived", session_id: node.session_id, type: node.type,
        kind: node.kind, ...(node.workspace_id ? { workspace_id: node.workspace_id } : {}) });
    }
    const archived_at = plan.nodes.at(-1)!.committed_at!;
    return { session_id, operation_id, root_session_id: plan.root_session_id, plan_fingerprint: plan.fingerprint,
      archived_at, changed: pending.length > 0,
      ...(!pending.length && archived_versions.get(session_id) !== archived_at && { superseded: true }) };
  } catch (error) {
    if (error instanceof SessionArchiveOperationError) throw error;
    throw new SessionArchiveOperationError(operation_id, error, plan, input.root_session_id);
  } finally {
    for (const cached of locked.values()) cached.finish_archive(false);
  }
}
