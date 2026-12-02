/** 资源所有者面向 Agent 生命周期的窄报告协议；不暴露内部表、存储或 Power 私密配置。 */

/** 所有者认定的强引用、运行占用或证据缺口。 */
export interface AgentResourceFinding {
  /** 提供事实的所有者稳定名称。 */
  owner: string;
  /** blocked 表示明确占用，unknown 表示证据不足。 */
  status: "blocked" | "unknown";
  /** 由所有者定义的原因种类。 */
  kind: string;
  /** 公开资源地址与安全原因摘要，不含正文或凭据。 */
  details: Record<string, unknown>;
}

/** 宿主收集并注册，各所有者维护自身事实源与写入入口。 */
export interface AgentResourceOwner {
  /** 稳定所有者名称，用于报告定位。 */
  id: string;
  /** 本所有者配置的结构化 Agent 强引用；宿主在同一配置提交事务中校验存在性与门禁。 */
  configuration_agent_ids?: (config: Record<string, unknown>) => readonly string[];
  /** 读取自己的引用与运行占用，不恢复执行器或启动服务。 */
  inspect: (agent_id: string) => Promise<AgentResourceFinding[]>;
  /** 同步关闭相关写入入口并结算已接受写入；返回释放函数。离线独占租约可省略。 */
  guard?: (agent_id: string) => Promise<() => void>;
}
