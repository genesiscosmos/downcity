/** TUI 只读取远程执行状态；审批策略由用户在 Agent 配置中管理。 */
import type { AgentChatSecurityControllerOptions } from "@/city/types/AgentChatSecurity.js";

/** 刷新当前 RemoteSession 的运行状态与占用投影。 */
export class ChatSecurityController {
  private readonly options: AgentChatSecurityControllerOptions;

  /** @param options 当前 Session 与状态投影回调。 */
  constructor(options: AgentChatSecurityControllerOptions) {
    this.options = options;
  }

  /** 刷新当前 Session 状态。 */
  async refresh(): Promise<boolean> {
    try {
      const session = this.options.get_session();
      if (!session) return false;
      const status = await session.status();
      if (status.id !== this.options.get_session_id()) return false;
      this.options.on_status({
        is_executing: status.state === "running",
        live_execution: status.live_execution,
      });
      return true;
    } catch {
      return false;
    }
  }
}
