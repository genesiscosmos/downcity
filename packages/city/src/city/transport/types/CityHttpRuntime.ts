/**
 * City HTTP 宿主运行时能力类型。
 *
 * City transport 先按 Agent ID 选中 Agent，再把模型解析等宿主能力投影给单
 * Agent HTTP router，避免路由层理解本地 Store 的实现。
 */

import type { RecordMethod } from "../../rpc/Resources.js";
import type { Agent } from "@downcity/agent";
import type { AgentBlockRuntime } from "@/block/types/BlockExecutionRuntime.js";
import type { WorkspaceRuntime } from "@/workspace/index.js";
import type { Hono } from "hono";
import type { ModelReference } from "@downcity/type";

/** 宿主为一个 Agent 提供的 HTTP 扩展。 */
export interface CityAgentHttpExtension {
  /** 已组合 SDK Router 的 Agent 子路由。 */
  router: Hono;

  /** CityHTTP 关闭时需要同步释放的宿主资源。 */
  dispose?(): void | Promise<void>;
}

/** City HTTP transport 所需的宿主能力。 */
export interface CityHttpRuntimeOptions {
  /** Authenticate discovery even when the Agent directory is empty. */
  authenticate_directory?: (request: Request) => void;
  /**
   * 客户端使用的显式 City HTTP/HTTPS 根地址，可包含反向代理保留的路径前缀。
   * 例如 https://city.example.com；与本机监听地址独立，不创建 Tunnel、证书或 DNS。
   * 配置此字段时必须提供 authorize_agent；禁止从 Host 或 Forwarded 请求头推断。
   * 未配置时仅使用实际非通配监听地址；该地址是否能被另一台设备访问由宿主负责。
   */
  public_url?: string;
  /**
   * 允许跨域访问 City HTTP 的精确 HTTP/HTTPS Origin 列表，例如 https://remote.downcity.ai。
   * 省略时不启用 CORS；传空列表时拒绝跨域来源。禁止通配符、路径和内嵌凭据。
   * 预检只允许 GET、POST、OPTIONS 及 Authorization、Content-Type，不替代 Agent 授权。
   */
  allowed_origins?: readonly string[];
  /** Batch equivalent of authorize_workspace_use for pagination and archive plans. */
  authorized_projects?: (request: Request, agent_id: string) => readonly string[];
  /** Rechecked for each explicit Work creation, independently of directory visibility. */
  authorize_workspace_use?: (input: {
    /** Current connection credentials. */ readonly request: Request;
    /** Agent selected by the caller and verified by the host. */ readonly agent_id: string;
    /** Stable registered project ID. */ readonly workspace_id: string;
  }) => boolean | Promise<boolean>;
  /** 持久宿主按 Agent 绑定一次事务入口。每次调用重新取得宿主和请求身份。 */
  sessions?: (agent_id: string) => HttpSessions;
  /** 按请求检查整个目录的可见性；如另有逐项策略，两者必须同时通过。 */
  describe_access?: (request: Request) => import('../../rpc/Resources.js').DirectoryAccess;
  /** 读取公开目录前逐次检查权限，权限快照不能代替此检查。 */
  authorize_directory?: (request: Request, operation: Exclude<import('../../../local/types/CityToken.js').CityTokenPermission, 'agents.create'>) => boolean | Promise<boolean>;
  /** 从持久化登记中读取公开项目摘要，包含尚未装配的项目。 */
  workspace_summaries?: () => readonly {
    /** 登记时的稳定项目 ID。 */ id: string;
    /** 仅显示项目名，不包含本地路径。 */ name?: string;
  }[];
  /** 单独批准自建 City 的基本 Agent 身份注册；不授予对新 Agent 的访问权限。 */
  authorize_agent_create?: (input: {
    /** 本次客户端请求，须验证调用者的创建权限。 */ readonly request: Request;
    /** 已校验的身份；不包含模型配置和审批策略。 */ readonly identity: Readonly<import('../../rpc/Resources.js').AgentIdentity>;
  }) => boolean | Promise<boolean>;
  /** 逐项批准公开 Block 摘要，不授予 Action 调用、安装或管理权限。 */
  authorize_block_summary?: (input: {
    /** 当前候选 Block 的稳定名称。 */ readonly block_id: string;
    /** 本次客户端请求，需重新验证调用身份。 */ readonly request: Request;
  }) => boolean | Promise<boolean>;

  /** 仅宿主可提供文件读取；实现必须按本次请求检查项目授权。 */
  read_project_file?: (request: Request, id: string, path: string) => Promise<string>;
  /** 每次调用及实际执行前检查精确 Block 和动作；不替代 Agent、项目和领域授权。 */
  authorize_action?: (request: Request, block: string, action: string, agent: string, project: string) => boolean;
  /** 与只读回调隔离，未显式提供时拒绝写入。 */
  authorize_records_write?: (input: {
    /** 受认证的本次请求。 */ readonly request: Request;
    /** 唯一应用作用域。 */ readonly scope: string;
    /** 目标集合。 */ readonly table: string;
    /** 只支持单键原子写入。 */ readonly method: 'set';
  }) => boolean | Promise<boolean>;
  /** 每次读取应用记录时检查调用者对整个集合的权限。未提供时禁止 HTTP 读取。 */
  authorize_records?: (input: {
    /** 由宿主认证的当前 HTTP 请求。 */ readonly request: Request;
    /** SDK 应用作用域，不是文件路径。 */ readonly scope: string;
    /** 需要读取的集合。 */ readonly table: string;
    /** 只读操作名。 */ readonly method: Extract<RecordMethod, 'get' | 'list'>;
  }) => boolean | Promise<boolean>;

  /** 逐项授权 Workspace 目录摘要，不授予进入项目或访问文件的权限。未配置时目录关闭。 */
  authorize_workspace_summary?: (input: {
    /** 当前候选项目的稳定标识。 */ readonly workspace_id: string;
    /** 由宿主验证身份的本次请求。 */ readonly request: Request;
  }) => boolean | Promise<boolean>;

  /** 为 Agent 发现及无 Workspace SDK 路由校验凭据；宿主提供时未授权 Agent 不可见。 */
  authorize_agent?: (input: {
    /** 待访问的 Agent。 */ readonly agent: Agent;
    /** 原始请求，供宿主使用现有认证策略。 */ readonly request: Request;
  }) => boolean | Promise<boolean>;

  /** 为一个 Agent 组合 Auth、控制台和应用专属路由。 */
  create_agent_extension?: (input: {
    /** 当前路由对应的本地 Agent。 */
    agent: Agent;
    /** 当前路由对应的 Agent Workspace 执行作用域。 */
    workspace: WorkspaceRuntime;
    blocks: AgentBlockRuntime;
    /** City 提供的标准 RemoteAgent SDK Router。 */
    sdk_router: Hono;
  }) => CityAgentHttpExtension;

  /**
   * 显式挂载到 City HTTP 根路径的宿主扩展 Router。
   * 不经过 Agent 授权回调；宿主必须为需要保护的路由配置自己的鉴权。
   * 不应在可经 Tunnel/公网访问的监听上挂载本机管理或未授权的内部接口。
   */
  city_router?: Hono;
}

/** Creation input after binding the authorized route to its project, if any. */
export interface HttpSessionCreation {
  /** Session partition selected by the caller. */ type: 'chat' | 'work';
  /** Optional business purpose, defaulted by the Agent. */ kind?: string;
  /** Optional initial title. */ title?: string;
  /** Only set from the authorized project route, never from the request body. */ workspace?: string;
}

/** 传输层只能访问宿主显式提供的会话操作，不持有存储和执行器。 */
export interface HttpSessions {
  /** 以宿主已核实的会话身份绑定控制事务，不缓存可变权限。 */
  control(address: import('../../rpc/Resources.js').SessionAddress): import('../SessionControl.js').SessionControl;
  /** 在已授权的会话上绑定本次请求的调用身份。 */
  commands(request: Request, address: import('../../rpc/Resources.js').SessionAddress): import('../../rpc/Resources.js').SessionCommands;
  /** 完成工作区解析、准备及提交后返回身份。 */
  create(input: HttpSessionCreation): Promise<import('@downcity/agent').AgentSessionInfo>;
  /** 使用宿主分支事务，保留锚点与原地替换语义。 */
  fork(id: string, type: string, options: import('@downcity/agent').AgentSessionForkInput): Promise<import('@downcity/agent').AgentSessionInfo>;
  /** 计划中的每个工作区必须分别通过当前请求的授权。 */
  archive: import('@downcity/agent').AgentSessionCollection['archive'];
}
