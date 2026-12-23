/** 独立的 MCP Power。每个实例独占其连接、授权会话和宿主动作。 */
import type { PowerDefinition, PowerLifecycleContext } from "@downcity/city/power";
import { McpRuntime } from "./runtime/McpRuntime.js";

export class McpPower implements PowerDefinition {
  readonly name = "mcp";
  readonly title = "MCP";
  readonly description = "Discover explicitly shared MCP servers and tools on demand. External calls require approval.";
  private readonly runtime = new McpRuntime();
  readonly actions = this.runtime.actions;

  /** 静态提示不读取任何服务器定义或工具描述。 */
  async system(): Promise<string> {
    return this.runtime.system();
  }

  async initialize(context: PowerLifecycleContext): Promise<void> {
    await this.runtime.initialize(context);
  }

  async dispose(): Promise<void> {
    await this.runtime.dispose();
  }
}
