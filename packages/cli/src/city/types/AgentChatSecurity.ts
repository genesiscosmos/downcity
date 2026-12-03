/**
 * Agent Chat Session 安全设置控制器类型。
 *
 * 只描述远程安全配置事务与 TUI 状态投影之间的依赖。
 */

import type {
  RemoteAgentSession,
} from "@downcity/agent";

/** Chat 安全设置控制器的构造依赖。 */
export interface AgentChatSecurityControllerOptions {
  /** 读取当前 TUI 激活的远程 Session。 */
  get_session: () => RemoteAgentSession | null;
  /** 读取当前 TUI 激活的 Session ID。 */
  get_session_id: () => string;
  /** Session 状态刷新成功后的投影回调。 */
  on_status: (input: {
    /** 当前 Session 是否正在执行 Turn。 */
    is_executing: boolean;
    /** 原执行仍需保护，控制面不能从 running 展示推断停止资格。 */
    live_execution: boolean;
  }) => void;
  /** 安全配置更新失败时的用户可见错误回调。 */
  on_error: (message: string) => void;
}
