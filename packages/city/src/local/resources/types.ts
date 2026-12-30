/** 本机资源用例的装配依赖；CLI 和 Desktop 注入自身模型、Workspace 与展示失效适配。 */
import type { Agent } from "@downcity/agent";
import type { ModelReference, ModelClient } from "@downcity/type";
import type { CityCore as City } from "../../city/runtime/CityCore.js";
import type { LocalAgentConfig, LocalWorkspaceConfig } from "../types/LocalConfig.js";
import type { AgentRepository } from "../repositories/AgentRepository.js";
import type { WorkspaceRepository } from "../repositories/WorkspaceRepository.js";
import type { ResourceCoordinator } from "./ResourceCoordinator.js";
import type { ResourceChange } from "./types/ResourceChange.js";

/** 宿主注入；不存在时只允许配置与历史操作。 */
export interface ResourceHost {
  /** 唯一运行资源容器。 */
  city: City;
  /** 本机模型配置与运行实例。 */
  local_downtowns?: import('../runtime/LocalDowntowns.js').LocalDowntowns;
  /** 仅本机宿主持有的交互登录事务。 */
  logins?: import('../runtime/TownLogins.js').TownLogins;
  /** Public account views use only connection and account lookups. */
  account_views?: {
    /** 本机保存的公开账号信息。 */ repository: Pick<import('../types/LocalHost.js').LocalCityData['town_connections'], 'get' | 'accounts'>;
    /** 只查询导入来源的账号，不借用 City 的模型服务身份。 */ accounts: Pick<import('../runtime/ModelSources.js').ModelSources, 'get' | 'login_providers'>;
  };
  /** 当前宿主持有的全局上下文设置，保存后立即更新运行中的 City。 */
  settings: Pick<import('../types/LocalHost.js').LocalCityData['settings'], 'context_window' | 'recent_models' | 'models' | 'desktop_seed'>;
  /** 用宿主自己的产品配置装配 Agent，不恢复 Session。 */
  create_agent: (config: LocalAgentConfig) => Promise<Agent>;
  /** 在保存前解析模型；无模型返回 undefined。 */
  resolve_model: (model: ModelReference | undefined, config?: LocalAgentConfig) => Promise<ModelClient | undefined>;
  /** 为独占替换创建未挂载的新实例，不复用旧实例或提前登记。 */
  create_workspace?: (config: LocalWorkspaceConfig) => Promise<import("@downcity/type").WorkspaceRuntime>;
  /** 获取或懒装配已登记 Workspace；调用方先检查门禁。 */
  resolve_workspace: (config: LocalWorkspaceConfig) => Promise<import("@downcity/type").WorkspaceRuntime>;
  /** 按 Agent 装配私有日常对话 Workspace，不登记到项目 Repository。 */
  resolve_chat_workspace?: (agent_id: string) => Promise<import("@downcity/type").WorkspaceRuntime>;
  /** 可选的官方工具展示摘要，不能向客户端传递完整参数或输出。 */
  summarize_tool?: (part: Readonly<import('@downcity/type').SessionAgentToolPart>) => import('@downcity/type').JsonObject;
  /** 保留宿主已有明确 Session 模型覆盖；只在在线执行准备时应用。 */
  prepare_session?: (agent_id: string, session: import("@downcity/agent").AgentSession) => Promise<void>;
  /** 首次恢复队列前等待宿主的初始 Block 完成装配。 */
  chat_ready?: Promise<void>;
  /** 已入队的消息投递失败，向本机编辑器报告不含执行载荷的草稿。 */
  delivery_failed?: (entry: import('./ChatInbox.js').ChatEntry) => void;
  /** 活跃 Shell 等不在 Session actor 中的工作预检。 */
  assert_workspace_idle: (workspace_id: string) => Promise<void>;
  /** Workspace 预检成功后、释放之前注销宿主订阅，保留所有持久化快照/覆盖。 */
  release_workspace?: (workspace_id: string) => void | Promise<void>;
  /** Session 停止、Agent 运行实例移除后，释放其私有 main Workspace 与宿主订阅。 */
  release_agent: (agent_id: string) => Promise<void>;
  /** 按数据库成员关系刷新受影响的 Group 运行实例。 */
  sync_groups?: () => Promise<void>;
  /** 按宿主既有进程环境优先级重载 Workspace Env，不统一覆盖各产品身份边界。 */
  refresh_env?: (workspace_id?: string) => Promise<void>;
  /** 产品视图失效；在实际提交之后通知。 */
  invalidate: (change: ResourceChange) => void;
}

/** 持有 root 租约的同一组业务依赖。 */
export interface ResourceDependencies {
  /** 独立 City 对应的本机窗口交互。 */ desktop?: import('./DesktopEvents.js').DesktopEvents;
  /** 宿主已装配的共享扩展用例，离线普通资源浏览可省略。 */
  block_sources?: import("../blocks/LocalBlockPlatform.js").LocalBlockPlatform;
  /** 离线显式模型选择使用的 Town resolver，不装配 Agent 或启动宿主。 */
  resolve_model?: (model: ModelReference) => Promise<ModelClient>;
  /** 已经规范化并验证身份的 root。 */
  root_path: string;
  /** Agent 唯一配置仓储。 */
  agents: AgentRepository;
  /** owner 已装配的 Town 管理入口；缺失能力时拒绝跨进程命令，不绕过 owner 写仓储。 */
  town?: import("./ManagementChannel.js").ResourceDispatcher;
  /** 无 DB 的空 root 用 null；任何创建请求由写适配先打开 DB。 */
  workspaces: WorkspaceRepository | null;
  /** 持久群组登记；未初始化的数据根没有群组。 */
  groups?: import("../repositories/GroupRepository.js").GroupRepository | null;
  /** root 生命周期级协调器，与懒解析入口共享。 */
  coordinator: ResourceCoordinator;
  /** 在线宿主；离线只读不能装配该对象。 */
  host?: ResourceHost;
  /** 持有离线共享租约，只读 SQLite 使用 immutable 模式。 */
  immutable: boolean;
  /** Agent 详情与 ID 复用检查使用的外部引用摘要，不参与删除。 */
  agent_references: (agent_id: string) => Promise<Record<string, unknown>[]>;
  /** 离线配置同样复用领域所有者的结构化引用提取，不在控制面搜索任意 JSON。 */
  block_configuration_agent_ids?: (block_id: string, config: Record<string, unknown>) => readonly string[];
}
