/**
 * Agent：身份、模型、指令与 Session 的主体对象。
 *
 * 职责说明（中文）
 * - Agent 不绑定 Workspace；`workspace` 只是创建 Session 时的默认目录，可在会话中切换。
 * - 能力与 Transport 由容器持有，Agent 只收下容器在绑定时推送的能力，不持有容器引用。
 * - Session 由 AgentSessions 统一持有；Workspace 只在单个 Session 创建或恢复时提供。
 */
import { normalize_agent_role, read_context_window, type ContextWindowPolicy, type ContextWindowUpdate, type ContextWindows } from "@downcity/type";
import { safe_error_diagnostic } from "@/utils/logger/SafeErrorDiagnostic.js";
import type { AgentApprovalMode, CityRuntime, ModelClient, AgentTool as Tool, StorageProvider, ToolCallContext, ToolHookSet, WorkspaceRuntime, SessionTurnCommittedHookValue, SessionSystemMessage } from "@downcity/type";
import { create_instruction_system_blocks, normalize_instruction_input } from "@/agent/AgentInstructions.js";
import { ModelSet, change_model_override, format_model_source, read_model_overrides, type ModelOverrides, type ModelPurpose, type DecisionModel } from '@downcity/type';
import { agent_model, bind_model, with_model_effort } from "@/model/ConfiguredModel.js";
import type { AgentOptions, AgentSessionConstructor } from "@/types/agent/AgentOptions.js";
import type { AgentBehavior } from "@/types/agent/AgentBehavior.js";
import type { AgentReconfigureInput } from "@/types/agent/AgentReconfigureInput.js";
import type { AgentSessionCollection } from "@/types/agent/AgentSessionCollection.js";
import { Logger } from "@/utils/logger/Logger.js";
import { AgentSessions } from "@/agent/AgentSessions.js";
import { AgentInteractions } from "@/agent/AgentInteractions.js";
import type { AgentInteractionCollection } from "@/types/agent/AgentInteractions.js";
import { AgentMemoryStorageProvider } from "@/agent/AgentMemoryStorage.js";
import { AgentSessionStore } from "@/session/storage/agent-db/AgentSessionStore.js";
import { EMPTY_TOOL_HOOK_SET, SESSION_HOOK_POINTS, normalize_session_type, SESSION_TYPE_WORK, type SessionDescriptor, normalize_session_descriptor, session_call_context } from "@downcity/type";
import { compile_session_callbacks } from "@/agent/SessionCallbacks.js";
import { SessionCompletions } from "@/agent/SessionCompletions.js";
import type { AgentStorage } from "@/types/agent/AgentStorage.js";
import type { SessionComposer } from "@/types/session/SessionComposer.js";
import type { SessionChildWorkInput, SessionChildWorkTarget } from "@/types/session/SessionChildWork.js";
import { build_session_system_blocks, resolve_session_block_system_fragments } from "@/session/input/SessionSystem.js";
import type { AgentSessionSystemBlock } from "@/types/agent/SessionTypes.js";
import { resolve_system_timezone } from "@/session/storage/Metadata.js";
import { SessionWork } from "@/agent/SessionWork.js";
import type { SessionWorkContract } from "@/types/agent/SessionWork.js";
import { SessionDelegations } from "@/agent/SessionDelegations.js";
import { recover_background_sessions } from "@/agent/SessionBackgroundRecovery.js";
import { AgentSessionStorageError } from "@/session/storage/agent-db/AgentSessionErrors.js";
import { LocalSessionDelegationStore } from "@/agent/LocalSessionDelegationStore.js";
import type { AgentWorkHost } from "@/types/agent/AgentWorkHost.js";
import type { AgentSession } from "@/types/agent/SessionActor.js";

/** 严格拒绝未知策略，避免无效宿主配置意外获得自动放行。 */
function validate_approval_mode(mode: AgentApprovalMode): AgentApprovalMode {
  if (mode !== "ask" && mode !== "always-allow") throw new Error("approval_mode must be ask or always-allow");
  return mode;
}

/** SDK Agent 主体；审批策略只能由可信宿主应用用户选择，模型公开面不暴露修改能力。 */
export class Agent {
  /** Agent 的全局稳定标识。 */
  readonly id: string;

  /** Agent 的用户可见名称；通过 `reconfigure` 原地更新。 */
  private agent_name: string;

  /** Agent 当前身份与角色；仅由构造和重配修改。 */
  private agent_role?: string[];

  /** Agent 的一句话能力描述，供展示与 Group 调度使用；通过 `reconfigure` 原地更新。 */
  private agent_description: string;

  /** Agent 默认模型；Turn 开始时捕获，宿主可通过 `reconfigure` 更换。 */
  private agent_model?: ModelClient;
  private model_overrides: ModelOverrides;
  private resolved_chat?: { /** 选择、授权与参数共同标识一次解析。 */ key: string; /** 可复用的延迟客户端。 */ client: ModelClient };
  /** Agent 和 Group 同级；加入任何群都不会改变当前成员的默认模型。 */
  readonly models = new ModelSet<ModelPurpose, never>(() => this.model_overrides, () => this.host?.models, change => {
    const models = change_model_override(this.model_overrides, change);
    // 直接注入的客户端可能没有可重建的地址，修改其他用途时必须保留原实例。
    this.reconfigure(change.purpose !== 'chat' && this.agent_model ? { models, model: this.agent_model } : { models });
  });

  /** 决策独立于正式聊天。缺省时不借用其他成员或群的决策客户端。 */
  get decision_model(): DecisionModel | undefined {
    const selection = this.models.resolve('decision');
    return selection ? this.host?.decision_client?.(selection) : undefined;
  }
  /** 仅保存本层选择，不缓存 City 默认值。 */
  private window_policy?: ContextWindowPolicy;
  /** Agent 和所属 Session 共享宿主注入的地址解析方式。 */
  readonly resolve_model?: AgentOptions["resolve_model"];

  /** 用户控制的唯一审批策略；Session 仅持有实时只读引用。 */
  private agent_approval_mode: AgentApprovalMode;

  /**
   * 新建 Session 时注入的默认目录。
   *
   * 关键点（中文）
   * - 它是宿主为新建会话声明的默认值；已有 Session 保持创建时的 Workspace 归属。
   * - 省略时新建的 Session 没有项目上下文：没有文件工具与 Shell，纯模型对话仍可用。
   */
  readonly workspace?: WorkspaceRuntime;

  /** Agent 面向用户的 Session 创建入口。 */
  readonly sessions: AgentSessionCollection;

  /** 持续规则由当前宿主恢复与投递，独立 Agent 不会隐式启动时钟。 */
  get hooks(): import("@/types/agent/AgentHook.js").AgentHooks {
    if (!this.work_host?.hooks) throw new Error("agent_hooks_unavailable");
    return this.work_host.hooks;
  }

  /** 当前主体的订阅，运行与恢复由绑定的 City 负责。 */
  get subscriptions(): import("@/types/agent/AgentSubscription.js").AgentSubscriptions {
    if (!this.work_host?.subscriptions) throw new Error("agent_subscriptions_unavailable");
    return this.work_host.subscriptions;
  }

  /** 宿主定义的 Agent 级 JSON 状态，与 Session 共用存储生命周期。 */
  get variables(): import("@/types/agent/AgentVariables.js").AgentVariables {
    if (this.dispose_promise) throw new Error("Agent is disposing");
    return this.resolve_storage().sessions.variables;
  }

  /** 当前 Agent 所有 Session 的交互查询、实时订阅和响应入口。 */
  readonly interactions: AgentInteractionCollection;
  /** 交互集合实现；持有 Agent 级观察订阅，不复制 pending 事实。 */
  private readonly interaction_collection: AgentInteractions;

  /** Agent 自定义 Tool；进入每个 Workspace 时与项目 Tool 合并。 */
  readonly custom_tools: Record<string, Tool>;

  /** Agent 使用的 Session 类。 */
  session_class?: AgentSessionConstructor;

  /** 当前 Agent 使用的 Session Composer；其所有 Session 共享该实例。 */
  session_composer?: SessionComposer;

  /** Agent 级日志器，不绑定任何 Workspace。 */
  private readonly logger = new Logger();

  /** 当前 Agent configured instruction。 */
  private readonly instruction: string[];
  /** 预览与执行共用同一个组装入口，执行配置可以单独指定个人指令。 */
  private readonly instruction_blocks: (session: SessionDescriptor, instruction?: readonly string[]) => AgentSessionSystemBlock[];

  /** Agent 自有检查点处理器；与容器提供的 Block hooks 合并使用。 */
  private custom_hooks: ToolHookSet;

  /**
   * Agent 持有的工作调度服务；延迟创建并复用。
   * 工作服务通过 SessionWork 协议提供，不从 ToolCallContext 回查主体。
   */
  /** 当前 Agent 的工作端口，跨主体调用仍由目标 Agent 持有自己的会话与记录。 */
  private session_work?: SessionWork;
  /** 容器绑定时注入的主体发现与项目解析能力。 */
  private work_host?: AgentWorkHost;
  /** 委派执行与结果回传运行时；独立于工具的生命周期。 */
  /** Agent 自有异步记账准入；不持有 Block 或宿主资源。 */
  private background_resource_guards = 0;
  private background_resource_writes = 0;
  private resources_disposed = false;

  private has_pending_resources(): boolean {
    return this.background_resource_writes > 0 || Boolean(this.delegations?.has_active_resources() || this.completions?.has_active_resources());
  }

  /** 不停止后台回调；已有记账/回传仍在执行时拒绝整个 Agent 的空闲保护。 */
  private guard_background_resources(): () => void {
    if (this.has_pending_resources()) throw Object.assign(new Error("Agent has active delegation or completion resources"), { code: "session_busy" });
    this.background_resource_guards++;
    let released = false;
    return () => {
      if (!released) {
        released = true; this.background_resource_guards--;
        if (!this.background_resource_guards) { this.delegations?.resume_after_guard(); this.completions?.resume_after_guard(); }
      }
    };
  }

  /** 先同步登记再允许文件写入，旧 Agent 句柄在 dispose 后不能重建已移走的目录。 */
  private acquire_background_write(allow_stopping = false): () => void {
    if (this.resources_disposed || (this.dispose_promise && !allow_stopping) || this.background_resource_guards) throw Object.assign(new Error("Agent resource admission is closed"), { code: "session_busy" });
    this.background_resource_writes++;
    return () => { this.background_resource_writes--; };
  }

  private delegations?: SessionDelegations;
  /** 持久化完成事件及其回调重试；生命周期跟随 Agent。 */
  private completions?: SessionCompletions;
  /** 宿主负责恢复模型与消息订阅的幂等装配入口。 */
  private readonly prepare_work_session: AgentOptions["prepare_work_session"];

  /** Agent 释放状态。 */
  private dispose_promise?: Promise<void>;

  /** Agent 唯一的 Session 集合。 */
  private readonly session_manager: AgentSessions;

  /** 未加入容器时使用的隔离进程内存储。 */
  private storage_provider: StorageProvider = new AgentMemoryStorageProvider();
  /** 宿主提供的项目目录解析能力，仅用于派发工作会话。 */
  private readonly resolve_work_workspace: AgentOptions["resolve_work_workspace"];

  /** 当前绑定的容器运行环境；独立运行时为空。 */
  private host?: CityRuntime;

  /** 延迟创建的 Agent 私有持久化视图。 */
  private agent_storage?: AgentStorage;

  constructor(options: AgentOptions) {
    this.id = String(options.id || "").trim();
    if (!this.id) throw new Error("Agent requires a non-empty id");
    this.agent_name = String(options.name || "").trim() || this.id;
    this.agent_role = normalize_agent_role(options.role);
    this.agent_description = String(options.description || "").trim();
    this.resolve_model = options.resolve_model;
    this.window_policy = read_context_window(options.context_window);
    this.agent_model = agent_model(options.model, this.resolve_model);
    this.model_overrides = read_model_overrides(options.models ?? {});
    if (this.model_overrides.chat === undefined && options.model) this.project_chat(options.model);
    this.agent_approval_mode = validate_approval_mode(options.approval_mode ?? "ask");
    this.workspace = options.workspace;
    this.resolve_work_workspace = options.resolve_work_workspace;
    this.prepare_work_session = options.prepare_work_session;
    this.instruction = normalize_instruction_input(options.instruction);
    this.session_class = options.session_class;
    this.session_composer = options.session_composer;
    this.custom_tools = options.tools && typeof options.tools === "object"
      ? { ...options.tools }
      : {};
    const base_hooks = options.session_hooks ?? EMPTY_TOOL_HOOK_SET;
    this.custom_hooks = {
      ...base_hooks,
      effect: {
        ...base_hooks.effect,
        [SESSION_HOOK_POINTS.turn_committed]: [
          ...(base_hooks.effect[SESSION_HOOK_POINTS.turn_committed] ?? []),
          ...compile_session_callbacks(options.callbacks ?? {}),
        ],
      },
    };
    const completion_ids = new Set<string>();
    for (const handler of this.custom_hooks.effect[SESSION_HOOK_POINTS.turn_committed] ?? []) {
      const id = handler.handler_id?.trim();
      if (!id || completion_ids.has(id)) throw new Error("Agent completion callbacks require unique, stable handler_id values");
      completion_ids.add(id);
    }
    const local_executor = options.program_executor;
    const get_program_executor = () => this.host ? this.host.program_executor : local_executor;
    const resolve_session_prompt = options.resolve_session_prompt;
    this.instruction_blocks = ({ type, kind }, instruction = this.instruction) => create_instruction_system_blocks({
      agent_id: this.id,
      agent_name: this.name,
      role: this.role,
      description: this.description,
      instruction,
      host_prompt: resolve_session_prompt?.({ type, kind }),
    });
    this.session_manager = new AgentSessions({
      guard_resources: () => this.guard_background_resources(),
      has_pending_resources: () => this.has_pending_resources(),
      agent_id: this.id,
      acquire_execution: options.acquire_execution,
      // 关键点（中文）：身份用回调实时读取，使重配后的名称与描述立即进入 system、
      // Block 上下文与工具调用环境，三处不再出现同一 Turn 内身份漂移。
      get_agent_name: () => this.agent_name,
      get_agent_role: () => this.role,
      get_agent_description: () => this.agent_description,
      logger: this.logger,
      get_instruction_blocks: this.instruction_blocks,
      agent: this,
      get_interaction_factory: () => this.work_host?.open_interactions,
      observe_session: (session) => this.interaction_collection.observe_session(session),
      session_class: this.session_class,
      session_composer: this.session_composer,
      resolve_session_context: (input) => {
        const storage = this.resolve_storage();
        const child_work = {
          stop: async (parent: SessionChildWorkTarget) => {
            const results = await Promise.all((this.work_host?.list_agents() ?? [this])
              .map(async (agent) => await agent.resolve_delegations().stop_children(parent, this.id)));
            return results.some(Boolean);
          },
          // 委派由执行主体持有；取消必须覆盖同容器中接单的其他主体。
          cancel: async (parent: SessionChildWorkInput) => {
            await Promise.all((this.work_host?.list_agents() ?? [this])
              .map(async (agent) => await agent.resolve_delegations().cancel_children(parent, this.id)));
          },
        };
        // 默认目录只用于新建会话；恢复时目录由宿主在 get() 时注入，
        // 用默认值顶替会变成一次静默换目录。
        const workspace = input?.workspace
          ?? (input?.creating ? this.workspace : undefined);
        if (!workspace) return {
          workspace_path: ".",
          child_work,
          get_program_executor,
          completions: this.resolve_completions(),
          result_completions: this.resolve_completions().result_only_port(),
          logger: this.logger,
          get_tools: () => this.resolve_tools(),
          get_workspace: () => undefined,
          get_hooks: () => this.resolve_hooks(),
          store: storage.sessions,
        };
        // 静态 Workspace Tool 与 Agent Tool 的命名冲突属于 Session 创建不变量，
        // 在装配时立即失败；执行时仍通过 getter 读取最新宿主扩展。
        this.resolve_tools(workspace);
        return {
          workspace_path: workspace.path,
          child_work,
          get_program_executor,
          completions: this.resolve_completions(),
          result_completions: this.resolve_completions().result_only_port(),
          workspace_id: workspace.id,
          logger: this.logger,
          get_tools: () => this.resolve_tools(workspace),
          get_workspace: () => workspace,
          get_hooks: () => this.resolve_hooks(),
          store: storage.sessions,
        };
      },
    });
    this.sessions = this.session_manager;
    this.interaction_collection = new AgentInteractions({
      sessions: this.session_manager,
      get_store: () => this.resolve_storage().sessions,
      logger: this.logger,
    });
    this.interactions = this.interaction_collection;
  }

  /** 返回 Agent 当前的用户可见名称。 */
  get name(): string {
    return this.agent_name;
  }

  /** 返回角色列表副本，避免调用方绕过重配修改身份。 */
  get role(): string[] | undefined {
    return this.agent_role ? [...this.agent_role] : undefined;
  }

  /** 返回 Agent 当前的能力描述。 */
  get description(): string {
    return this.agent_description;
  }

  /** 返回用户配置的审批策略；每次审批读取，不随 Session 持久化。 */
  get approval_mode(): AgentApprovalMode {
    return this.agent_approval_mode;
  }

  /** 每次返回当前绑定下的两级配置，Session 独立选模时也沿用它们。 */
  get context_windows(): ContextWindows {
    return { city: this.host?.context_window, agent: this.window_policy };
  }

  /** 更新本 Agent 的会话默认策略，不替换模型或打断活动 Turn。 */
  set(input: ContextWindowUpdate): void {
    if (this.dispose_promise) throw new Error("Agent is disposing");
    if (input.context_window === undefined) throw new Error("session_context_window_invalid");
    this.window_policy = read_context_window(input.context_window ?? undefined);
  }

  /** 返回 Agent 当前的默认模型。 */
  get model(): ModelClient | undefined {
    if (this.agent_model) return this.agent_model;
    const selected = this.models.resolve('chat');
    if (!selected) return undefined;
    const key = JSON.stringify(selected);
    if (this.resolved_chat?.key === key) return this.resolved_chat.client;
    const client = this.resolve_model ? bind_model(selected, this.resolve_model, selected.binding_id)
      : this.host?.chat_client && with_model_effort(this.host.chat_client(selected), selected.params?.reasoning_effort);
    if (client) this.resolved_chat = { key, client };
    return client;
  }

  /** 将宿主直接注入的对话客户端映射为可读取的地址，客户端本身不进入配置。 */
  private project_chat(model: AgentOptions['model']): void {
    delete this.model_overrides.chat;
    if (!model) return;
    if (!('stream' in model)) this.model_overrides.chat = read_model_overrides({ chat: model }).chat;
    else if (model.model_reference) this.model_overrides.chat = {
      source: format_model_source(model.model_reference), ...(model.binding_id ? { binding_id: model.binding_id } : {}),
    };
  }

  /** 更新 Agent 的静态基础指令。 */
  set_instruction(input: string | string[]): void {
    const next_instruction = normalize_instruction_input(input);
    this.instruction.splice(0, this.instruction.length, ...next_instruction);
  }

  /**
   * 原地重配 Agent 的身份与默认能力。
   *
   * 关键点（中文）
   * - 与「替换 Agent 实例」相对：实例、Session 订阅与运行态全部保留，因此执行中的 Turn 不会被中断。
   * - 只影响后续读取：执行中的 Turn 继续使用它开始时快照的 system 与模型。
   * - 所属 Session 在下一 Turn 从当前配置生成 system，不持久化完整提示词。
   * - 省略的字段保持当前值；名称传入空值时回退到 `agent_id`，与构造语义一致。
   */
  reconfigure(input: AgentReconfigureInput): void {
    if (this.dispose_promise) throw new Error("Agent is disposing");
    const next_models = input.models === undefined ? undefined : read_model_overrides(input.models);
    const next_model = Object.hasOwn(input, 'model') ? agent_model(input.model, this.resolve_model) : next_models ? undefined : this.agent_model;
    if (input.approval_mode !== undefined) this.agent_approval_mode = validate_approval_mode(input.approval_mode);
    if (input.name !== undefined) {
      this.agent_name = String(input.name || "").trim() || this.id;
    }
    if (input.role !== undefined) this.agent_role = normalize_agent_role(input.role);
    if (input.description !== undefined) {
      this.agent_description = String(input.description || "").trim();
    }
    if (input.instruction !== undefined) {
      this.set_instruction(input.instruction);
    }
    this.agent_model = next_model;
    if (next_models) this.model_overrides = next_models;
    if (Object.hasOwn(input, 'model') && next_models?.chat === undefined) this.project_chat(input.model);
  }

  /** 空闲时替换完整行为；保留 Agent、Session ID 与历史，旧运行句柄不可继续执行。 */
  reconfigure_behavior(behavior: AgentBehavior): void {
    if (this.dispose_promise) throw new Error("Agent is disposing");
    this.session_manager.reconfigure_behavior(behavior.session_class, behavior.session_composer);
    this.session_class = behavior.session_class;
    this.session_composer = behavior.session_composer;
    this.set_instruction(behavior.instruction ?? []);
    this.agent_model = behavior.model;
    for (const key of Object.keys(this.custom_tools)) delete this.custom_tools[key];
    Object.assign(this.custom_tools, behavior.tools ?? {});
    this.custom_hooks = behavior.session_hooks ?? EMPTY_TOOL_HOOK_SET;
  }

  /** 返回 Agent 指令快照。 */
  get_instructions(): readonly string[] {
    return [...this.instruction];
  }

  /** 返回 Agent 级日志器。 */
  get_logger(): Logger {
    return this.logger;
  }

  /**
   * 绑定容器运行环境；必须在创建或恢复 Session 前完成。
   *
   * 关键点（中文）
   * - 主体只收下容器推送的存储能力，不持有容器引用。
   * - 存储一旦在独立模式下被使用就不能再切换，否则已有 Session 会写入两个事实源。
   */
  bind(host: CityRuntime, work_host?: AgentWorkHost): void {
    if (this.host) {
      if (this.host === host) return;
      throw new Error(`Agent "${this.id}" is already bound to another container`);
    }
    if (this.agent_storage) {
      throw new Error(
        `Agent "${this.id}" already used standalone storage; bind it before using Sessions`,
      );
    }
    this.host = host;
    this.work_host = work_host;
    work_host?.bind_interaction_reader?.(query => {
      const store = this.resolve_storage().sessions;
      return query ? store.list_interactions(query) : store.list_pending_interactions();
    });
    this.storage_provider = host.storage;
  }

  /**
   * 解除容器绑定，主体回到独立运行状态。
   *
   * 关键点（中文）
   * - 由容器在放下引用后调用；主体不反向通知容器。
   * - 已解析的存储视图同时丢弃，避免解绑后继续写旧容器存储。
   */
  unbind(): void {
    this.delegations?.suspend();
    // 解绑前绑定旧存储，停止中的 Turn 仍需把完成事件写到原 Agent 私有目录。
    if (this.agent_storage) this.resolve_completions().suspend();
    this.host = undefined;
    this.work_host = undefined;
    this.storage_provider = new AgentMemoryStorageProvider();
    // 存储租约仍由 Agent 持有，dispose 排空后释放；提前丢弃会泄漏 DB 和附件共享锁。
  }

  /**
   * 宿主完成 Workspace、Block 和消息订阅装配后恢复未完成委派。
   * 只启动后台观察，不等待子任务结束；也可用于重试暂时失败的结果投递。
   */
  async resume_work(): Promise<void> {
    if (this.dispose_promise) throw new Error("Agent is disposing");
    await this.resolve_completions().resume();
    await recover_background_sessions(this.resolve_storage().sessions, {
      restore: async (session_id, type) => await this.restore_work_session(session_id, type),
      is_completed: async (session_id, turn_id) => Boolean(await this.resolve_completions().read(session_id, turn_id)),
      has_recoverable_messages: async (session_id, type) => {
        const storage = await this.resolve_storage().sessions.open_session(session_id, type);
        return (await storage.list_recoverable_agent_messages()).length > 0;
      },
      report_error: (error, context) => this.logger.error("Background follow-up recovery failed", {
        agent_id: this.id, ...context, error: String(error),
        ...(error instanceof AgentSessionStorageError ? { storage_command: error.command, sqlite_code: error.sqlite_code } : {}),
      }),
    });
    await this.resolve_delegations().resume();
  }

  /** 删除前永久关闭新 Session 执行，收口所有已受理的 Session 后才允许释放 Agent。 */
  async stop_sessions_for_removal(): Promise<void> {
    this.session_manager.close_for_removal();
    await this.session_manager.stop_executing_sessions();
  }

  /** 停止绑定到指定 Workspace 的运行中 Session，并释放后台标题任务。 */
  async release_workspace(workspace_id: string): Promise<void> {
    await this.session_manager.stop_executing_sessions(workspace_id);
    this.session_manager.dispose_title_generation(workspace_id);
  }

  /** 解析指定 Workspace 下一个 Session 当前可见的 system messages。 */
  async resolve_system_messages(
    workspace: WorkspaceRuntime,
    input: {
      /** 目标 Session 稳定标识。 */
      session_id: string;
      /** 目标 Session 所在分类；省略时按 `work` 查找。 */
      type?: string;
    },
  ): Promise<SessionSystemMessage[]> {
    const session_id = String(input.session_id || "").trim();
    if (!session_id) {
      throw new Error("resolve_system_messages requires a non-empty session_id");
    }
    // 真实来源以持久化 metadata 为准：system 组装与 Block 上下文必须看到同一个身份，
    // 不能用调用参数顶替。
    const type = normalize_session_type(input.type ?? SESSION_TYPE_WORK);
    const storage = this.resolve_storage();
    const session_storage = await storage.sessions.open_session(session_id, type);
    const metadata = await session_storage.read_metadata();
    if (workspace.id !== metadata.workspace_id) throw new Error("session_workspace_immutable");
    const instruction_system_blocks = this.instruction_blocks(normalize_session_descriptor(metadata));
    const hooks = this.resolve_hooks();
    const context = this.create_session_call_context({
      session_id,
      workspace,
      ...normalize_session_descriptor(metadata),
      instruction_system_blocks,
    });
    const block_system_fragments = await resolve_session_block_system_fragments({
      session_id,
      hooks,
      context,
    });
    const blocks = await build_session_system_blocks({
      agent_id: this.id,
      project_root: workspace.path,
      session_id,
      created_at: Date.now(),
      timezone: resolve_system_timezone(),
      get_instruction_system_blocks: () => instruction_system_blocks,
      get_block_system_fragments: async () => block_system_fragments,
    });
    return blocks.map((block) => ({ role: "system", content: block.content }));
  }

  /** 构造不属任何 Turn 的调用环境；用于 system 查询。 */
  private create_session_call_context(input: SessionDescriptor & {
    /** 目标 Session 稳定标识。 */
    readonly session_id: string;
    /** 当前使用的 Workspace 实例。 */
    readonly workspace: WorkspaceRuntime;

    /** 当前 Agent 指令快照。 */
    readonly instruction_system_blocks: readonly AgentSessionSystemBlock[];
  }): ToolCallContext {
    return Object.freeze({
      agent_id: this.id,
      agent_name: this.name,
      agent_role: this.role,
      agent_description: this.description,
      agent_instructions: Object.freeze(
        input.instruction_system_blocks.map((block) => block.content),
      ),
      session_id: input.session_id,
      ...session_call_context(input),
      workspace: input.workspace,
      messages: Object.freeze([]),
      workspace_env: Object.freeze({ ...input.workspace.get_env() }),
    });
  }

  /**
   * 释放 Agent 的 Session 后台任务、存储与运行环境。
   *
   * 关键点（中文）
   * - 已绑定的 Agent 不能自行释放：容器仍持有引用，必须走 `city.agents.remove(id)`。
   * - 这把「已注册主体不能自行释放」变成可检查的不变量，而不是靠时序掩盖。
   */
  async dispose(): Promise<void> {
    if (this.host) {
      throw new Error(
        `Agent "${this.id}" is bound to a container; release it with city.agents.remove(id)`,
      );
    }
    this.dispose_promise ??= (async () => {
      this.delegations?.suspend();
      if (this.agent_storage) this.resolve_completions().suspend();
      const results = await Promise.allSettled([
        this.session_manager.stop_executing_sessions(),
      ]);
      await this.delegations?.settle();
      await this.completions?.settle();
      this.session_manager.dispose_title_generation();
      this.session_manager.dispose_session_observers();
      this.interaction_collection.dispose();
      results.push(...await Promise.allSettled([
        this.agent_storage?.sessions.dispose() ?? Promise.resolve(),
      ]));
      // 存储关闭也会产生诊断；等待关闭后再排空独立日志文件。
      results.push(...await Promise.allSettled([this.logger.close_storage()]));
      const errors = results.flatMap((result) => result.status === "rejected" ? [result.reason] : []);
      this.resources_disposed = true;
      this.agent_storage = undefined;
      if (errors.length > 0) throw new AggregateError(errors, "Agent dispose failed");
    })();
    await this.dispose_promise;
  }

  /** 获取或创建 Agent 唯一的 Session 存储。 */
  private resolve_storage(): AgentStorage {
    if (this.agent_storage) return this.agent_storage;
    if (this.dispose_promise || this.background_resource_guards) throw Object.assign(new Error("Agent storage admission is closed"), { code: "session_busy" });
    const scope = this.storage_provider.open_scope(["agents", this.id]);
    this.logger.bind_storage(scope.files, scope.root_path, { agent_id: this.id });
    this.agent_storage = {
      root_path: scope.root_path,
      files: scope.files,
      database_location: scope.database_location,
      delegations: new LocalSessionDelegationStore(scope.files, (allow_stopping) => this.acquire_background_write(allow_stopping)),
      sessions: this.work_host?.open_sessions ? this.work_host.open_sessions() : new AgentSessionStore({
        variable_records: this.storage_provider.records?.("agents", this.id, "variables"),
        files: scope.files,
        storage_root_path: scope.root_path,
        agent_id: this.id,
        database_location: scope.database_location,
        on_diagnostic: diagnostic => {
          void this.logger.log(diagnostic.event === "request_failed" || diagnostic.event === "termination_failed" ? "error" : "info",
            "[session.storage.worker]", { ...diagnostic }).catch(() => {});
        },
      }),
    };
    return this.agent_storage;
  }

  /**
   * 返回当前生效的工具集合：Workspace 工具 + 容器 Block 工具 + Agent 自有工具。
   *
   * 关键点（中文）
   * - 容器 Block 工具从环境句柄实时读取，不缓存；容器增删 Block 后下一次求值即生效。
   * - 静态 Workspace Tool 与 Agent Tool 的命名冲突属于 Session 创建不变量，装配时立即失败。
   */
  private resolve_tools(workspace?: WorkspaceRuntime): Record<string, Tool> {
    const tools: Record<string, Tool> = {};
    if (workspace) register_tools(tools, workspace.tools, "WorkspaceTools");
    register_tools(tools, this.host?.block_tools ?? {}, "Block");
    register_tools(tools, this.custom_tools, "AgentOptions.tools");
    return tools;
  }

  /** 向 City 的 Session Block 提供本 Agent 持有的会话工作服务。 */
  get_session_work(): SessionWorkContract {
    return this.resolve_session_work();
  }

  /** 解析协作对象；独立运行时仍能管理自己的工作会话。 */
  private resolve_work_agent(agent_id: string): Agent {
    if (agent_id === this.id) return this;
    if (!this.work_host) throw new Error("Cross-agent Session work requires a host agent resolver");
    return this.work_host.resolve_agent(agent_id);
  }

  /** 目标 Agent 自己持有会话工作端口，不复制其它主体的存储或运行状态。 */
  private resolve_session_work(): SessionWork {
    this.session_work ??= new SessionWork({
      agent_id: this.id,
      list_sessions: input => this.resolve_storage().sessions.list_session_history(input),
      read_runtime: async (session_id, type) => await this.session_manager.peek(session_id, type)?.status(),
      read_session: async (session_id, type) => await this.resolve_storage().sessions.read_session(session_id, type),
      read_archived_session: async (session_id) => await this.resolve_storage().sessions.read_archived_session(session_id),
      read_archive_plan: async operation_id => await this.resolve_storage().sessions.read_archive_plan(operation_id),
      archive_session: async input => await this.session_manager.archive(input),
      get_session: async (session_id, type) => await this.restore_work_session(session_id, type),
      delegations: this.resolve_delegations(),
    });
    return this.session_work;
  }

  /** 使用会话当前持久化目录恢复上下文，并完成宿主的模型与事件订阅装配。 */
  private async restore_work_session(session_id: string, type: string): Promise<AgentSession> {
    const storage = this.resolve_storage();
    if (!(await storage.sessions.has_session(session_id, type))) {
      throw new Error(`Session is unavailable or archived: ${session_id}`);
    }
    const session_storage = await storage.sessions.open_session(session_id, type);
    const metadata = await session_storage.read_metadata();
    const workspace_id = metadata.workspace_id;
    const workspace = workspace_id
      ? workspace_id === this.workspace?.id ? this.workspace : await this.resolve_project_workspace(workspace_id)
      : undefined;
    const session = await this.session_manager.get(session_id, type, { workspace });
    await this.prepare_work_session?.(session);
    return session;
  }

  /** 项目解析沿用宿主端口；容器提供默认实现供无定制宿主的 SDK 使用。 */
  private async resolve_project_workspace(workspace_id: string): Promise<WorkspaceRuntime> {
    const resolve_workspace = this.resolve_work_workspace ?? this.work_host?.resolve_workspace;
    if (!resolve_workspace) throw new Error("session.start requires a host project Workspace resolver");
    return await resolve_workspace(workspace_id);
  }

  /** 装配当前主体的委派端口，跨主体父会话通过宿主端口恢复。 */
  private resolve_delegations(): SessionDelegations {
    if (this.delegations) return this.delegations;
    const storage = this.resolve_storage();
    const resolve_workspace = async (workspace_id: string): Promise<WorkspaceRuntime> =>
      await this.resolve_project_workspace(workspace_id);
    const prepare_session = async (session: AgentSession): Promise<void> => {
      await this.prepare_work_session?.(session);
    };
    this.delegations = new SessionDelegations({
      is_resource_guarded: () => this.background_resource_guards > 0 || Boolean(this.dispose_promise),
      agent_id: this.id,
      store: storage.delegations,
      resolve_workspace,
      ensure_work_session: async (session_id, workspace, delegation_depth, child_descriptor) =>
        await this.session_manager.ensure_work_session(session_id, workspace, delegation_depth, child_descriptor),
      prepare_session,
      read_work_target: async (session_id) => {
        const view = await storage.sessions.read_session(session_id, SESSION_TYPE_WORK);
        if (view.archived || view.metadata.session_id !== session_id) throw new Error("session_address_conflict");
        return { ...view.metadata, id: session_id };
      },
      get_work_session: async (session_id) => await this.restore_work_session(session_id, SESSION_TYPE_WORK),
      get_parent_session: async (caller) => {
        const parent_agent = this.resolve_work_agent(caller.agent_id);
        if (!await parent_agent.resolve_storage().sessions.has_session(caller.session_id, caller.type)) return undefined;
        return await parent_agent.restore_work_session(caller.session_id, caller.type);
      },
      report_error: (delegation_id, error, context) => {
        void this.logger.log("error", "Session delegation failed", {
          delegation_id, ...context, exception: safe_error_diagnostic(error),
        }).catch(() => {});
      },
    });
    return this.delegations;
  }

  /** 读取原始处理器；完成日志重放不能再次进入持久化包装器。 */
  private resolve_raw_hooks(): ToolHookSet {
    const block_hooks = this.host?.block_hooks;
    if (!block_hooks) return this.custom_hooks;
    if (this.custom_hooks === EMPTY_TOOL_HOOK_SET) return block_hooks;
    return merge_tool_hook_sets(block_hooks, this.custom_hooks);
  }

  /** Agent 为完成 Hook 提供持久化与恢复；不将 callback 逻辑写进 Session 执行器。 */
  private resolve_completions(): SessionCompletions {
    this.completions ??= new SessionCompletions({
      acquire_resource: () => this.acquire_background_write(true),
      is_resource_guarded: () => this.background_resource_guards > 0 || Boolean(this.dispose_promise),
      files: this.resolve_storage().files,
      project_finished: async (event) => {
        if (event.finished_at !== undefined) await this.resolve_storage().sessions.record_turn_finished(event.session_id, event.finished_at);
      },
      get_handlers: () => this.resolve_raw_hooks().effect[SESSION_HOOK_POINTS.turn_committed] ?? [],
      restore_context: async (record) => {
        const session = await this.restore_work_session(record.event.session_id, record.type);
        const workspace = record.workspace_id
          ? record.workspace_id === this.workspace?.id ? this.workspace : await this.resolve_project_workspace(record.workspace_id)
          : undefined;
        return {
          agent_id: this.id,
          agent_name: this.name,
          agent_role: this.role,
          agent_description: this.description,
          agent_instructions: [...this.get_instructions()],
          session_id: session.id,
          ...session_call_context(record),
          turn_id: record.event.turn_id,
          ...(workspace ? { workspace } : {}),
          workspace_env: workspace?.get_env() ?? {},
          // canonical 消息在事件值中提供；回调不重新装配历史模型消息。
          messages: [],
        };
      },
      report_error: (error) => this.logger.error("Session completion delivery failed; retained for retry", { error: String(error) }),
    });
    return this.completions;
  }

  /** 合并容器与 Agent hooks；完成事件先落盘，失败由独立队列重试。 */
  private resolve_hooks(): ToolHookSet {
    const hooks = this.resolve_raw_hooks();
    if (!hooks.effect[SESSION_HOOK_POINTS.turn_committed]?.length) return hooks;
    return {
      ...hooks,
      effect: {
        ...hooks.effect,
        [SESSION_HOOK_POINTS.turn_committed]: [async (value, context) => {
          await this.resolve_completions().commit(value as unknown as SessionTurnCommittedHookValue, context);
        }],
      },
    };
  }

}

/** 按检查点合并两组 hooks；同名检查点按容器在前、自有在后的顺序拼接。 */
function merge_tool_hook_sets(base: ToolHookSet, extra: ToolHookSet): ToolHookSet {
  const merge_points = <THandler>(
    left: Readonly<Record<string, readonly THandler[]>>,
    right: Readonly<Record<string, readonly THandler[]>>,
  ): Readonly<Record<string, readonly THandler[]>> => {
    const merged: Record<string, readonly THandler[]> = { ...left };
    for (const [point_name, handlers] of Object.entries(right)) {
      merged[point_name] = [...(merged[point_name] ?? []), ...handlers];
    }
    return merged;
  };
  return {
    pipeline: merge_points(base.pipeline, extra.pipeline),
    guard: merge_points(base.guard, extra.guard),
    effect: merge_points(base.effect, extra.effect),
  };
}

/** 注册 Tool 集合，并拒绝不同来源静默覆盖。 */
function register_tools(
  target: Record<string, Tool>,
  source: Record<string, Tool>,
  source_name: string,
): void {
  for (const [tool_name, tool_definition] of Object.entries(source)) {
    if (Object.prototype.hasOwnProperty.call(target, tool_name)) {
      throw new Error(`Agent tool name conflict: "${tool_name}" from ${source_name}`);
    }
    target[tool_name] = tool_definition;
  }
}
