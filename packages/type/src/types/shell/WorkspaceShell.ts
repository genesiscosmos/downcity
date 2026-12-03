/** Workspace 可选 Shell 能力协议。 */

import type { AgentTool } from "@downcity/type";
import type { ShellSessionStatus } from "./ShellAction.js";
import type {
  SandboxNetworkMode,
  ShellProcessResult,
  WorkspaceSandboxMountRequest,
  WorkspaceSandboxSnapshot,
} from "./Sandbox.js";

/** Workspace Shell 执行一次受控命令的输入。 */
export interface WorkspaceShellSandboxCommandInput {
  /** 当前命令执行记录的稳定标识。 */
  execution_id: string;

  /** 要交给解释器执行的完整命令。 */
  cmd: string;

  /** 当前命令使用的 Workspace 工作目录。 */
  cwd: string;

  /** 当前命令使用的解释器绝对路径。 */
  shell_path: string;

  /** 是否使用 login shell 语义。 */
  login: boolean;

  /** 当前命令显式获得的环境变量。 */
  env: Readonly<Record<string, string>>;

  /** 是否通过 PTY 启动命令。 */
  terminal?: boolean;

  /** PTY 列数。 */
  cols?: number;

  /** PTY 行数。 */
  rows?: number;
}

/** Workspace Shell 执行一次受控命令的结果。 */
export interface WorkspaceShellSandboxCommandResult {
  /** 命令的标准输出。 */
  stdout: string;

  /** 命令的标准错误输出。 */
  stderr: string;

  /** 命令最终退出码。 */
  exit_code: number;

  /** Workspace Sandbox 返回的完整启动信息。 */
  spawn: ShellProcessResult;
}

/** 只读活动后台会话摘要；不包含一次性命令、输出、环境变量或进程控制句柄。 */
export interface WorkspaceActiveShell {
  /** Workspace 内稳定的 Shell 标识。 */
  shell_id: string;
  /** 已通过原执行路径脱敏的完整命令。 */
  cmd: string;
  /** 当前仍在启动或运行的进程阶段。 */
  status: "starting" | "running";
  /** 可信执行上下文登记的来源；无会话的 SDK 命令不设置。 */
  owner?: Pick<import("./ShellRuntime.js").ShellCompletionTarget, "agent_id" | "type" | "session_id">;
  /** 命令开始启动的毫秒时间戳，用于稳定排序。 */
  started_at: number;
}

/** 宿主只读的后台会话累计输出；只包含原执行路径已经脱敏的数据。 */
export interface WorkspaceShellOutput {
  /** 当前 Workspace 内稳定的后台 Shell 会话标识，不包含一次性 exec。 */
  shell_id: string;
  /** 原执行路径已脱敏的完整命令，不从进程或环境重新构造。 */
  cmd: string;
  /** 与活动摘要相同的可信执行上下文来源；缺少登记身份时省略。 */
  owner?: WorkspaceActiveShell["owner"];
  /** 已知进程阶段，包含 completed、failed、killed 终态；磁盘数据表示最后保存的状态，不探测或恢复进程。 */
  status: ShellSessionStatus;
  /** 已脱敏累计输出的尾部，最多 256000 个 JavaScript 字符；不消费 Agent 的输出读取位置。 */
  output: string;
  /** 累计输出因当前读取上限或底层缓冲保留策略而缺少前缀时为 true。 */
  truncated: boolean;
  /** 已记录的进程退出码；尚未记录时省略，不通过探测进程补全。 */
  exit_code?: number;
  /** 原执行路径记录的命令开始启动时间，Unix 毫秒时间戳。 */
  started_at: number;
}

/** 由 Workspace 持有并绑定到项目边界的命令执行能力。 */
export interface WorkspaceShell {
  /** 本 Shell 自行报告目标 Agent 的启动、运行和待回投占用；不返回命令或输出。 */
  inspect_agent_resources?(agent_id: string): Promise<import("./ShellAgentResources.js").ShellAgentReference[]>;
  /** 短暂关闭启动入口；已有启动/执行不取消，忙碌时拒绝获取。 */
  guard_agent_resources?(agent_id: string): () => void;

  /** 当前 Shell 向 Agent 暴露的命令与进程工具。 */
  readonly tools: Record<string, AgentTool>;

  /** 将 Shell 绑定到一个 Workspace 项目和私有数据作用域。 */
  bind(input: {
    /** Workspace 的稳定业务标识。 */
    workspace_id: string;
    /** 项目文件和命令 cwd 的根路径。 */
    root_path: string;
    /** Agent private runtime directory 私有数据根路径。 */
    data_path: string;
    /** 除 Workspace 之外显式授权给隔离环境的宿主目录。 */
    granted_mounts?: readonly WorkspaceSandboxMountRequest[];
    /** 隔离环境出网策略。 */
    network?: SandboxNetworkMode;
  }): void;

  /** 宿主可接入后台结果回投；Shell只发布进程事实，不直接执行模型。 */
  set_completion_handler?(handler: import("./ShellRuntime.js").ShellCompletionHandler): void;

  /** 更新后续进程使用的 Workspace 环境变量。 */
  set_env(env: Readonly<Record<string, string>>): void;

  /** 返回当前 Workspace Sandbox 的只读自省快照；尚未绑定时返回 null。 */
  describe_sandbox(): WorkspaceSandboxSnapshot | null;

  /** 在当前 Workspace 的持久 Sandbox 中执行一次命令。 */
  run_sandbox_command(
    input: WorkspaceShellSandboxCommandInput,
  ): Promise<WorkspaceShellSandboxCommandResult>;

  /** 关闭全部 Shell Sessions，并删除、重建当前 Shell 的持久 Sandbox。 */
  reset_sandbox(): Promise<void>;

  /** 返回当前内存中启动或运行的后台会话，排除一次性 exec；不恢复进程、不读取输出、不创建资源。 */
  get_active_sessions?(): WorkspaceActiveShell[];

  /**
   * 只读已有后台会话的有界脱敏累计输出与状态；不存在或非后台会话返回 null，读取错误抛出。
   * 可读取保留的终态内存或磁盘数据，不执行命令、发送 stdin、关闭进程、消费 Agent cursor，亦不创建 Sandbox 或恢复执行资源。
   */
  read_session_output?(shell_id: string): Promise<WorkspaceShellOutput | null>;

  /** 只观察活跃/启动中的进程；不创建 Sandbox。宿主移除项目必须先检查。 */
  has_active_sessions?(): boolean;

  /** 释放当前 Shell 的进程、PTY 与 Sandbox 资源。 */
  dispose(): Promise<void>;
}
