/** Agent 永久删除的所有者报告与操作协议；不携带业务正文或私密配置。 */

import type { AgentResourceFinding, AgentResourceOwner } from "../../../city/types/AgentResourceOwner.js";

/** 删除只消费所有者公开事实，不建立第二套资源协议。 */
export type AgentDeletionFinding = AgentResourceFinding;
/** 宿主注册的所有者端口。 */
export type AgentDeletionOwner = AgentResourceOwner;

/** inspect 与最终复核使用完全相同的事实投影。 */
export interface AgentDeletionInspection {
  /** 被检查的 Agent 稳定 ID。 */
  agent_id: string;
  /** 当前定义的内容 revision，用于条件执行。 */
  revision: string;
  /** 当前 Agent 目录实例身份；同名重建后改变，用于拒绝旧确认。 */
  incarnation: string;
  /** 所有者均能证明空闲且无强引用时才为 ready。 */
  status: "ready" | "blocked" | "needs_review";
  /** 真实阻塞与证据缺口分别保留其 status。 */
  findings: AgentDeletionFinding[];
}

/** 删除操作持久化事实；同 operation_id 永远绑定原始目录实例。 */
export interface AgentDeletionOperation {
  /** Original Agent-isolated Power directories, frozen before runtime release and never rediscovered during cleanup. */
  power_scopes?: readonly import("../PowerAgentData.js").PowerAgentDataScope[];
  /** 客户端在发送前分配的幂等 UUID。 */
  operation_id: string;
  /** 原 Agent ID；清理永远不能重新按此 ID 解析活动目录。 */
  agent_id: string;
  /** 原定义内容 revision，不包含更新时间。 */
  revision: string;
  /** 原目录设备号与 inode，防止旧操作删除同名新实例。 */
  incarnation: string;
  /** prepared 尚未提交；committed 仅待清理；completed 已清理；needs_review 无法确认。 */
  state: "prepared" | "committed" | "completed" | "needs_review";
  /** 目录已原子移出活动 Agent scope 的事实。 */
  committed: boolean;
  /** 已提交但物理清理尚未完成。 */
  cleanup_pending: boolean;
  /** 首次接受请求时间，ISO 8601 格式。 */
  created_at: string;
  /** 最近一次事实更新的时间，ISO 8601 格式。 */
  updated_at: string;
  /** 最近一次失败的安全摘要；不能据此推断提交状态。 */
  error?: string;
}

/** 删除执行回执，逻辑提交与物理清理分别呈现。 */
export interface AgentDeletionResult {
  /** 原目标 Agent 稳定 ID。 */
  agent_id: string;
  /** 仅目录已移出活动 scope 时为 true。 */
  deleted: boolean;
  /** 可恢复的原操作提交及清理事实。 */
  operation: AgentDeletionOperation;
}

/** 操作事实的只读查询回执。 */
export interface AgentDeletionOperationResult {
  /** 当前快照可见的操作；null 不代表失联请求没有执行。 */
  operation: AgentDeletionOperation | null;
}
