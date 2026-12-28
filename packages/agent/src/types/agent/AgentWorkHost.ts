/**
 * Agent 工作协作的宿主端口。
 * 容器负责主体发现与项目解析，Agent 只借用端口，不依赖 City 实现或复制其索引。
 */
import type { WorkspaceRuntime } from "@downcity/type";
import type { Agent } from "@/agent/Agent.js";

/** 随容器绑定建立、解绑时释放的工作协作能力。 */
export interface AgentWorkHost {
  /** 只给宿主交互服务提供当前主体的历史查询，不暴露其余 Session 存储能力。 */
  bind_interaction_reader?: (read: (query?: import("../store/SessionStore.js").SessionInteractionQuery) =>
    Promise<import("./AgentInteractions.js").AgentInteraction[]>) => void;
  /** City 为实际执行对象绑定独立的交互分区；脱离 City 的 Agent 使用本地分区。 */
  open_interactions?: (owner: object, options: ConstructorParameters<typeof import("../../session/messages/SessionInteractions.js").SessionInteractions>[0]) => import("../../session/messages/SessionInteractions.js").SessionInteractions;
  /** 仅绑定给当前 Agent 的规则集合；不提供跨主体管理入口。 */
  readonly hooks?: import("./AgentHook.js").AgentHooks;
  /** 绑定当前 Agent 的持久 TypeScript 订阅集合，独立运行时可不提供。 */
  readonly subscriptions?: import("./AgentSubscription.js").AgentSubscriptions;
  /** 宿主为本 Agent 单独提供的持久会话集合；由 Agent 负责排空与释放。 */
  open_sessions?: () => import("../store/SessionStore.js").SessionStore;
  /** 枚举同一容器内持有委派记录的主体，供跨主体子工作等待与取消。 */
  list_agents: () => readonly Agent[];
  /** 按稳定标识解析同一容器中的目标 Agent；不存在时必须抛出错误。 */
  resolve_agent: (agent_id: string) => Agent;
  /** 为当前绑定的 Agent 解析已登记的项目 Workspace。 */
  resolve_workspace: (workspace_id: string) => Promise<WorkspaceRuntime>;
}
