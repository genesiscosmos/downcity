/**
 * `city agent` 交互式 manager 类型。
 */

export interface AgentManagerAgentSummary {
  /** Agent 的稳定全局 ID。 */
  id: string;
  /** Agent 的用户可见名称；未自定义时与 ID 相同。 */
  name: string;
  /** Agent 配置中的默认模型 ID。 */
  execution_binding?: string;
  /** 仅普通且数据完整的未配置 Agent 提供引导；扩展可以自行提供模型。 */
  needs_model: boolean;
}
