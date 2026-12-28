/** 本机只读 Shell 状态投影；执行身份与展示身份保持分离。 */
import type { WorkspaceActiveShell, WorkspaceShellOutput } from "@downcity/type/shell";

/** 当前会话或其后代拥有的活动 Shell。 */
export interface SessionShell extends WorkspaceActiveShell {
  /** Workspace 与 Shell 的组合身份，供界面稳定去重。 */
  key: string;
  /** 实际拥有该 Shell 的 Workspace，可能与来源主会话的 Workspace 不同。 */
  workspace_id: string;
  /** 来源会话标题、Agent 和永久 ID，标题重复时仍可辨认。 */
  session_label: string;
}

/** 只读输出请求：主会话限制可查看范围，Workspace 与 Shell 精确定位进程。 */
export interface SessionShellAddress {
  /** 打开列表时的范围根 Agent。 */
  agent_id: string;
  /** 范围根 Session 的永久 ID，允许查看自身及其后代。 */
  session_id: string;
  /** 范围根 Session 分类，身份匹配时不可省略。 */
  type: string;
  /** Shell 实际所属 Workspace 的稳定 ID。 */
  workspace_id: string;
  /** Workspace 内唯一 Shell ID。 */
  shell_id: string;
}

/** 已校验会话归属、仅供查看的输出快照；不包含任何进程控制句柄。 */
export type SessionShellOutput = WorkspaceShellOutput;
