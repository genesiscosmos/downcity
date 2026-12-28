/**
 * City 生命周期类型。
 *
 * City 维护 Agent 集合与 transport，并协调已加入 Agent 的运行时生命周期。
 */

import type { ApplicationObject, ApplicationPolicy } from "../../application/types/Application.js";
import type { CityCreateAgent } from "@/city/types/CityCreateAgent.js";
import type { CityHttpRuntimeOptions } from "@/city/transport/types/CityHttpRuntime.js";
import type { CityRpcRuntimeOptions } from "@/city/transport/types/CityRpcRuntime.js";
import type { Agent, SessionProgramContext, SessionProgramExecutor } from "@downcity/agent";
import type { BlockJsonValue, BlockActionResult } from "../../block/index.js";
import type { TownOptions } from "@/town/types/Town.js";
import type { WorkspaceRuntime } from "@/workspace/index.js";
import type { CityEnvironment } from "./CityEnvironment.js";
import type { Group } from "@downcity/agent";
import type { CityBlockCollection, CityBlockHost } from "@/city/types/CityBlock.js";

/** City 的资源容器构造参数。 */
export interface CityOptions extends CityEnvironment {
  /** 宿主为已批准的工程版本和精确 URL 提供 Bearer 认证。未授权的组合必须返回 undefined。 */
  project_bearer?: import("../../block/projects/ProjectNetwork.js").ProjectBearer;
  /** 宿主默认模型；群和成员分别按用途继承。 */
  models?: import('@downcity/type').ModelOverrides;
  /** 宿主可提供附带调用记录的决策客户端工厂。 */
  decision_client?: NonNullable<import('@downcity/type').CityRuntime['decision_client']>;
  /** 当前 City 的默认会话窗口，缺省或 auto 时使用模型完整容量。 */
  context_window?: import("@downcity/type").ContextWindowPolicy;
  /** 宿主提供的稳定来源 ID；持久宿主应从 root 恢复，内存 City 省略时生成临时 ID。仅用于记录。 */
  city_id?: string;

  /** Town 的多 Downtown 连接、模型/Service 聚合与宿主登录适配器。 */
  town?: TownOptions;

  /** City 持有的 Workspace 资源集合；每个 Workspace ID 必须唯一。 */
  workspaces?: readonly WorkspaceRuntime[] | Readonly<Record<string, WorkspaceRuntime>>;

  /** City 启动时注册的 Agent；对象键只用于调用方组织代码，Agent ID 仍是唯一身份。 */
  agents?: readonly Agent[] | Readonly<Record<string, Agent>>;

  /** City 启动时注册的 Group；成员 Agent 必须已经在当前 City 中。 */
  groups?: readonly Group[] | Readonly<Record<string, Group>>;

  /** Block 生命周期使用的平台配置、通知与系统能力。 */
  block_host?: CityBlockHost;

  /** City 启动时登记的 Block catalog。 */
  blocks?: CityBlockCollection;

  /** HTTP/RPC transport 与宿主扩展配置；仅供宿主装配层使用。 */
  runtime?: CityRuntimeOptions;
}

/** 仅限已装配的本地宿主程序。动作继承本次 Session，不能从输入覆盖调用身份。 */
export interface CityProgramContext extends SessionProgramContext {
  /** 通过 City 的统一校验和审批路径执行；工具专属审批无法在程序中伪造。 */
  run_action(block: string, action: string, payload?: BlockJsonValue): Promise<BlockActionResult>;
}

/** City 构造时可注入的 transport 扩展能力。 */
export interface CityRuntimeOptions {
  /** 可信宿主装配的版本化程序执行端口；绑定 City 时只使用 City 的授权实现。 */
  readonly program_executor?: (input: Parameters<SessionProgramExecutor>[0], context: CityProgramContext) => ReturnType<SessionProgramExecutor>;
  /** 宿主显式挂载的公开应用对象；真实服务不进入通用 BlockContext。 */
  application_objects?: readonly ApplicationObject[];
  /** 宿主应用能力授权策略；不能通过脚本或普通配置修改。 */
  application_policy?: ApplicationPolicy;
  /** 宿主生命周期门禁；任何 transport 进入已有或懒装配 Workspace 前调用。 */
  assert_resource_access?: (agent_id: string, workspace_id: string) => void;
  /** 创建持久 Agent 并注册到当前 City；宿主负责配置落盘、模型装配与失败回滚。 */
  create_agent?: CityCreateAgent;
  /** SDK 传入基本身份时使用的登记事务。仅在宿主批准创建后执行，返回已加入当前 City 的实例。 */
  register_agent?: (identity: import('../rpc/Resources.js').AgentIdentity) => Promise<Agent>;
  /** 按需为 Agent 创建指定 Workspace；City 不读取任何持久化配置。 */
  resolve_workspace?: (
    agent: Agent,
    workspace_id: string,
  ) => WorkspaceRuntime | Promise<WorkspaceRuntime>;

  /** HTTP transport 的模型解析和宿主扩展路由。 */
  http?: CityHttpRuntimeOptions;

  /** RPC transport 的模型解析与环境刷新能力。 */
  rpc?: CityRpcRuntimeOptions;
}

/** City 管理的 Agent 集合。 */
export interface CityAgents {
  /**
   * 添加一个已经实例化的 Agent，并建立它与当前 City 的资源绑定。
   * 重复 Agent ID 或已属于其他 City 时必须失败。
   */
  add(agent: Agent): Agent;
  /** 按稳定 ID 获取 Agent；不存在或正在移除时返回 null。 */
  get(agent_id: string): Agent | null;
  /** 返回当前 City 管理的 Agent 稳定快照。 */
  list(): readonly Agent[];
  /** 停止、释放并移除 Agent；不存在时返回 null。 */
  remove(agent_id: string): Promise<Agent | null>;
}

/** City 管理的 Group 集合。 */
export interface CityGroups {
  /** 加入一个已经创建的 Group；成员必须已经加入当前 City。 */
  add(group: Group): Group;
  /** 按稳定 ID 获取 Group。 */
  get(group_id: string): Group | null;
  /** 返回当前 City 管理的 Group 稳定快照。 */
  list(): readonly Group[];
  /** 释放并移除 Group。 */
  remove(group_id: string): Promise<Group | null>;
}

/** City 管理的 Workspace 集合。 */
export interface CityWorkspaces {
  /** 添加一个 Workspace 并交由 City 管理；重复实例直接返回，重复 ID 的其他实例失败。 */
  add(workspace: WorkspaceRuntime): WorkspaceRuntime;
  /** 按稳定 ID 获取 Workspace；不存在时返回 null。 */
  get(workspace_id: string): WorkspaceRuntime | null;
  /** 返回当前 City 管理的 Workspace 稳定快照。 */
  list(): readonly WorkspaceRuntime[];
  /** 停用旧 Workspace 后调用宿主工厂重建；期间及失败后拒绝进入和 add，显式重试 replace 才恢复。工厂可在旧实例清理成功后保存配置。 */
  replace(workspace_id: string, create: () => Promise<WorkspaceRuntime>): Promise<WorkspaceRuntime>;
  /** 释放并移除 Workspace；不存在时返回 null。 */
  remove(workspace_id: string): Promise<WorkspaceRuntime | null>;
}

/** City 同时启动 HTTP 与 RPC transport 的监听参数。 */
export interface CityListenOptions {
  /** HTTP transport 监听参数；省略时不启动 HTTP。 */
  http?: {
    /** HTTP 监听地址。 */
    host?: string;
    /** HTTP 监听端口。 */
    port: number;
  };

  /** RPC transport 监听参数；省略时不启动 RPC。 */
  rpc?: {
    /** RPC 监听地址。 */
    host?: string;
    /** RPC 监听端口。 */
    port?: number;
  };
}
