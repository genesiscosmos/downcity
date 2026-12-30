/** City 连接上的业务引用。只保留跨进程可用的字段和操作。 */
import type { AgentArchiveSessionInput, AgentArchiveSessionResult, AgentListSessionsInput, AgentSessionActor, AgentSessionControl, AgentSessionAnswer, RemoteAgentSession } from '@downcity/agent';
import type { SessionType } from '@downcity/type';
import type { RemoteCityAgentInfo } from '../../types/remote/RemoteCity.js';

/** 新建 Agent 所需的公开身份。 */
export interface CityAgentInput {
  /** 本机登记可省略，由 City 根据名称分配；自建实例必须指定。 */
  id?: string;
  /** 本机 Agent 的角色列表。 */
  role?: string[];
  /** 本机 Agent 使用的完整指令。 */
  instruction?: string;
  /** 本机 Block 提供的 Agent 定义标识。 */
  definition_id?: string;
  /** 本机模型目录中的明确选择。 */
  model?: import('@downcity/type').ModelReference;
  /** 选择模型时确认的账号绑定，变更后拒绝提交。 */
  binding_id?: string;
  /** 模型的推理档位，空字符串清除设置。 */
  reasoning_effort?: string;
  /** 本机工具调用的用户审批策略。 */
  approval_mode?: import('@downcity/type').AgentApprovalMode;
  /** 显示名称。 */
  name: string;
  /** 对外能力说明。 */
  description?: string;
}

/** 会话目录项。 */
export interface CitySessionInfo {
  /** 在所属 Agent 与分类中的标识。 */
  id: string;
  /** 会话分类。 */
  type: SessionType;
  /** 业务用途。 */
  kind: string;
  /** 用户可见标题。 */
  title: string | null;
  /** 已保存的消息数。 */
  message_count: number;
  /** 归档列表返回的精确版本，恢复时原样传回。 */
  archived_at?: number;
}

/** 会话引用随所属 City 连接关闭。 */
export interface CitySession extends Pick<AgentSessionActor, 'id' | 'type' | 'kind' | 'messages'>, AgentSessionControl, Omit<import('../rpc/Resources.js').SessionCommands, 'send' | 'stop' | 'receipt' | 'fork'> {
  /** 获取引用时的工作区标识；未提供工作区的远端会话可缺省。 */
  readonly workspace_id?: string;
  /** 手动压缩上下文，返回是否完成压缩。 */
  compact(): Promise<boolean>;
  /** 执行前读取会额外确认原工作区可用。 */
  settings(options?: { /** 提交前校验工作区，准备运行事件订阅。 */ for_execution?: boolean }): ReturnType<import('../../local/resources/SessionResources.js').SessionResources['settings']>;
  /** 修改会话模型或按作用域修改上下文窗口。 */
  set_settings(settings: (import('@downcity/agent').AgentSessionSettings & { /** 默认只写当前会话。 */ scope?: 'session' })
    | (import('@downcity/type').ContextWindowUpdate & { /** 修改上级的窗口默认值。 */ scope: 'city' | 'agent' })): ReturnType<CitySession['settings']>;
  /** 保存标题，返回规范化的值。 */
  rename(title: string): Promise<string>;
  /** 永久删除当前活动记录。 */
  remove(): Promise<boolean>;
  /** 从指定消息创建分支，保留锚点。 */
  fork(message_id: string, title?: string): Promise<CitySession>;
  /** 替换原用户消息或在分支内重发，返回实际受理的会话和 Turn。 */
  rewrite(input: {
    /** 原始用户消息 ID。 */
    message_id: string;
    /** 替换原历史或新建分支。 */
    action: 'replace' | 'fork';
    /** 可选的新分支标题。 */
    title?: string;
    /** 已转换的内容和预期模型绑定。 */
    message: import('../../local/resources/ChatInbox.js').ChatSubmission;
    /** 本次提交的稳定身份。 */
    request_id: string;
  }): Promise<{ /** 受理输入的会话。 */ session: CitySession; /** 已受理的 Turn。 */ turn_id: string }>;

  /** 仅本机可信入口接收私密回答，不返回答案内容。 */
  submit_private_question(input: AgentSessionAnswer): Promise<void>;
  /** 查询已受理请求，不恢复执行或重发。远程回执只返回状态，result 固定为 null，正文从历史读取。 */
  receipt(request_id: string): ReturnType<import('../../local/resources/SessionResources.js').SessionResources['receipt']>;
  /** 等待订阅就绪，返回取消订阅函数。 */
  watch: RemoteAgentSession['watch'];
  /** 读取本机 Chat 尚未完成投递的草稿，不触发执行。 */
  pending(): Promise<import('../../local/resources/ChatInbox.js').ChatEntry[]>;
  /** 本机 Chat 入队。草稿供界面恢复，返回请求标识时尚不保证已经产生 Turn。 */
  enqueue(message: import('../../local/resources/ChatInbox.js').ChatSubmission, request_id: string, draft: Record<string, unknown>): Promise<{
    /** 后续查询历史回执时使用的原始请求标识。 */ request_id: string;
  }>;
  /** 只等待输入受理，结束状态由订阅或历史确认。 */
  send(message: string | import('../../local/resources/ChatInbox.js').ChatSubmission, request_id?: string): Promise<{
    /** 发送请求标识。 */ request_id: string;
    /** 接收该消息的执行轮次。 */ turn_id: string;
  }>;
}

/** 本机只读记录地址。归档选择与活动记录严格分离。 */
interface SessionRecordAddress {
  /** 不可变会话标识。 */ session_id: string;
  /** 省略时按记录 UUID 查询。 */ type?: string;
  /** 只读归档，默认只查活动会话。 */ archived?: boolean;
  /** 提交查询时已知的工作区。 */ expected_workspace_id?: string;
  /** 提交查询时已知的用途。 */ expected_kind?: string;
}

/** 绑定访问凭据和生命周期的 Agent。 */
export interface CityAgent extends RemoteCityAgentInfo {
  /** 本机创建回执中的资料快照；不会随后续编辑自动刷新。 */
  summary?: Awaited<ReturnType<import('../../local/resources/AgentResources.js').AgentResources['catalog']>>[number];
  /** 省略分类时使用 chat。 */
  sessions: {
    /** 本机工作区最近活动时间，按工作区标识索引。 */
    workspace_activity(): Promise<Record<string, number>>;
    /** 本机目录页，保留层级、时间戳和持久化游标。 */
    catalog(input: {
      /** 查询分类。 */ type: string;
      /** 仅查归档记录。 */ archived?: boolean;
      /** 限定工作区。 */ workspace_id?: string;
      /** 限定会话用途。 */ kind?: string;
      /** 目录检索文本。 */ query?: string;
      /** 上一页的分页标识。 */ cursor?: string;
      /** 请求条数。 */ limit?: number;
    }): ReturnType<import('../../local/resources/SessionResources.js').SessionResources['catalog']>;
    /** 读取持久化元数据和已有执行状态，可带一页摘要消息。 */
    record(input: SessionRecordAddress & {
      /** 同时读取最多 50 条摘要消息。 */ messages?: boolean;
      /** 只取此序号之前的历史。 */ before_sequence?: number;
    }): ReturnType<import('../../local/resources/SessionResources.js').SessionResources['record']>;
    /** 按展示版本读取经过过滤的单条工具详情。 */
    tool_detail(input: Required<SessionRecordAddress> & {
      /** 所属消息。 */ message_id: string;
      /** 目标工具部分。 */ part_id: string;
      /** 摘要中的版本。 */ version: string;
    }): ReturnType<import('../../local/resources/SessionResources.js').SessionResources['tool_detail']>;
    /** 查询默认 Chat，显式请求创建时才修复失效选择。 */
    default_chat(options?: {
      /** 缺少活动默认会话时，在 Agent 私有工作区创建。 */ create?: boolean;
    }): Promise<CitySession | null>;
    /** 新建会话，项目工作会话可指定已注册的项目。 */
    create(input?: {
      /** 会话分类。 */ type?: SessionType;
      /** 自定义用途。 */ kind?: string;
      /** 工作项目标识。 */ workspace_id?: string;
    }): Promise<CitySession>;
    /** 按原始地址归档整棵会话树；失败后使用相同的操作标识重试，默认分类为 chat。 */
    archive(input: AgentArchiveSessionInput & {
      /** 本机管理连接可指定原归档计划根会话的工作区。 */ workspace_id?: string;
      /** 本机管理连接可指定根会话用途，不约束后代。 */ kind?: string;
    }): Promise<AgentArchiveSessionResult>;
    /** 恢复指定版本及同次归档后代，返回实际恢复的会话 ID。 */
    restore(id: string, archived_at: number, type: 'chat' | 'work'): Promise<string[]>;
    /** 只绑定地址；读取时才检查存在性与权限，不推断 kind 或 Workspace。 */
    ref(id: string, type?: SessionType, options?: {
      /** 只读取归档记录；默认只读取活动记录，两者不相互回退。 */ archived?: boolean;
    }): Pick<CitySession, 'id' | 'type' | 'messages'>;
    /** 使用完整地址获取已有会话。 */
    get(id: string, selection?: SessionType | {
      /** 会话分类，省略时使用 chat。 */ type?: SessionType;
      /** 期望的持久化工作区，地址不一致时拒绝打开。 */ workspace_id?: string;
      /** 期望的用途标识，区分同一分类的不同入口。 */ kind?: string;
    }): Promise<CitySession>;
    /** 按分类查询一页会话。 */
    list(input?: Pick<AgentListSessionsInput, 'kind' | 'query' | 'limit' | 'cursor'> & {
      /** 会话分类。 */ type?: SessionType;
      /** 仅列出归档记录，分页游标与活动列表分开使用。 */ archived?: boolean;
    }): Promise<{
      /** 当前页摘要。 */ items: CitySessionInfo[];
      /** 符合条件的总数。 */ total: number;
      /** 下一页游标，末页为空。 */ next_cursor: string | null;
    }>;
  };
}
