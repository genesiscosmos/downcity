/** Shell 面向 Agent 生命周期的只读事实；不暴露命令、输出或进程控制能力。 */
export interface ShellAgentReference {
  /** 正在启动/运行、待回投，或离线无法核实的进程事实。 */
  kind: "shell_process" | "shell_admission" | "shell_delivery" | "shell_unknown_process";
  /** 可定位的 Shell 标识，准入阶段尚未分配时可省略。 */
  shell_id?: string;
  /** 已知来源会话的永久标识。 */
  session_id?: string;
  /** 进程或回投的当前状态。 */
  state?: string;
}

/** 已定位到本机 Workspace scope 的 Shell 引用。 */
export interface ShellWorkspaceAgentReference extends ShellAgentReference {
  /** Shell scope 的 Workspace 稳定标识。 */
  workspace_id: string;
}
