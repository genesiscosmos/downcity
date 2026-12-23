/**
 * Agent 本地实例配置与生命周期类型。
 *
 * 关键点（中文）
 * - 只描述本地 Agent 的构造、启动、停止与 RPC 绑定。
 * - RemoteAgent 与 Session 数据结构拆到独立类型文件。
 */

import type { SessionCallbacks } from "./SessionCallback.js";
import type { AgentApprovalMode, ModelClient, SessionDescriptor, AgentTool as Tool, ToolHookSet, WorkspaceRuntime } from "@downcity/type";

import type {
  AgentManagedSession,
  SessionOptions,
} from "@/types/session/SessionOptions.js";
import type { SessionComposer } from "@/types/session/SessionComposer.js";
import type { AgentSession } from "./SessionActor.js";

/**
 * Agent 可使用的 Session 类。
 *
 * 关键点（中文）
 * - 传 class，而不是传实例，保证 Agent 可以按 session_id 创建多个 session。
 * - 自定义类可继承默认 `Session`，并在构造函数里注入自己的 Composer。
 */
export type AgentSessionConstructor = new (
  options: SessionOptions,
) => AgentManagedSession;

/**
 * 本地 Agent 构造参数。
 */
export interface AgentOptions {
  /** 按用途整体替换个人选择；未配置的用途动态继承 City。 */
  models?: import('@downcity/type').ModelSetConfig;
  /** 在预览和实际执行时按会话入口同步提供宿主规则。仅保存在运行实例，不改变 Agent 的个人指令。 */
  resolve_session_prompt?: (session: Readonly<Pick<SessionDescriptor, "type" | "kind">>) => {
    /** 仅作用于当前会话的产品指令；留空时不额外注入。 */
    instruction?: string;
    /** 当前入口的长文交付规则；留空时使用 SDK 默认的文档交付规则。 */
    delivery?: string;
  } | undefined;
  /** 所属会话的默认窗口策略，缺省时继承上级，auto 使用模型完整容量。 */
  context_window?: import("@downcity/type").ContextWindowPolicy;
  /** 可信宿主装配的版本化程序执行端口；绑定 City 时只使用 City 的授权实现。 */
  readonly program_executor?: import("@downcity/type").SessionProgramExecutor;
  /** 宿主同步取得执行租约；覆盖排队和整个 Turn，返回幂等释放函数。只读历史不调用。 */
  acquire_execution?: () => () => void;
  /** 用户指定的 Agent 审批策略；省略为 ask，所有 Session 每次审批读取当前值。仅向可信宿主暴露写入。 */
  approval_mode?: AgentApprovalMode;
  /** 请求级完成回调注册表；名称与函数在启动时注册，prompt 仅保存名称和参数。 */
  callbacks?: SessionCallbacks;
  /**
   * 当前 agent 的稳定标识。
   *
   * 关键点（中文）
   * - 用于用户级数据根下的 `agents/<agent_id>/...` 目录分区。
   * - 应保持稳定、可 URL 编码、尽量不要依赖展示名称。
   */
  id: string;

  /**
   * 当前 Agent 的个人化姓名。
   *
   * 省略或传入空字符串时使用 `id`；身份与职责由 `role` 和 `description` 表达。
   */
  name?: string;

  /** 可选身份与角色列表；去除首尾空白、空项和重复项，空列表表示无角色。 */
  role?: string[];
  /**
   * 当前 Agent 的一句话能力描述。
   *
   * 该字段用于展示和 Group 语义调度，不替代决定 Agent 行为的 `instruction`。
   */
  description?: string;

  /**
   * 当前 agent 自有的工具集合。
   *
   * 关键点（中文）
   * - tools 归属于 agent 级，而不是 session 级。
   * - 与 Workspace 工具、容器 Power 工具在 Session 创建时合并；同名冲突立即失败。
   */
  tools?: Record<string, Tool>;

  /**
   * 当前 agent 自有的检查点处理器集合。
   *
   * 关键点（中文）
   * - 与容器提供的 Power hooks 合并；同名检查点按「容器在前、自有在后」顺序执行。
   * - 不传入时只使用容器提供的 hooks。
   */
  session_hooks?: ToolHookSet;

  /**
   * 调用方显式传入的静态基础指令。
   *
   * 关键点（中文）
   * - `instruction` 是稳定、缓存友好的 system 前缀，不做动态变量替换。
   * - 项目目录不再提供隐式 prompt 文件；调用方需要的指令必须显式传入。
   * - 未传入时，SDK 会使用包内最小 core instruction 作为 fallback。
   */
  instruction?: string | string[];

  /**
   * 当前 Agent 持有的运行时模型实例。
   *
   * 关键点（中文）
   * - Agent 不选择或恢复模型，只持有宿主传入的实例。
   * - Session 未显式设置模型时，执行自动回退到该实例。
   */
  model?: ModelClient | import("@downcity/type").ModelConfig;
  /** 宿主同步提供授权绑定的模型句柄，目录加载可通过 DeferredModelClient 延迟至执行。 */
  resolve_model?: (reference: import("@downcity/type").ModelReference, binding_id?: string) => ModelClient;

  /**
   * 新建 Session 时注入的默认目录。
   *
   * 关键点（中文）
   * - 它是宿主为新建会话声明的默认值；已有 Session 保持创建时的 Workspace 归属。
   * - 它不参与恢复：历史会话的目录由宿主在 `get()` 时注入。
   * - 省略时新建的 Session 没有项目上下文：没有文件工具与 Shell，纯模型对话仍可用。
   */
  workspace?: WorkspaceRuntime;

  /**
   * 为 Session Power start 动作显式指定的项目 Workspace ID 提供运行时实例。
   *
   * 由宿主持有项目目录并校验目标；Agent 不查询 City registry。
   * 未提供时不支持通过 session.start 派发项目工作，禁止继承调用会话的私有目录。
   */
  resolve_work_workspace?: (workspace_id: string) => Promise<WorkspaceRuntime>;

  /**
   * 委派执行或结果回传前的宿主装配入口。
   * Workspace 已恢复；宿主可装配工作资源并建立消息订阅。
   * 模型由所属 Agent 定义，宿主只装配工作会话资源与订阅。
   * 必须幂等且不得再次调用 resume_work 或派发模型输入。
   */
  prepare_work_session?: (session: AgentSession) => Promise<void>;

  /**
   * 当前 agent 使用的本地 Session 类。
   *
   * 关键点（中文）
   * - Agent 只负责用这个类创建/恢复 session，不感知具体 Composer 策略。
   * - 如果需要自定义 Composer，请在自定义 Session 类内部传给 `super({ composer })`。
   * - 该能力仅适用于本地 `Agent`。
   */
  session_class?: AgentSessionConstructor;

  /**
   * 当前 Agent 使用的 Session Composer。
   *
   * 关键点（中文）
   * - Composer 描述「这个 Agent 怎么和模型说话」，属于 Agent 级特性，被其所有 Session 共享。
   * - 实现必须无状态：全部 Session 与上下文都由 `compose(input)` 参数传入，派生数据写入传入的 `derived` 存储。
   * - 省略时使用默认 `DefaultSessionComposer`。
   */
  session_composer?: SessionComposer;

}
