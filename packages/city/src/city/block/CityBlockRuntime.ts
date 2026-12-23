/**
 * City 唯一 Block Registry 与生命周期运行时。
 *
 * 一个 City 中每个 Block ID 只有一个实例和一套 initialize/dispose 生命周期。
 * City 编译一次能力产物并以活视图形式交给 Agent；Agent 不缓存，也不参与拉取。
 * 具体调用由 Agent 在执行时注入调用环境，容器在调用点反查 Agent 身份。
 *
 * 关键点（中文）
 * - 不存在全局生命周期屏障：单个 Block 的初始化只影响它自己。
 * - 移除前由 Registry 等待已开始的 Action 和检查点处理器。
 */

import { create_block_town } from "@/block/core/BlockTown.js";
import type { Hono } from "hono";
import type { Agent, Group, Logger } from "@downcity/agent";
import { EMPTY_TOOL_HOOK_SET, SESSION_TYPE_WORK, read_session_call_context, session_call_context } from "@downcity/type";
import type { BlockSurface } from "@downcity/type";
import type { WorkspaceRuntime } from "@/workspace/index.js";
import type { AgentBlockRuntime } from "@/block/types/BlockExecutionRuntime.js";
import type {
  BlockActionResult,
  BlockCallSite,
  BlockConfigAction,
  BlockContext,
  BlockDefinition,
  BlockHostAction,
  BlockJsonValue,
  BlockLifecycleContext,
  BlockRuntimeHost,
  BlockSnapshot,
} from "@/block/index.js";
import { create_block_call, StepSnapshot } from "@/block/index.js";
import type { CityBlocks } from "@/city/types/CityBlock.js";
import type {
  CityBlockRecord,
  CityBlockRuntimeOptions,
} from "@/city/types/CityBlockRuntime.js";
import { BlockRegistry } from "@/block/core/BlockRegistry.js";
import { assert_readable } from "../../block/projects/BlockProjects.js";
import { CityBlockLifecycle } from "./CityBlockLifecycle.js";
import { create_view_actions } from "./CityViewActions.js";
import {
  create_block_context,
  freeze_block_config,
} from "@/block/core/BlockContext.js";
import { create_block_session_handle } from "@/city/block/BlockSessionBridge.js";
import { create_block_city_directory } from "./BlockCityBridge.js";
import { register_block_http_routes } from "@/block/core/BlockHttpRoutes.js";
import { CityExecutionProfiles } from "./CityExecutionProfiles.js";
import { assert_block_session_owner, create_block_session_host } from "./CityBlockSessionHost.js";
import { CityNotifications } from "./CityNotifications.js";
import { CityInteractionManagement } from "./CityInteractionManagement.js";
import { resolve_notification_targets } from "./CityNotificationSources.js";

/** City 唯一的 Block Runtime。 */
export class CityBlockRuntime implements BlockRuntimeHost {
  /** 唯一实例记录、取消与失败清理责任的持有者。 */
  private readonly lifecycle: CityBlockLifecycle;

  /** 所有 Agent 共享的唯一执行 Registry。 */
  private readonly registry = new BlockRegistry();
  /** Block 生命周期持有的可信执行配置注册表。 */
  private readonly execution_profiles = new CityExecutionProfiles();

  /** 新 Agent 加入时先装配专用执行配置，确保历史可精确恢复。 */
  attach_agent_execution_profiles(agent: Agent): void {
    this.execution_profiles.attach_agent(agent);
    this.notifications.attach_agent(agent);
  }

  /** 主体移除时释放通知观察，不触碰Session状态。 */
  detach_agent_notifications(agent: Agent): void {
    this.notifications.detach_agent(agent);
  }

  /** Workspace 集合事实改变时使通知目录失效。 */
  notification_targets_changed(): void { this.notifications.targets_changed(); }

  /** Group 集合装配只传事实，不持有通知规则。 */
  attach_group_notifications(group: Group): void { this.notifications.attach_group(group); }
  /** Group 离开 City 时释放观察。 */
  detach_group_notifications(group: Group): void { this.notifications.detach_group(group); }

  /** City 向应用提供的 Block 集合入口。 */
  readonly public_api: CityBlocks;

  /** 当前生效的能力产物；Block 集合变化时原子替换。 */
  private surface: BlockSurface = Object.freeze({ tools: {}, hooks: EMPTY_TOOL_HOOK_SET });

  /** 核心身份能力与最终请求验证；通道授权及持久化由 Messenger 持有。 */
  private readonly interaction_management: CityInteractionManagement;

  constructor(private readonly options: CityBlockRuntimeOptions) {
    this.interaction_management = new CityInteractionManagement( (agent_id) => options.runtime_access.get_agent(agent_id));
    this.lifecycle = new CityBlockLifecycle({
      runtime: options,
      registry: this.registry,
      create_context: (record, storage) => this.create_lifecycle_context(
        record.block_id, storage, record.logger, record.host_actions, record.config_actions, record.initialization_abort.signal,
      ),
      changed: () => this.publish_surface_change(),
      release_profiles: (block_id) => this.execution_profiles.release_block(block_id),
    });
    this.public_api = Object.freeze({
      guard_membership: () => this.lifecycle.guard_membership(),
      add: (input) => this.lifecycle.add(input),
      load_directory: async (directory) => {
        const adapter = options.host?.directory;
        if (!adapter) throw new Error("This City has no local Block directory adapter");
        await adapter.load_directory(directory);
      },
      reload: async (block_id) => {
        const adapter = options.host?.directory;
        if (!adapter) throw new Error("This City has no local Block directory adapter");
        await adapter.reload(block_id);
      },
      prepare: (inputs) => this.lifecycle.prepare(inputs),
      refresh: (input, expected) => this.lifecycle.refresh(input, expected),
      remove: async (block_id, expected) => await this.lifecycle.remove(block_id, expected),
      cancel_initialization: (block_id) => this.lifecycle.cancel_initialization(block_id),
      snapshots: () => this.lifecycle.snapshots(),
      get: (block_id) => this.require_block(block_id),
      scope: (input) => this.scope(input.agent_id, input.workspace_id),
      register_http_routes: (app, input) => {
        this.register_http_routes(app, input.agent_id, input.workspace_id);
      },
      invoke: async (block_id, action_id, input) =>
        await this.invoke_host_action(block_id, action_id, input),
      invoke_config: async (block_id, action_id, input) =>
        await this.invoke_config(block_id, action_id, input),
      settled: async () => await this.lifecycle.settlement,
    });
  }

  /**
   * 返回容器当前生效的能力产物。
   *
   * 关键点（中文）
   * - 返回的是同一个活对象；主体持有引用后不需要失效通知。
   * - 编译输入不含 Agent：调用上下文已携带 Agent 身份，容器在执行点反查。
   */
  surface_view(): BlockSurface {
    return this.surface;
  }

  /** 重新编译当前 Block 集合，并原子替换活视图。 */
  private recompile_surface(): void {
    this.surface = Object.freeze({
      tools: this.registry.tools(this),
      hooks: this.registry.hooks(this),
    });
    this.options.sources_changed?.();
  }
  /** 返回 City 当前持有的唯一 Block 实例。 */
  private require_block(block_id_input: string): BlockDefinition | null {
    const record = this.lifecycle.records.get(String(block_id_input || "").trim());
    return record?.state === "ready" && !record.staged ? record.block : null;
  }

  /** 关闭门禁与通知，同时同步取消已提交的初始化。 */
  begin_shutdown(): void {
    this.lifecycle.begin_shutdown();
    this.notifications.begin_shutdown();
  }

  /** 关闭 Registry 和实例；失败资源仍归 City 所有，可再次关闭重试。 */
  async dispose(): Promise<void> {
    this.begin_shutdown();
    await this.lifecycle.dispose();
  }

  /**
   * 重新编译当前 Block 集合，并原子替换活视图。
   *
   * 关键点（中文）：主体持有的是同一个活对象引用，替换内部值即对它可见，
   * 因此不需要失效通知。
   */
  private publish_surface_change(): void {
    this.surface = Object.freeze({
      tools: this.registry.tools(this),
      hooks: this.registry.hooks(this),
    });
    this.options.sources_changed?.();
  }

  /** 只在动作执行时检查，不影响提示词和配置读取。 */
  async check_action(block: string, action: string, site: BlockCallSite): Promise<void> {
    await this.options.check_action?.(block, action, site);
  }

  /**
   * 为一次 Block 调用创建动态上下文工厂。
   *
   * 关键点（中文）
   * - 每次调用都重新反查，不缓存 Workspace、Agent 或 BlockContext。
   * - Agent 身份从来源身份读取，容器在调用点反查自己的索引。
   */
  context_for(block_id: string, site: BlockCallSite): BlockContext {
    const record = this.lifecycle.records.get(block_id);
    if (record?.state === "disposing" || record?.state === "cleanup_failed") this.lifecycle.assert_ready(record);
    const agent_id = String(site.agent_id || "").trim();
    const agent = this.options.runtime_access.get_agent(agent_id);
    if (!agent) throw new Error(`Agent not found in City: ${agent_id}`);
    const workspace = site.workspace
      ? this.options.runtime_access.require_workspace(agent_id, site.workspace.id)
      : undefined;
    const block_storage = this.options.storage.open_scope([
      "blocks",
      block_id,
      "data",
      "agents",
      agent_id,
    ]);
    const call = create_block_call({
      ...(site.tool_call_id ? { tool_call_id: site.tool_call_id } : {}),
      ...(site.interactions ? { interactions: site.interactions } : {}),
      abort_signal: site.abort_signal ?? new AbortController().signal,
      label: `block:${block_id}`,
    });
    // 只向 Block 交付普通资源能力；来源身份由 Town 在执行时校验。
    const town = this.options.town ? create_block_town(this.options.town) : undefined;
    const directory = create_block_city_directory({ access: this.options.runtime_access, workspace, assert_execution_profile: (id, version) => this.execution_profiles.assert_owner(block_id, id, version) });
    // 只在内置 AI 实际选模时读取；带会话身份但运行时已卸载时，不能跳过会话的禁用或绑定。
    const resolve_ai_model = <P extends "image" | "asr" | "tts">(purpose: P) => {
      const session_id = site.session_id?.trim();
      if (!session_id) return agent.models.resolve(purpose);
      const session = agent.sessions.peek(session_id, site.session_type ?? SESSION_TYPE_WORK);
      if (!session) throw new Error("AI model selection requires an active session.");
      return session.models.resolve(purpose);
    };
    const city = Object.freeze({
      id: this.options.city_id, ...directory, ...(town ? { town } : {}), blocks: this.blocks_for(site),
      ...(block_id === "ai" ? { resolve_ai_model } : {}),
    });
    return create_block_context({
      city,
      agent: directory.agents.get(agent_id)!,
      ...(workspace ? { workspace: directory.workspaces.get(workspace.id)! } : {}),
      data_path: block_storage.root_path,
      data_root_path: this.options.storage.root_path,
      data_files: block_storage.files,
      ...(block_storage.records ? { data_records: block_storage.records } : {}),
      session: this.resolve_session_handle(agent, site),
      ...(site.turn_id ? { turn: Object.freeze({ id: site.turn_id, execution_id: site.execution_id, abort_signal: call.abort_signal }) } : {}),
      snapshot: this.resolve_snapshot(site, workspace, agent),
      call,
      config: freeze_block_config(this.options.host?.config?.(block_id).get() ?? {}),
      logger: agent.get_logger(),
      notifications: this.notifications.publisher({ source_kind: "block", block_id, agent_id }),
    });
  }

  /**
   * 由来源身份与 Agent 解析本次调用可见的 Session 句柄。
   *
   * 关键点（中文）：句柄只在 Session 已加载时提供；system 查询等入口可能携带
   * 尚未加载的 Session 标识，此时返回 undefined，不阻断调用。
   */
  private resolve_session_handle(
    agent: Agent,
    site: BlockCallSite,
  ): BlockContext["session"] {
    const session_id = String(site.session_id || "").trim();
    if (!session_id) return undefined;
    try {
      const runtime = agent.sessions.runtime(session_id, site.session_type ?? SESSION_TYPE_WORK);
      return create_block_session_handle(runtime);
    } catch {
      return undefined;
    }
  }

  /** 由来源身份组装本步冻结的事实。 */
  private resolve_snapshot(
    site: BlockCallSite,
    workspace: WorkspaceRuntime | undefined,
    agent: Agent,
  ): StepSnapshot {
    const session_id = String(site.session_id || "").trim();
    const turn_id = String(site.turn_id || "").trim();
    return new StepSnapshot({
      ...(session_id ? { session_id } : {}),
      ...(site.session_type ? session_call_context(read_session_call_context({ ...site, session_type: site.session_type, session_kind: site.session_kind ?? "work" })) : {}),
      ...(turn_id ? { turn_id } : {}),
      ...(workspace ? { project_root: workspace.path } : {}),
      workspace_env: site.workspace_env ?? workspace?.get_env() ?? {},
      agent_systems: site.agent_instructions ?? agent.get_instructions(),
    });
  }

  /** 为指定来源构造 Block 之间的调用面。 */
  blocks_for(site: BlockCallSite): BlockContext["city"]["blocks"] {
    const registry = this.registry;
    const host = this;
    return Object.freeze({
      get: (block_id: string) => registry.get(block_id),
      snapshots: () => registry.snapshots(),
      run_action: async (input) => await registry.run_action({
        host,
        site,
        block: input.block,
        action: input.action,
        ...(input.payload === undefined ? {} : { payload: input.payload }),
      }),
      pipeline: async <TValue extends BlockJsonValue>(point_name: string, value: TValue) =>
        await registry.pipeline(host, site, point_name, value),
      effect: async <TValue extends BlockJsonValue>(point_name: string, value: TValue) =>
        await registry.effect(host, site, point_name, value),
    });
  }

  /** 读取指定 block 定义。 */
  get_block(block_id: string): BlockDefinition | null {
    return this.registry.get(block_id);
  }

  /** 列出当前全部 block 快照。 */
  snapshots(): BlockSnapshot[] {
    return this.registry.snapshots();
  }

  /** 让常规 Block 就绪屏障也等待持久目录恢复。 */
  track_restore(ready: Promise<void>): void { this.lifecycle.track(ready); }

  /** 程序通过调用期身份借用同一目录和动作管线，不能绕过宿主的可用性检查。 */
  async run_program_action(input: Parameters<CityBlockRuntime["run_action"]>[0], check_read?: () => void): Promise<BlockActionResult<BlockJsonValue>> {
    // 在首次异步等待前绑定实例；同名重装不能接管已经解析并授权的动作。
    const selected = this.require_block(input.block);
    return await this.with_record_execution(input.block, async record => {
      if (record.block !== selected) throw new Error("block_instance_changed");
      const available = await this.registry.availability(this, input.site, input.block);
      if (!available.available || this.require_block(input.block) !== record.block) {
        return { success: false, error: available.reasons.join("; ") || "Block unavailable" };
      }
      if (check_read) {
        check_read();
        input.site.abort_signal?.throwIfAborted();
        assert_readable(record.block, input.action);
      }
      return await this.run_action(input);
    });
  }

  /** 执行一次 block action。 */
  async run_action(input: {
    block: string;
    action: string;
    payload?: BlockJsonValue;
    site: BlockCallSite;
  }): Promise<BlockActionResult<BlockJsonValue>> {
    return await this.registry.run_action({
      host: this,
      site: input.site,
      block: input.block,
      action: input.action,
      ...(input.payload === undefined ? {} : { payload: input.payload }),
    });
  }

  /** 在指定来源身份下运行一个 pipeline 点。 */
  async pipeline<TValue extends BlockJsonValue>(
    point_name: string,
    value: TValue,
    site: BlockCallSite,
  ): Promise<TValue> {
    return await this.registry.pipeline(this, site, point_name, value);
  }

  /** 在指定来源身份下运行一个 effect 点。 */
  async effect<TValue extends BlockJsonValue>(
    point_name: string,
    value: TValue,
    site: BlockCallSite,
  ): Promise<void> {
    await this.registry.effect(this, site, point_name, value);
  }

  /** 返回一个 Agent/Workspace 的直接 Block 执行面。 */
  private scope(agent_id_input: string, workspace_id_input: string): AgentBlockRuntime {
    const agent_id = normalize_id(agent_id_input, "agent_id");
    const agent = this.options.runtime_access.get_agent(agent_id);
    if (!agent) throw new Error(`Agent not found in City: ${agent_id}`);
    const workspace = this.options.runtime_access.require_workspace(agent_id, workspace_id_input);
    return this.registry.blocks_for(this, {
      agent_id: agent.id,
      workspace,
      workspace_env: workspace.get_env(),
      agent_instructions: agent.get_instructions(),
    });
  }

  /** 注册当前 Agent/Workspace 下全部 Block HTTP 路由。 */
  private register_http_routes(
    app: Hono,
    agent_id_input: string,
    workspace_id_input: string,
  ): void {
    const agent_id = normalize_id(agent_id_input, "agent_id");
    const agent = this.options.runtime_access.get_agent(agent_id);
    if (!agent) throw new Error(`Agent not found in City: ${agent_id}`);
    const workspace = this.options.runtime_access.require_workspace(agent_id, workspace_id_input);
    const host = this;
    const site: BlockCallSite = {
      agent_id: agent.id,
      workspace,
      workspace_env: workspace.get_env(),
      agent_instructions: agent.get_instructions(),
    };
    register_block_http_routes({
      app,
      get_context: (block_id) => host.context_for(block_id, site),
      blocks: this.registry.snapshots()
        .map((snapshot) => this.registry.get(snapshot.name))
        .filter((block): block is BlockDefinition => block !== null),
    });
  }

  /** 等待并返回指定的 City Block 记录。 */
  private async require_ready_record(block_id_input: string): Promise<CityBlockRecord> {
    const block_id = normalize_id(block_id_input, "block_id");
    const record = this.lifecycle.records.get(block_id);
    if (!record) {
      const failed = this.lifecycle.failed_snapshots.get(block_id);
      if (failed) {
        throw new Error(`Block is unavailable in City: ${block_id}: ${failed.last_error || "initialization failed"}`);
      }
      throw new Error(`Block is not registered in City: ${block_id}`);
    }
    await record.ready;
    this.lifecycle.assert_ready(record);
    return record;
  }

  /** 调用 Block 注册的宿主管理 action。 */
  private async invoke_host_action(
    block_id_input: string,
    action_id_input: string,
    input?: BlockJsonValue,
  ): Promise<BlockJsonValue> {
    const block_id = normalize_id(block_id_input, "block_id");
    const action_id = normalize_id(action_id_input, "action_id");
    return await this.with_record_execution(block_id, async (record) => {
      const action = record.host_actions.get(action_id);
      if (!action) throw new Error(`Block host action not found: ${block_id}/${action_id}`);
      return normalize_json_value(await action.run(input), `${block_id}/${action_id} result`);
    });
  }

  /** 调用 Block 的唯一 Config action。 */
  private async invoke_config(
    block_id_input: string,
    action_id_input: string,
    input?: BlockJsonValue,
  ): Promise<BlockJsonValue> {
    const block_id = normalize_id(block_id_input, "block_id");
    const action_id = normalize_id(action_id_input, "action_id");
    return await this.with_record_execution(block_id, async (record) => {
      const action = record.config_actions.get(action_id);
      if (!action) throw new Error(`Block config action not found: ${block_id}/${action_id}`);
      return normalize_json_value(
        await action.run(input, { config: record.lifecycle_context.config }),
        `${block_id}/${action_id} result`,
      );
    });
  }

  /** 在 Block 仍属于 City 时持有一次宿主管理调用。 */
  private async with_record_execution<TResult>(
    block_id: string,
    operation: (record: CityBlockRecord) => Promise<TResult>,
  ): Promise<TResult> {
    const record = await this.require_ready_record(block_id);
    this.assert_active();
    if (this.lifecycle.records.get(block_id) !== record) {
      throw new Error(`Block is not registered in City: ${block_id}`);
    }
    this.lifecycle.assert_ready(record);
    record.active_host_calls += 1;
    try {
      return await operation(record);
    } finally {
      record.active_host_calls = Math.max(0, record.active_host_calls - 1);
      if (record.active_host_calls === 0) {
        record.resolve_host_calls_idle?.();
        delete record.resolve_host_calls_idle;
        delete record.host_calls_idle;
      }
    }
  }

  /** 通知发布只在这里选路，具体未读状态由 Notification Block 拥有。 */
  private readonly notifications = new CityNotifications();

  /** 关闭期间拒绝新调用，失败清理记录也不会重新获得执行资格。 */
  private assert_active(): void { this.lifecycle.assert_active(); }

  /** 创建 initialize/dispose 共享的稳定 City 级上下文。 */
  private create_lifecycle_context(
    block_id: string,
    storage: BlockLifecycleContext["storage"],
    logger: Logger,
    host_actions: Map<string, BlockHostAction>,
    config_actions: Map<string, BlockConfigAction>,
    abort_signal: AbortSignal,
  ): BlockLifecycleContext {
    const notifications = this.notifications.publisher({ source_kind: "block", block_id });
    const hosted_config = this.options.host?.config?.(block_id);
    const config = hosted_config ?? {
      path: "",
      get: () => ({}),
      set: async () => {
        throw new Error("City does not provide Block config storage");
      },
    };
    // 生命周期上下文可能被 Block 长期持有；每次读取都解析当前绑定。
    const options = this.options;
    return Object.freeze({
      get town() { return options.town ? create_block_town(options.town) : undefined; },
      block: Object.freeze({
        id: block_id,
        background: async <TResult>(operation: () => Promise<TResult>) => await this.with_record_execution(block_id, async () => await operation()),
        action: (action: BlockHostAction) =>
          register_host_action(block_id, host_actions, config_actions, action, "host"),
        config_action: (action: BlockConfigAction) =>
          register_host_action(block_id, config_actions, host_actions, action, "config"),
      }),
      config,
      storage,
      abort_signal,
      data_root_path: this.options.storage.root_path,
      logger,
      notifications,
      system: Object.freeze({
        read_local_user: async () => options.user.read(),
        update_local_user: async (input) => {
          if (block_id !== "memory") throw new Error("Local user updates are Memory management-only");
          return options.user.update(input.display_name.trim());
        },
        ...create_block_session_host(block_id, this.options.runtime_access, this.execution_profiles),
        ...(block_id === "ui" ? {
          view_actions: create_view_actions(options, this, (site, name) => this.registry.availability(this, site, name)),
        } : {}),
        register_interaction_management: (authority) => {
          if (block_id !== "messenger") throw new Error("Interaction management is Messenger-only");
          const release = this.interaction_management.register(authority);
          abort_signal.addEventListener("abort", release, { once: true });
          return () => { abort_signal.removeEventListener("abort", release); release(); };
        },
        create_interaction_actor: async (input) => {
          if (block_id !== "messenger") throw new Error("Connector actor capability is Messenger-only");
          return await this.interaction_management.host().create_interaction_actor(input);
        },
        interaction_management_snapshot: async () => {
          if (block_id !== "messenger") throw new Error("Interaction management is Messenger-only");
          return await this.interaction_management.snapshot();
        },
        present_agent_interaction: async (input) => {
          if (block_id !== "messenger") throw new Error("Interaction presentation is Messenger-only");
          return await this.interaction_management.host().present_agent_interaction(input);
        },
        register_notification_receiver: (receiver) => this.notifications.register(receiver, this.options.runtime_access.list_agents(), this.options.runtime_access.list_groups()),
        resolve_notification_targets: async (targets) => await resolve_notification_targets(targets, this.options.runtime_access.list_agents(), this.options.runtime_access.list_groups(), this.options.runtime_access.list_notification_workspace_ids()),
        subscribe_agent_interactions: ({ agent_id, listener }) => {
          const agent = this.options.runtime_access.get_agent(agent_id);
          if (!agent) throw new Error(`Agent not found in City: ${agent_id}`);
          return agent.interactions.subscribe(change => listener(JSON.parse(JSON.stringify(change))));
        },
        list_agent_interactions: async ({ agent_id }) => {
          const agent = this.options.runtime_access.get_agent(agent_id);
          if (!agent) throw new Error(`Agent not found: ${agent_id}`);
          return await agent.interactions.list() as unknown as BlockJsonValue;
        },
        respond_agent_interaction: async (input) => {
          if (block_id === "messenger") return await this.interaction_management.respond(input) as BlockJsonValue;
          const agent = this.options.runtime_access.get_agent(input.agent_id);
          if (!agent) throw new Error(`Agent not found: ${input.agent_id}`);
          return await agent.interactions.respond({ reference: input.reference, response: input.response }) as unknown as BlockJsonValue;
        },
        list_agents: async () => this.options.runtime_access.list_agents().map((agent) => ({
          agent_id: agent.id,
          name: agent.name,
          ...(agent.role?.length ? { role: [...agent.role] } : {}),
        })),
        list_workspaces: async () => this.options.runtime_access.list_workspaces().map((workspace) => ({
          workspace_id: workspace.id,
          name: workspace.name ?? workspace.id,
          workspace_path: workspace.path,
        })),
        invoke_agent_block: async (input) => {
          const agent = this.options.runtime_access.get_agent(input.agent_id);
          if (!agent) throw new Error(`Agent not found in City: ${input.agent_id}`);
          const workspace = input.workspace_id
            ? await this.options.runtime_access.enter_workspace(input.agent_id, input.workspace_id)
            : undefined;
          const blocks = this.registry.blocks_for(this, {
            agent_id: agent.id,
            ...(workspace ? { workspace } : {}),
            workspace_env: workspace?.get_env() ?? {},
            agent_instructions: agent.get_instructions(),
          });
          return await blocks.run_action({
            block: input.block_id,
            action: input.action_id,
            ...(input.input !== undefined ? { payload: input.input } : {}),
          }) as unknown as BlockJsonValue;
        },
        prompt_agent_session: async (input) => {
          const workspace = input.workspace_id
            ? await this.options.runtime_access.enter_workspace(input.agent_id, input.workspace_id)
            : undefined;
          const agent = this.options.runtime_access.get_agent(input.agent_id);
          if (!agent) throw new Error(`Agent not found in City: ${input.agent_id}`);
          await assert_block_session_owner(block_id, agent, this.execution_profiles, input.session_id, input.type);
          await agent.sessions.get(input.session_id, input.type, { workspace });
          const session = agent.sessions.runtime(input.session_id, input.type);
          const turn = await session.prompt({
            actor: input.actor,
            query: input.query,
            ...(input.request_id ? { request_id: input.request_id } : {}),
          });
          return Object.freeze({
            session_id: input.session_id,
            turn_id: turn.id,
            finished: turn.finished.then((result) => ({
              turn_id: turn.id,
              text: String(result.text || ""),
              success: result.success === true,
              ...(result.error ? { error: String(result.error) } : {}),
            })),
            subscribe: (subscriber) => session.subscribe((mutation) =>
              subscriber(mutation as unknown as import("@/block/index.js").BlockSessionMutation)),
            stop: async () => {
              await session.stop();
            },
          });
        },
        append_agent_session_message: async (input) => {
          const workspace = input.workspace_id
            ? await this.options.runtime_access.enter_workspace(input.agent_id, input.workspace_id)
            : undefined;
          const agent = this.options.runtime_access.get_agent(input.agent_id);
          if (!agent) throw new Error(`Agent not found in City: ${input.agent_id}`);
          await assert_block_session_owner(block_id, agent, this.execution_profiles, input.session_id, input.type);
          await agent.sessions.get(input.session_id, input.type, { workspace });
          await agent.sessions.runtime(
            input.session_id,
            input.type,
          ).append_agent_message({ text: input.text });
        },
        get_agent_session_workspace: async (input) => {
          const agent = this.options.runtime_access.get_agent(input.agent_id);
          if (!agent) throw new Error(`Agent not found in City: ${input.agent_id}`);
          const session = await agent.sessions.get(input.session_id, input.type);
          const workspace = session.get("workspace");
          return workspace ? {
            workspace_id: workspace.id,
            name: workspace.name ?? workspace.id,
            workspace_path: workspace.path,
          } : undefined;
        },
        open_external: async ({ url }) => {
          if (!this.options.host?.open_external) throw new Error("City does not provide open_external");
          await this.options.host.open_external(url);
        },
        show_item_in_folder: async ({ path }) => {
          if (!this.options.host?.show_item_in_folder) {
            throw new Error("City does not provide show_item_in_folder");
          }
          await this.options.host.show_item_in_folder(path);
        },
        write_clipboard_text: async ({ text }) => {
          if (!this.options.host?.write_clipboard_text) {
            throw new Error("City does not provide write_clipboard_text");
          }
          await this.options.host.write_clipboard_text(text);
        },
      }),
    });
  }
}

/** 注册宿主 action，并保证两个 surface 之间 ID 唯一。 */
function register_host_action<TAction extends BlockHostAction | BlockConfigAction>(
  block_id: string,
  target: Map<string, TAction>,
  other: Map<string, BlockHostAction | BlockConfigAction>,
  action: TAction,
  surface: "host" | "config",
): void {
  const action_id = normalize_id(action.id, "action.id");
  if (target.has(action_id) || other.has(action_id)) {
    throw new Error(`Block ${surface} action is already registered: ${block_id}/${action_id}`);
  }
  target.set(action_id, { ...action, id: action_id });
}

/** 拒绝宿主 action 边界中的非 JSON 返回值。 */
function normalize_json_value(value: BlockJsonValue, label: string): BlockJsonValue {
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) throw new Error(`${label} is not JSON-serializable`);
    return JSON.parse(serialized) as BlockJsonValue;
  } catch (error) {
    throw new Error(`${label} is not JSON-serializable`, { cause: error });
  }
}

/** 规范化稳定 ID。 */
function normalize_id(value: string | undefined, label: string): string {
  const id = String(value || "").trim();
  if (!id) throw new Error(`${label} is required`);
  return id;
}
