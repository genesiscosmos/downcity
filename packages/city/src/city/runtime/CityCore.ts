/**
 * City：Workspace、Downtown 与统一 transport 的资源容器。
 *
 * City 不创建 Agent 或 Session。应用创建 Agent 后通过 `city.agents.add(agent)` 加入
 * 当前容器；City 持有 Block 唯一实例、配置投影与生命周期，并管理 Agent 集合、
 * Workspace/Downtown 资源和统一 transport。
 */

import { LocalStorageProvider } from "../../workspace/storage/LocalStorageProvider.js";
import { SubscriptionRuntime } from "../../hooks/SubscriptionRuntime.js";
import { CityClock } from "../../clock/Clock.js";
import { Agent, Group } from "@downcity/agent";
import { create_city_user } from "../block/CityLocalUser.js";
import type { DowntownRuntime } from "../types/DowntownRuntime.js";
import { create_shell_completion_handler } from "./ShellCompletionBridge.js";
import { CityBlockRuntime } from "@/city/block/CityBlockRuntime.js";
import { AiBlock } from "@/city/block/builtin/AiBlock.js";
import { AgentBlock } from "@/city/block/builtin/AgentBlock.js";
import { RuntimeService } from "../block/builtin/runtime/RuntimeService.js";
import { create_core_objects } from "../../application/CoreObjects.js";
import { ContextBlock } from "@/city/block/builtin/ContextBlock.js";
import { InteractionBlock } from "../block/builtin/interaction/InteractionBlock.js";
import { ShellBlock } from "@/city/block/builtin/shell/ShellBlock.js";
import type { BlockDefinition } from "@/block/index.js";
import type { CityBlocks } from "@/city/types/CityBlock.js";
import type { WorkspaceRuntime } from "@/workspace/index.js";
import manifest from "../../../package.json" with { type: "json" };
import { builtin_block } from "../../block/BlockOrigin.js";
import { execute_target, resolve_target } from "../../block/BlockTarget.js";
import { dispatch_project } from "../../block/projects/ProjectManagement.js";
import { ProjectNetwork } from "../../block/projects/ProjectNetwork.js";
import { WorkerRuntime } from "../../block/projects/WorkerRuntime.js";
import { subscription_module } from "../../hooks/SubscriptionModule.js";
import { subscriptions } from "../../hooks/Subscriptions.js";
import { assert_readable, BlockProjects } from "../../block/projects/BlockProjects.js";
import { ModelSet, change_model_override, read_model_overrides, parse_model_source, type ModelOverrides, type PurposeModel, type DecisionModel, read_context_window, type ContextWindowPolicy, type ContextWindowUpdate, session_call_context, type CityRuntime, type BlockSurface } from "@downcity/type";
import type { AgentTool, ToolHookSet } from "@downcity/type";
import { MemoryStorageProvider } from "../../workspace/storage/MemoryStorageProvider.js";
import { CityHTTP } from "@/city/transport/http/CityHTTP.js";
import { SessionBlock } from "@/city/block/builtin/session/SessionBlock.js";
import { CityRPC } from "@/city/transport/rpc/CityRPC.js";
import type {
  CityAgents,
  CityGroups,
  CityListenOptions,
  CityOptions,
  CityRuntimeOptions,
  CityWorkspaces,
} from "@/city/types/City.js";
import type { CityRuntimeAccess } from "@/city/types/CityRuntimeAccess.js";

/** Agent 实例索引与 transport 宿主。 */
export class CityCore implements CityRuntime {
  /** 当前 City 的稳定来源标签，不承担身份或权限证明。 */
  readonly city_id: string;
  /** 只在已绑定的本地工作 Session 内调用，实际程序目录和版本授权由宿主提供。 */
  readonly program_executor: CityRuntime["program_executor"];
  readonly projects: BlockProjects;
  /** 单城统一限制后台订阅和生成工程的并发解释器数量。 */
  private readonly workers = new WorkerRuntime();
  private readonly host_executor: CityRuntimeOptions["program_executor"];
  private readonly clock = new CityClock();
  private readonly builtins_ready: Promise<void>;
  private readonly hook_runtimes = new Map<string, SubscriptionRuntime>();
  /** City 持有的底层 Storage；默认是进程内存储。 */
  readonly storage: NonNullable<CityOptions["storage"]>;

  /** City 持有的 Block 查询入口。 */
  readonly blocks: CityBlocks;

  /** City 唯一的 Block 生命周期运行时。 */
  private readonly block_runtime: CityBlockRuntime;
  /** 唯一 ContextBlock 持有的执行服务；组合根只提供生命周期通知。 */
  private readonly context_runtime: RuntimeService;
  /** Agent 移除与 Session 归档后释放的窄订阅。 */
  private readonly context_session_subscriptions = new Map<string, () => void>();


  /** 仅供包内运行时组件使用的 City 事实源访问面。 */
  private readonly runtime_access: CityRuntimeAccess;
  /** 当前 City 引用的 Agent，按稳定 ID 索引。 */
  private readonly agents_by_id = new Map<string, Agent>();
  /** 受信管理端口不进入模型可发现的 Action 集合。 */
  readonly interaction = new InteractionBlock(this.agents_by_id,
    () => this.storage.open_scope(["blocks", "notification", "data", "shared"]).files,
    () => {
      const path = ["blocks", "interaction", "data", "shared"];
      return this.storage instanceof LocalStorageProvider ? this.storage.runtime_records(path) : this.storage.records?.(...path);
    });

  /** 当前 City 引用的 Group，按稳定 ID 索引。 */
  private readonly groups_by_id = new Map<string, Group>();

  /** 进程内与网络 SDK 共享基本身份登记；持久化宿主禁止回退到内存。 */
  readonly register_agent: NonNullable<CityRuntimeOptions['register_agent']>;

  /** City 面向应用的 Agent 集合入口。 */
  readonly agents: CityAgents;

  /** City 面向宿主的 Group 集合入口。 */
  readonly groups: CityGroups;

  /** City 面向宿主的 Workspace 集合入口。 */
  readonly workspaces: CityWorkspaces;

  /** City 持有的 Workspace 资源，按稳定 ID 索引。 */
  private readonly workspaces_by_id = new Map<string, WorkspaceRuntime>();
  /** 配置切换或切换失败的 Workspace；禁止读入口与懒创建恢复旧授权。 */
  private readonly blocked_workspaces = new Set<string>();
  /** 同一 Workspace 的切换队列，不阻塞其他 Workspace。 */
  private readonly workspace_transitions = new Map<string, Promise<WorkspaceRuntime>>();

  /** 宿主注入的模型与服务能力，不持有连接管理权。 */
  readonly downtown: DowntownRuntime;

  /** 宿主提供的按需 Workspace 创建能力。 */
  private readonly resolve_workspace?: CityRuntimeOptions["resolve_workspace"];
  /** 产品资源生命周期门禁，不属于底层持久化。 */
  private readonly assert_resource_access?: CityRuntimeOptions["assert_resource_access"];

  /** 相同 Workspace 目标当前唯一的按需解析流程。 */
  private readonly workspace_resolution_promises = new Map<string, Promise<WorkspaceRuntime>>();

  /** 当前 City 唯一的 HTTP transport。 */
  private readonly http_transport: CityHTTP;

  /** 当前 City 唯一的 RPC transport。 */
  private readonly rpc_transport: CityRPC;

  /** City transport 组合操作的唯一串行链。 */
  private transport_operation_chain: Promise<void> = Promise.resolve();

  /** City 自身的生命周期状态。 */
  private city_status: "active" | "closing" | "closed" | "failed" = "active";

  /** City 关闭流程；并发调用共享同一个 Promise。 */
  private close_promise?: Promise<void>;

  /** 当前 City 的会话默认策略。 */
  private window_policy?: ContextWindowPolicy;
  private model_defaults: ModelOverrides;
  private readonly create_decision_client?: CityOptions['decision_client'];
  readonly models = new ModelSet<import("@downcity/type").ModelPurpose, never>(() => this.model_defaults, undefined,
    change => this.set_models(change_model_override(this.model_defaults, change)));

  /** 默认值变更只影响之后的调用；已选中的运行客户端仍持有原来源。 */
  set_models(models: ModelOverrides): void {
    this.assert_active();
    this.model_defaults = read_model_overrides(models);
  }

  /** 优先使用宿主工厂，默认沿用 Downtown 的执行能力检查和来源授权。 */
  decision_client(selection: PurposeModel<'decision'>): DecisionModel {
    if (this.create_decision_client) return this.create_decision_client(selection);
    const model = parse_model_source(selection.source);
    return { decision: (input, signal) => this.downtown.models.decision({ model, binding_id: selection.binding_id, input: { ...input }, signal }) };
  }

  /** 未注入独立对话解析器的 Agent 使用 City 的 Downtown。 */
  chat_client(selection: PurposeModel<'chat'>) {
    return this.downtown.models.client(parse_model_source(selection.source), { binding_id: selection.binding_id });
  }

  /** 调用项目内的非交互读取，重验实例、项目和调用权限，不伪造会话审批。 */
  async read_project_action(agent_id: string, id: string, block: string, action: string,
    payload: import('../rpc/Resources.js').RpcJson, check: () => void) {
    const agent = this.require_agent(agent_id);
    const workspace = await this.enter_workspace(agent_id, id);
    const result = await this.block_runtime.run_program_action({ block, action, payload, site: { agent_id, workspace } }, () => {
      check();
      if (this.require_agent_workspace(agent_id, workspace) !== agent) throw Error('Agent changed');
      this.assert_resource_access?.(agent_id, id);
    });
    if (!result.success) throw Error('Action unavailable');
    return result.data ?? null;
  }

  /** SDK 记录只在专用命名空间内读取，独立进程使用宿主已有的运行记录库。 */
  sdk_records(scope: string): import('../rpc/Resources.js').RecordStore {
    const path = ['sdk', scope];
    const records = this.storage instanceof LocalStorageProvider ? this.storage.runtime_records(path)
      : this.storage.records?.(...path) ?? this.storage.open_scope(path).records;
    if (!records) throw new Error('Storage provider does not support SDK records');
    return records;
  }

  /** 缺省时所有未覆盖的会话使用模型容量。 */
  get context_window(): ContextWindowPolicy | undefined { return this.window_policy; }

  /** 更新运行时默认值，不遍历 Agent 或改写已保存的会话。 */
  set(input: ContextWindowUpdate): void {
    this.assert_active();
    if (input.context_window === undefined) throw new Error("session_context_window_invalid");
    this.window_policy = read_context_window(input.context_window ?? undefined);
  }

  /** 运行环境中的工作区绑定策略与会话持久化入口，构造后不再切换。 */
  private readonly workspace_binding: CityOptions["workspace_binding"];
  private readonly open_sessions: import("../types/CityEnvironment.js").CityPersistence["sessions"];

  constructor(options: CityOptions, downtown: DowntownRuntime) {
    this.create_decision_client = options.decision_client;
    this.model_defaults = read_model_overrides(options.models ?? {});
    this.window_policy = read_context_window(options.context_window);
    this.workspace_binding = options.workspace_binding;
    this.open_sessions = options.persistence?.sessions;
    this.city_id = options.city_id ?? `city_${globalThis.crypto.randomUUID()}`;
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(this.city_id)) throw new TypeError("Invalid city_id");
    this.storage = options.storage || new MemoryStorageProvider();
    this.downtown = downtown;
    this.runtime_access = Object.freeze({
      get_agent: (agent_id) => this.get_agent(agent_id),
      list_agents: () => this.list_agents(),
      list_groups: () => this.list_groups(),
      get_workspace: (workspace_id) => this.get_workspace(workspace_id),
      list_workspaces: () => this.list_workspaces(),
      list_notification_workspace_ids: () => [...new Set([...this.workspaces_by_id.keys(), ...this.workspace_transitions.keys(), ...this.blocked_workspaces])],
      require_workspace: (agent_id, workspace_id) =>
        this.require_workspace(agent_id, workspace_id),
      enter_workspace: async (agent_id, workspace_id) =>
        await this.enter_workspace(agent_id, workspace_id),
      block_scope: (agent_id, workspace_id) =>
        this.block_runtime.public_api.scope({ agent_id, workspace_id }),
      block_snapshots: () => this.block_runtime.public_api.snapshots(),
      invoke_block_action: async (input) =>
        await this.block_runtime.public_api.scope({
          agent_id: input.agent_id,
          workspace_id: input.workspace_id,
        }).run_action({
          block: input.block,
          action: input.action,
          payload: input.payload as never,
        }),
      has_action: (action_id) => this.has_city_action(action_id),
    });
    this.block_runtime = new CityBlockRuntime({
      interaction: this.interaction,
      request_secret: (...args) => this.interaction.request_secret(...args),
      request_confirmation: (block_id, title, signal) => this.interaction.request(block_id, title, signal),
      check_action: async (block, action, site) => {
        if (block === "messenger" && action === "send" && site.session_id && site.agent_id) {
          const hooks = this.hook_runtimes.get(site.agent_id);
          if (!hooks) throw new Error("hook_owner_unavailable");
          await hooks.check_delivery(site.session_id, site.turn_id);
        }
      },
      sources_changed: () => {
        for (const runtime of this.hook_runtimes.values()) runtime.refresh_sources();
      },
      city_id: this.city_id,
      storage: this.storage,
      user: options.persistence?.user ?? create_city_user(this.storage),
      downtown: { ai: this.downtown.models, services: this.downtown.services },
      runtime_access: this.runtime_access,
      ...(options.block_host ? { host: options.block_host } : {}),
    });
    this.blocks = this.block_runtime.public_api;
    this.projects = new BlockProjects(this.storage, this.blocks, async (context, write) => {
      const agent = this.require_agent(context.agent.id);
      const caller = context.session;
      const session = caller?.type === "work" ? agent.sessions.peek(caller.id, "work") : undefined;
      const turn_id = context.turn?.id;
      if (!session || session.kind !== "work" || !turn_id || session.workspace_id !== context.workspace?.id) {
        throw new Error("generated_work_session_required");
      }
      const [entry] = await agent.sessions.read_metadata([{ session_id: session.id }]);
      if (!entry || entry.metadata.execution_profile) throw new Error("generated_work_session_required");
      if (write && this.hook_runtimes.get(agent.id)?.owns_session(session.id)) throw new Error("project_hook_write_denied");
      if (session.workspace_id) this.require_workspace(agent.id, session.workspace_id);
      const check_caller = () => {
        this.assert_active();
        context.call.abort_signal.throwIfAborted();
        if (this.require_agent(agent.id) !== agent || agent.sessions.peek(session.id, "work") !== session || session.workspace_id !== context.workspace?.id) {
          throw new Error("generated_caller_changed");
        }
        if (session.workspace_id) this.assert_resource_access?.(agent.id, session.workspace_id);
      };
      check_caller();
      return async (request, signal) => {
        signal.throwIfAborted();
        check_caller();
        const workspace = session.workspace_id ? this.require_workspace(agent.id, session.workspace_id) : undefined;
        const result = await this.block_runtime.run_program_action({ ...request, site: {
          agent_id: agent.id, session_id: session.id, turn_id, workspace,
          ...session_call_context(session), abort_signal: signal,
        } }, check_caller);
        if (!result.success) throw new Error("generated_read_failed");
        return result.data ?? null;
      };
    }, async (id, version, caller, workspace) => {
      const hooks: string[] = [];
      let other_count = 0;
      for (const [agent_id, runtime] of this.hook_runtimes) {
        for (const rule of await runtime.api.list()) {
          // 同一规则即便同时订阅和调用该工程，也只计入一次版本变更影响。
          const listens = rule.on.watch.startsWith(`${id}.`) && "version" in rule.on && rule.on.version === version;
          const calls = typeof rule.action !== "string" && !("subscription" in rule.action) &&
            ("block" in rule.action ? rule.action.block : rule.action.id) === id && rule.action.version === version;
          if (!listens && !calls) continue;
          if (agent_id === caller && rule.workspace_id === workspace) hooks.push(rule.id);
          else other_count++;
        }
      }
      return { hooks: hooks.sort(), other_count };
    }, this.workers, new ProjectNetwork(options.project_bearer));
    this.block_runtime.track_restore(this.projects.ready);
    this.context_runtime = new RuntimeService([
      ...create_core_objects(options.runtime?.assert_resource_access),
      ...(options.runtime?.application_objects ?? []),
    ], { authorize: async (path, input, call) => {
      const context = call.context;
      if (!context.session || !this.runtime_access.get_agent(context.agent.id)?.sessions.peek(context.session.id, context.session.type)) throw new Error("permission_denied: live caller Session required");
      if (context.workspace) options.runtime?.assert_resource_access?.(context.agent.id, context.workspace.id);
      await options.runtime?.application_policy?.authorize(path, input, call);
    } });
    // City 内置 Block 与 Shell 走同一条注册路径，统一从调用上下文读取领域服务。
    // 注册对象持有原实例，不能展开类实例丢失生命周期方法和内置来源。
    this.builtins_ready = Promise.all([
      this.blocks.add(builtin_block(this.clock, manifest.version)),
      this.blocks.add({ block: builtin_block(this.interaction.definition, manifest.version),
        has_mainview: true, has_config: false, readme: "" }),
    ]).then(() => undefined);
    void this.builtins_ready.catch(() => undefined);
    for (const block of this.create_city_blocks(options.runtime?.create_agent)) {
      void this.blocks.add(builtin_block(block, manifest.version)).catch(() => undefined);
    }
    // Shell 属于 Workspace，但只在模型面以 block 形式暴露一次。
    void this.blocks.add(builtin_block(new ShellBlock(), manifest.version)).catch(() => undefined);
    for (const block of collection_values(options.blocks)) {
      // 构造函数不能等待异步 lifecycle；Agent ready、Block 调用与 snapshot
      // 会继续使用同一个受控 ready Promise。
      void this.blocks.add(block).catch(() => undefined);
    }
    for (const workspace of collection_values(options.workspaces)) {
      const workspace_id = String(workspace?.id || "").trim();
      if (!workspace_id) throw new Error("City requires Workspace with a stable id");
      if (this.workspaces_by_id.has(workspace_id)) {
        throw new Error(`Workspace already exists in City: ${workspace_id}`);
      }
      this.bind_workspace(workspace);
      this.workspaces_by_id.set(workspace_id, workspace);
    }
    const runtime_options = options.runtime ?? {};
    this.resolve_workspace = runtime_options.resolve_workspace;
    this.assert_resource_access = runtime_options.assert_resource_access;
    this.host_executor = runtime_options.program_executor;
    this.program_executor = async (input, context) => {
      this.assert_active();
      const session = this.agents_by_id.get(context.agent_id)?.sessions.peek(context.session_id, "work");
      if (!session || session.workspace_id !== context.workspace_id) throw new Error("session_program_owner_unavailable");
      if (context.workspace_id) this.assert_resource_access?.(context.agent_id, context.workspace_id);
      context.abort_signal.throwIfAborted();
      // 程序只能借用本次会话，返回后引用失效；未等待的调用也必须在本轮内结算。
      let active = true;
      const pending = new Set<Promise<unknown>>();
      const run_action: import("../types/City.js").CityProgramContext["run_action"] = (block, action, payload) => {
        this.assert_active();
        context.abort_signal.throwIfAborted();
        if (!active || this.agents_by_id.get(context.agent_id)?.sessions.peek(context.session_id, "work") !== session) {
          throw new Error("session_program_owner_unavailable");
        }
        const workspace = context.workspace_id ? this.require_workspace(context.agent_id, context.workspace_id) : undefined;
        const call = this.block_runtime.run_program_action({ block, action, payload, site: {
          agent_id: context.agent_id, session_id: context.session_id, turn_id: context.turn_id,
          ...session_call_context(session), workspace, abort_signal: context.abort_signal,
        } });
        pending.add(call);
        void call.then(() => pending.delete(call), () => pending.delete(call));
        return call;
      };
      try {
        const bound = Object.freeze({ ...context, run_action });
        if (input.program_ref.id.startsWith("city:hook:")) {
          const hooks = this.hook_runtimes.get(context.agent_id);
          if (!hooks) throw new Error("agent_hooks_unavailable");
          return await hooks.execute(input, bound);
        }
        const target = this.projects.legacy_target(input.program_ref);
        if (target) return await execute_target(this.blocks, target, input.data, bound);
        if (!this.host_executor) throw new Error("session_program_executor_unavailable");
        return await this.host_executor(input, bound);
      }
      finally { active = false; await Promise.allSettled(pending); }
    };
    this.register_agent = async identity => {
      this.assert_active();
      if (runtime_options.register_agent) {
        const agent = await runtime_options.register_agent(identity);
        if (agent.id !== identity.id || this.agents.get(identity.id) !== agent) throw Error('Agent registration incomplete');
        return agent;
      }
      if (runtime_options.create_agent) throw Error('Agent registration unavailable');
      return this.agents.add(new Agent(identity));
    };
    this.http_transport = new CityHTTP(this.runtime_access, runtime_options.http, scope => this.sdk_records(scope), this.interaction, {
      read_action: this.read_project_action.bind(this),
      blocks: () => this.blocks.snapshots(),
      groups: () => this.groups.list(),
      services: async () => (await this.downtown.services.list()).items,
      create_agent: identity => this.register_agent(identity),
    });
    this.rpc_transport = new CityRPC(this.runtime_access, runtime_options.rpc);
    this.agents = Object.freeze({
      add: (agent) => this.add_agent(agent),
      get: (agent_id) => this.get_agent(agent_id),
      list: () => this.list_agents(),
      remove: async (agent_id) => await this.remove_agent(agent_id),
    });
    this.groups = Object.freeze({
      add: (group: Group) => this.add_group(group),
      get: (group_id: string) => this.get_group(group_id),
      list: () => this.list_groups(),
      remove: async (group_id: string) => await this.remove_group(group_id),
    });
    this.workspaces = Object.freeze({
      add: (workspace) => this.add_workspace(workspace),
      get: (workspace_id) => this.get_workspace(workspace_id),
      list: () => this.list_workspaces(),
      remove: async (workspace_id) => await this.remove_workspace(workspace_id),
      replace: async (workspace_id, create) => await this.replace_workspace(workspace_id, create),
    });
    for (const agent of collection_values(options.agents)) {
      this.add_agent(agent);
    }
    for (const group of collection_values(options.groups)) {
      this.add_group(group);
    }
  }

  /**
   * 容器当前生效的 Block 工具集合（`CityRuntime` 环境句柄的一部分）。
   *
   * 关键点（中文）
   * - 与 `blocks` 应用入口不同：这是主体只读的环境视图，不含生命周期操作。
   * - 每次读取都取运行时最新视图，主体持有引用即可看到 Block 增删。
   */
  get block_tools(): Readonly<Record<string, AgentTool>> {
    return this.block_runtime.surface_view().tools;
  }

  /** 容器当前生效的 Block 检查点处理器。 */
  get block_hooks(): ToolHookSet {
    return this.block_runtime.surface_view().hooks;
  }

  /**
   * 创建 City 自有的领域 block。
   *
   * 关键点（中文）：领域能力统一由 BlockContext 提供；构造时只注入宿主创建与运行器服务，
   * 文件资源统一使用当前 Agent/Block 的 storage.files。
   */
  private create_city_blocks(create_agent?: CityRuntimeOptions["create_agent"]): BlockDefinition[] {
    const agent_block = new AgentBlock((context, workspace_id) => {
      this.assert_active();
      context.call.abort_signal.throwIfAborted();
      const agent = this.require_agent(context.agent.id);
      const caller = context.session;
      const chat = caller?.type === "chat" ? agent.sessions.peek(caller.id, "chat") : undefined;
      if (!chat || chat.kind !== "desktop" || !context.turn?.id || !context.call.tool_call_id) {
        throw new Error("hook_desktop_chat_required");
      }
      if (chat.workspace_id && chat.workspace_id !== workspace_id) throw new Error("hook_workspace_mismatch");
      this.assert_resource_access?.(agent.id, workspace_id);
      return agent;
    }, this.projects, create_agent);
    return [new ContextBlock(this.context_runtime), new AiBlock(), agent_block, new SessionBlock()];
  }

  /**
   * 判断某个动作 id 是否由 City 自有 block 提供。
   *
   * 关键点（中文）：动作 id 是 `组名.动作名`，与所属 block 名无关，
   * 因此按组前缀判定，不依赖 block 名与组名的对应关系。
   */
  private has_city_action(action_id: string): boolean {
    return city_action_exists(action_id);
  }

  /** 按稳定 ID 获取 City 管理的 Group。 */
  private get_group(group_id_input: string): Group | null {
    return this.groups_by_id.get(String(group_id_input || "").trim()) ?? null;
  }

  /** 返回 City 管理的 Group 稳定快照。 */
  private list_groups(): readonly Group[] {
    return [...this.groups_by_id.values()];
  }

  /**
   * 将已创建 Group 加入 City，并校验成员属于当前 City。
   *
   * 关键点（中文）
   * - 与 Agent 一致，加入失败时回滚绑定。
   */
  private add_group(group: Group): Group {
    this.assert_active();
    if (!group?.id) throw new Error("City requires a Group with a stable ID");
    const existing = this.groups_by_id.get(group.id);
    if (existing && existing !== group) throw new Error(`Group already exists in City: ${group.id}`);
    if (existing) return existing;
    for (const member of group.members) {
      if (this.agents_by_id.get(member.id) !== member) {
        throw new Error(`Group member is not registered in City: ${member.id}`);
      }
    }
    group.bind(this);
    this.groups_by_id.set(group.id, group);
    this.block_runtime.attach_group_notifications(group);
    return group;
  }

  /** 释放并移除一个 Group。 */
  private async remove_group(group_id_input: string): Promise<Group | null> {
    const group_id = String(group_id_input || "").trim();
    const group = this.groups_by_id.get(group_id) ?? null;
    if (!group) return null;
    await this.release_group(group);
    return group;
  }

  /** 返回 City 持有的 Workspace；用户查询应使用 `city.workspaces.get()`。 */
  private get_workspace(workspace_id_input: string): WorkspaceRuntime | null {
    const workspace_id = String(workspace_id_input || "").trim();
    this.require_workspace_available(workspace_id);
    return this.workspaces_by_id.get(workspace_id) ?? null;
  }

  /** 返回 City 持有的 Workspace 稳定快照。 */
  private list_workspaces(): readonly WorkspaceRuntime[] {
    return [...this.workspaces_by_id.values()].filter((workspace) => !this.blocked_workspaces.has(workspace.id));
  }

  /** 返回当前 City 已注册 Agent 的稳定快照。 */
  private list_agents(): readonly Agent[] {
    return [...this.agents_by_id.values()];
  }

  /** 按稳定 ID 返回可直接使用的 Agent；不存在时返回 null。 */
  private get_agent(agent_id_input: string): Agent | null {
    const agent_id = String(agent_id_input || "").trim();
    return this.agents_by_id.get(agent_id) ?? null;
  }

  /** 按稳定 ID 返回内部 transport 所需 Agent；不存在时抛出明确错误。 */
  private require_agent(agent_id_input: string): Agent {
    const agent_id = String(agent_id_input || "").trim();
    const agent = this.get_agent(agent_id);
    if (!agent) throw new Error(`Agent not found in City: ${agent_id}`);
    return agent;
  }

  /** 校验 Agent 与 Workspace 均属于当前 City，并返回 Workspace。 */
  private require_workspace(agent_id_input: string, workspace_id_input: string): WorkspaceRuntime {
    this.require_agent(agent_id_input);
    const workspace_id = String(workspace_id_input || "").trim();
    if (!workspace_id) throw new Error("City request requires workspace_id");
    const workspace = this.get_workspace(workspace_id);
    if (!workspace) throw new Error(`Workspace not found in City: ${workspace_id}`);
    return workspace;
  }

  /** 校验 Agent 与具体 Workspace 实例均属于当前 City。 */
  private require_agent_workspace(agent_id: string, workspace: WorkspaceRuntime): Agent {
    const agent = this.require_agent(agent_id);
    const workspace_id = String(workspace?.id || "").trim();
    if (!workspace_id || this.get_workspace(workspace_id) !== workspace) {
      throw new Error(`Workspace not found in City: ${workspace_id}`);
    }
    return agent;
  }

  /** 按需解析 Workspace；同一 ID 的并发请求共享一次创建流程。 */
  private async enter_workspace(
    agent_id_input: string,
    workspace_id_input: string,
  ): Promise<WorkspaceRuntime> {
    const agent = this.require_agent(agent_id_input);
    const workspace_id = String(workspace_id_input || "").trim();
    if (!workspace_id) throw new Error("City request requires workspace_id");
    this.assert_resource_access?.(agent.id, workspace_id);
    const city_workspace = this.get_workspace(workspace_id);
    if (city_workspace) return city_workspace;
    if (!this.resolve_workspace) {
      throw new Error(`Workspace not found in City: ${workspace_id}`);
    }
    const current = this.workspace_resolution_promises.get(workspace_id);
    if (current) return await current;
    const resolution_promise = (async () => {
      const workspace = await this.resolve_workspace!(agent, workspace_id);
      try { this.assert_resource_access?.(agent.id, workspace_id); }
      catch (error) { await workspace.dispose(); throw error; }
      if (workspace.id !== workspace_id) {
        await workspace.dispose().catch(() => undefined);
        throw new Error(
          `Resolved Workspace ID mismatch: expected ${workspace_id}, received ${workspace.id}`,
        );
      }
      try {
        return this.add_workspace(workspace);
      } catch (error) {
        await workspace.dispose().catch(() => undefined);
        throw error;
      }
    })();
    this.workspace_resolution_promises.set(workspace_id, resolution_promise);
    try {
      return await resolution_promise;
    } finally {
      if (this.workspace_resolution_promises.get(workspace_id) === resolution_promise) {
        this.workspace_resolution_promises.delete(workspace_id);
      }
    }
  }

  /**
   * 停止、释放并从 City 移除指定 Agent。
   *
   * 关键点（中文）
   * - 容器单方拥有移除：先放下引用，再解绑，最后让主体释放自身。
   * - 顺序保证移除中的 Agent 对新查询立即可见为不存在，不需要额外的时序标记。
   */
  private async remove_agent(agent_id_input: string): Promise<Agent | null> {
    const agent_id = String(agent_id_input || "").trim();
    const agent = this.agents_by_id.get(agent_id) ?? null;
    if (!agent) return null;
    this.agents_by_id.delete(agent_id);
    const hooks = this.hook_runtimes.get(agent_id);
    this.hook_runtimes.delete(agent_id);
    await hooks?.close();
    this.block_runtime.detach_agent_notifications(agent);
    const errors: unknown[] = [];
    try {
      await this.http_transport.detach_agent(agent_id);
    } catch (error) {
      errors.push(error);
    }
    const dependent_groups = [...this.groups_by_id.values()]
      .filter((group) => group.members.some((member) => member === agent));
    const group_results = await Promise.allSettled(
      dependent_groups.map(async (group) => await this.release_group(group)),
    );
    errors.push(...group_results.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    ));
    agent.unbind();
    try {
      await agent.dispose();
      this.context_session_subscriptions.get(agent_id)?.();
      this.context_session_subscriptions.delete(agent_id);
    } catch (error) {
      errors.push(error);
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, `Agent cleanup failed: ${agent_id}`);
    }
    return agent;
  }

  /** 启动 City 唯一的 HTTP/RPC transport。 */
  async http(options: Parameters<CityHTTP["listen"]>[0]): Promise<CityHTTP> {
    this.assert_active();
    await this.enqueue_transport_operation(async () => {
      await this.http_transport.listen(options);
    });
    return this.http_transport;
  }

  /** 启动 City 唯一的 RPC transport。 */
  async rpc(options?: Parameters<CityRPC["listen"]>[0]): Promise<CityRPC> {
    this.assert_active();
    await this.enqueue_transport_operation(async () => {
      await this.rpc_transport.listen(options);
    });
    return this.rpc_transport;
  }

  /** 启动 City 唯一的 HTTP/RPC transport。 */
  async listen(options: CityListenOptions): Promise<void> {
    this.assert_active();
    await this.enqueue_transport_operation(async () => {
      const started: Array<() => Promise<void>> = [];
      try {
        if (options.rpc) {
          const was_listening = Boolean(this.rpc_transport.binding());
          await this.rpc_transport.listen(options.rpc);
          if (!was_listening) started.push(async () => await this.rpc_transport.close());
        }
        if (options.http) {
          const was_listening = Boolean(this.http_transport.binding());
          await this.http_transport.listen(options.http);
          if (!was_listening) started.push(async () => await this.http_transport.close());
        }
      } catch (error) {
        await Promise.allSettled(started.reverse().map(async (close) => await close()));
        throw error;
      }
    });
  }

  /** 幂等关闭 City，并按依赖方向释放入口、主体、Block、Workspace 与 Storage。 */
  async close(): Promise<void> {
    if (this.city_status === "closed") return;
    if (!this.close_promise) {
      this.city_status = "closing";
      const closing_hooks = [...this.hook_runtimes.values()].map(runtime => runtime.close());
      closing_hooks.push(this.projects.close());
      this.block_runtime.begin_shutdown();
      const close_operation = this.enqueue_transport_operation(async () => {
        const results: PromiseSettledResult<unknown>[] = [];
        results.push(...await Promise.allSettled([
          ...closing_hooks,
          this.block_runtime.drain_interactions(),
          this.http_transport.close(),
          this.rpc_transport.close(),
        ]));
        // 先撤销脚本桥并结算已接受业务调用，避免主体或数据库关闭后再产生效果。
        results.push(...await Promise.allSettled([this.context_runtime.dispose()]));
        // 等待已开始的配置工厂退出，禁止 Storage 释放后再写入或绑定新实例。
        await Promise.allSettled([...this.workspace_transitions.values()]);
        const assert_settled = () => {
          const errors = results.flatMap((result) => result.status === "rejected" ? [result.reason] : []);
          if (errors.length) {
            this.city_status = "failed";
            throw new AggregateError(errors, "City resource cleanup failed");
          }
        };
        assert_settled();
        // 关闭期间保留失败主体，只在实际释放成功后移除，重试不会重复处理成功项。
        results.push(...await Promise.allSettled([...this.groups_by_id.values()].map(async (group) => {
          await group.unbind();
          await group.dispose();
          this.block_runtime.detach_group_notifications(group);
          this.groups_by_id.delete(group.id);
        })));
        assert_settled();
        results.push(...await Promise.allSettled([...this.agents_by_id.values()].map(async (agent) => {
          agent.unbind();
          await agent.dispose();
          this.context_session_subscriptions.get(agent.id)?.();
          this.context_session_subscriptions.delete(agent.id);
          this.block_runtime.detach_agent_notifications(agent);
          this.agents_by_id.delete(agent.id);
        })));
        assert_settled();
        // Session 停止后再清理 Block；失败实例依然可能需要 Workspace 和 Storage。
        results.push(...await Promise.allSettled([this.block_runtime.dispose()]));
        assert_settled();
        // 只释放 City 自己的注册视图，Downtown 客户端仍由宿主最终 dispose。
        results.push(...await Promise.allSettled([this.downtown.close()]));
        assert_settled();
        results.push(...await Promise.allSettled([...this.workspaces_by_id.values()].map(async (workspace) => {
          await workspace.dispose();
          this.workspaces_by_id.delete(workspace.id);
        })));
        assert_settled();
        results.push(...await Promise.allSettled([this.storage.dispose?.() ?? Promise.resolve()]));
        assert_settled();
        this.hook_runtimes.clear();
        this.agents_by_id.clear();
        this.groups_by_id.clear();
        this.workspaces_by_id.clear();
        this.city_status = "closed";
      });
      this.close_promise = close_operation.catch((error) => {
        this.close_promise = undefined;
        throw error;
      });
    }
    await this.close_promise;
  }

  /**
   * 将已创建 Agent 加入集合并建立唯一 City 绑定。
   *
   * 关键点（中文）
   * - 原子语义：任何一步失败都回滚索引与绑定，调用方不需要自己判断是否已注册。
   */
  private add_agent(agent: Agent): Agent {
    this.assert_active();
    if (!agent?.id) throw new Error("City requires an Agent with a stable ID");
    if (this.agents_by_id.has(agent.id)) {
      throw new Error(`Agent already exists in City: ${agent.id}`);
    }
    const open_sessions = this.open_sessions;
    const hooks = new SubscriptionRuntime(agent, this.storage, this.clock, {
      definition: block => this.blocks.get(block),
      execute: async (target, input, context) => {
        if ("subscription" in target) {
          const program = subscription_module(target.subscription, target.bindings);
          const check = () => {
            this.assert_active();
            context.abort_signal.throwIfAborted();
            if (this.require_agent(agent.id) !== agent || !context.workspace_id ||
                agent.sessions.peek(context.session_id, "work")?.workspace_id !== context.workspace_id) {
              throw new Error("subscription_owner_changed");
            }
            this.assert_resource_access?.(agent.id, context.workspace_id);
          };
          check();
          return await this.workers.program(program, input.data, async (request, signal) => {
            check();
            const session = agent.sessions.peek(context.session_id, "work")!;
            const result = await this.block_runtime.run_program_action({ ...request, site: {
              agent_id: agent.id, session_id: session.id, turn_id: context.turn_id,
              ...session_call_context(session), workspace: this.require_workspace(agent.id, context.workspace_id!), abort_signal: signal,
            } }, check);
            if (!result.success) throw new Error("subscription_read_failed");
            return result.data ?? null;
          }, context.abort_signal);
        }
        if ("block" in target) return await execute_target(this.blocks, target, input.data, context);
        if (!this.host_executor) throw new Error("session_program_executor_unavailable");
        return await this.host_executor({ ...input, program_ref: { ...target } }, context);
      },
      ready: Promise.all([this.builtins_ready, this.projects.ready]).then(() => undefined),
      has_target: target => {
        if ("subscription" in target) {
          for (const read of subscription_module(target.subscription, target.bindings).reads) assert_readable(this.blocks.get(read.block), read.action);
          return true;
        }
        return "block" in target ? !!resolve_target(this.blocks, target) : !!this.host_executor;
      },
      watch: name => {
        const [block, key] = name.split(".");
        const events = this.blocks.get(block)?.events;
        return events && Object.hasOwn(events, key) ? events[key] : undefined;
      },
      can_deliver: () => {
        const actions = this.blocks.get("messenger")?.actions;
        return Boolean(actions?.send && actions.receipt?.access === "read");
      },
      check: (workspace_id, on) => {
        this.assert_active();
        if (on.watch.startsWith("clock.") && this.blocks.get("clock") !== this.clock) throw new Error("clock_unavailable");
        if (this.require_agent(agent.id) !== agent) throw new Error("hook_owner_changed");
        this.assert_resource_access?.(agent.id, workspace_id);
        if (!this.resolve_workspace && !this.get_workspace(workspace_id)) throw new Error("hook_workspace_unavailable");
      },
      enter: async workspace_id => {
        await this.blocks.settled();
        return this.enter_workspace(agent.id, workspace_id);
      },
    });
    try {
      agent.bind(this, {
        open_interactions: this.interaction.open_session,
        bind_interaction_reader: read => this.interaction.bind_reader(agent, read),
        hooks: hooks.api,
        subscriptions: subscriptions(hooks.api),
        ...(open_sessions ? { open_sessions: () => open_sessions(agent.id) } : {}),
        list_agents: () => [...this.agents_by_id.values()],
        resolve_agent: (agent_id) => this.require_agent(agent_id),
        resolve_workspace: async (workspace_id) => await this.enter_workspace(agent.id, workspace_id),
      });
    } catch (error) {
      void hooks.close();
      throw error;
    }
    try {
      this.block_runtime.attach_agent_execution_profiles(agent);
      this.hook_runtimes.set(agent.id, hooks);
      this.agents_by_id.set(agent.id, agent);
      const release_removed = agent.sessions.on_removed(event => this.context_runtime.release_session(agent.id, event.session_id, event.type));
      const release_unloaded = agent.sessions.on_released(session => {
        void this.context_runtime.release_session(agent.id, session.id, session.type);
      });
      this.context_session_subscriptions.set(agent.id, () => { release_removed(); release_unloaded(); });
    } catch (error) {
      this.hook_runtimes.delete(agent.id);
      void hooks.close();
      this.agents_by_id.delete(agent.id);
      agent.unbind();
      throw error;
    }
    return agent;
  }

  /**
   * 释放并移除一个 Group。
   *
   * 关键点（中文）
   * - 与 Agent 一致：容器先放下引用，再解绑，最后让主体释放自身。
   */
  private async release_group(group: Group): Promise<void> {
    this.groups_by_id.delete(group.id);
    this.block_runtime.detach_group_notifications(group);
    const errors: unknown[] = [];
    try {
      await group.unbind();
    } catch (error) {
      errors.push(error);
    }
    try {
      await group.dispose();
    } catch (error) {
      errors.push(error);
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, `Group cleanup failed: ${group.id}`);
    }
  }

  /** 把宿主按需解析出的 Workspace 纳入 City 资源索引。 */
  private add_workspace(workspace: WorkspaceRuntime): WorkspaceRuntime {
    this.assert_active();
    const workspace_id = String(workspace?.id || "").trim();
    if (!workspace_id) throw new Error("City requires Workspace with a stable id");
    this.require_workspace_available(workspace_id);
    const existing = this.workspaces_by_id.get(workspace_id);
    if (existing && existing !== workspace) {
      throw new Error(`Workspace already exists in City: ${workspace_id}`);
    }
    if (existing) return existing;
    this.bind_workspace(workspace);
    this.workspaces_by_id.set(workspace_id, workspace);
    this.block_runtime.notification_targets_changed();
    return workspace;
  }

  /**
   * 释放并移除一个 Workspace；不存在时返回 null。
   *
   * 关键点（中文）
   * - 先放下引用，使新查询与进入立即不可见，再停止各 Agent 在该 Workspace 上的执行。
   */
  private async remove_workspace(workspace_id_input: string): Promise<WorkspaceRuntime | null> {
    const workspace_id = String(workspace_id_input || "").trim();
    this.require_workspace_available(workspace_id);
    const removed = await this.release_workspace_instance(workspace_id);
    if (removed) this.block_runtime.notification_targets_changed();
    return removed;
  }

  /** 回收旧实例；失败时保留资源索引以便诊断，切换门禁保持关闭。 */
  private async release_workspace_instance(workspace_id: string): Promise<WorkspaceRuntime | null> {
    const workspace = this.workspaces_by_id.get(workspace_id) ?? null;
    if (!workspace) return null;
    this.workspaces_by_id.delete(workspace_id);
    const results = await Promise.allSettled(
      [...this.agents_by_id.values()].map(async (agent) =>
        await agent.release_workspace(workspace_id)),
    );
    results.push(...await Promise.allSettled([workspace.dispose()]));
    const errors = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    if (errors.length > 0) {
      this.workspaces_by_id.set(workspace_id, workspace);
      this.blocked_workspaces.add(workspace_id);
      throw new AggregateError(errors, `Workspace cleanup failed: ${workspace_id}`);
    }
    return workspace;
  }

  /** 配置替换属于 City 资源生命周期，工厂仅在旧实例完整释放后才执行。 */
  private async replace_workspace(
    workspace_id_input: string,
    create: () => Promise<WorkspaceRuntime>,
  ): Promise<WorkspaceRuntime> {
    this.assert_active();
    const workspace_id = String(workspace_id_input || "").trim();
    if (!workspace_id) throw new Error("Workspace replacement requires an id");
    this.blocked_workspaces.add(workspace_id);
    const previous = this.workspace_transitions.get(workspace_id);
    const transition = Promise.resolve().then(async () => {
      await previous?.catch(() => undefined);
      this.assert_active();
      await this.workspace_resolution_promises.get(workspace_id)?.catch(() => undefined);
      await this.release_workspace_instance(workspace_id);
      this.assert_active();
      const workspace = await create();
      try {
        this.assert_active();
        if (workspace.id !== workspace_id) throw new Error("Replacement Workspace ID mismatch");
        this.bind_workspace(workspace);
        this.workspaces_by_id.set(workspace_id, workspace);
        // 队列中仍有后续切换时不短暂开放旧配置。
        if (this.workspace_transitions.get(workspace_id) === transition) this.blocked_workspaces.delete(workspace_id);
        return workspace;
      } catch (error) {
        await workspace.dispose().catch(() => undefined);
        throw error;
      }
    });
    this.workspace_transitions.set(workspace_id, transition);
    try {
      return await transition;
    } finally {
      if (this.workspace_transitions.get(workspace_id) === transition) this.workspace_transitions.delete(workspace_id);
    }
  }

  /** 不将切换失败当成未登记，防止懒加载重新启用旧凭证。 */
  private require_workspace_available(workspace_id: string): void {
    if (this.blocked_workspaces.has(workspace_id)) {
      throw new Error(`Workspace is unavailable after or during configuration change: ${workspace_id}`);
    }
  }

  /** 目录与挂载策略来自环境，City 只负责绑定生命周期和后台通知。 */
  private bind_workspace(workspace: WorkspaceRuntime): void {
    workspace.bind_runtime?.(this.workspace_binding?.(workspace.id) ?? {
      runtime_path: this.storage.open_scope(["workspaces", workspace.id]).root_path,
    });
    workspace.shell?.set_completion_handler?.(create_shell_completion_handler(
      (agent_id) => this.agents_by_id.get(agent_id),
      async (agent_id, workspace_id) => await this.enter_workspace(agent_id, workspace_id),
    ));
  }

  /** 拒绝在 City 关闭后继续注入运行时资源。 */
  /** 仅供自建 City 或已认证的本机管理通道使用，提交时重新检查宿主生命期。 */
  manage_project(method: string, input: Record<string, unknown>) {
    return dispatch_project(this.projects, method, input, () => this.assert_active());
  }

  private assert_active(): void {
    if (this.city_status !== "active") {
      throw new Error(`City is ${this.city_status}`);
    }
  }

  /** 串行执行一次 City transport 组合操作。 */
  private enqueue_transport_operation(operation: () => Promise<void>): Promise<void> {
    const result = this.transport_operation_chain.then(operation);
    this.transport_operation_chain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

/** 把构造期对象或数组集合归一化为稳定值序列。 */
function collection_values<TValue>(
  collection: readonly TValue[] | Readonly<Record<string, TValue>> | undefined,
): readonly TValue[] {
  if (!collection) return [];
  return Array.isArray(collection)
    ? collection
    : Object.values(collection);
}

/**
 * City 自有 block 的动作组前缀。
 *
 * 关键点（中文）：动作 id 是 `组名.动作名`，因此按组前缀归类，
 * 不依赖 block 名与组名的对应关系。
 */
const CITY_ACTION_PREFIXES: readonly string[] = [
  "env",
  "sandbox",
  "workspaces",
  "usage",
  "agent",
  "image",
  "sound",
];

/** 判断某个动作 id 是否由 City 自有 block 提供。 */
function city_action_exists(action_id: string): boolean {
  const name = String(action_id || "").trim();
  if (!name) return false;
  return CITY_ACTION_PREFIXES.some((prefix) => name.startsWith(`${prefix}.`));
}
