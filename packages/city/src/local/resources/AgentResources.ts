/** Agent 配置用例；身份、模型与用户审批策略由 Agent 持有，删除交给独立编排。 */
import type { Agent } from "@downcity/agent";
import { get_agent_main_workspace_id } from "../runtime/AgentMainWorkspace.js";
import { agent_models, project_models } from '../repositories/AgentModels.js';
import { change_model_override, type ModelChange, type ModelSetConfig } from '@downcity/type';
import { avatar } from "@downcity/icons/avatar";
import { same_model, normalize_agent_role, is_model_reference, read_context_window, type ContextWindowPolicy } from "@downcity/type";
import { create_agent_id } from "../repositories/AgentRepository.js";
import { assert_session_storage_ready } from "./SessionStorageReadiness.js";
import { AgentDeletion } from "./AgentDeletion.js";
import type { LocalAgentConfig } from "../types/LocalConfig.js";
import type { ResourceDependencies } from "./types.js";
import { assert_resource_revision, resource_revision } from "./ResourceCoordinator.js";
import { require_agent_id, require_resource_value, ResourceError } from "./ResourceError.js";
import type { AgentApprovalMode, ModelReference, JsonObject } from "@downcity/type";

/** CLI、TUI 与 Desktop 共用的 Agent 业务实现。 */
export class AgentResources {
  /** 独立删除用例，CLI 与 Desktop 共享相同预检和操作事实。 */
  readonly deletion: AgentDeletion;

  constructor(
    private readonly dependencies: ResourceDependencies,
    private readonly attached?: (agent: Agent) => void,
    private readonly detached?: (agent_id: string) => void,
  ) {
    this.deletion = new AgentDeletion(dependencies);
  }

  /** 启动、创建、重新装配与导入共用注册路径。未成功交给 City 的实例由这里释放。 */
  private async register(config: LocalAgentConfig): Promise<Agent> {
    const host = this.dependencies.host;
    if (!host) throw new ResourceError("capability_missing", "Agent host unavailable", 5);
    const agent = await host.create_agent(config);
    try {
      host.city.agents.add(agent);
    } catch (error) {
      try { await agent.dispose(); }
      catch (failure) { throw new AggregateError([error, failure], "Agent registration rollback failed"); }
      throw error;
    }
    this.attached?.(agent);
    return agent;
  }

  /** 查询本机登记，不加载 Agent 或读取会话。 */
  async exists(id: string): Promise<boolean> {
    return Boolean(this.dependencies.agents.get_summary(id));
  }

  /** 独立进程退出时由 City 整体释放；可重试的启动只回滚本轮装配的实例和私有目录。 */
  async load_registered(
    defer?: (release: () => Promise<void>) => void,
    assert_active?: () => void,
  ): Promise<Agent[]> {
    const { host, agents, coordinator } = this.dependencies;
    if (!host) throw new ResourceError("capability_missing", "Agent host unavailable", 5);
    const loaded: Agent[] = [];
    for (const config of agents.list()) {
      const id = config.agent_id;
      if (config.data_missing || coordinator.blocked_agents.has(id)) continue;
      assert_active?.();
      const workspace_id = get_agent_main_workspace_id(id);
      if (defer && !host.city.workspaces.get(workspace_id)) {
        defer(async () => { await host.city.workspaces.remove(workspace_id); });
      }
      const agent = await this.register(config);
      defer?.(async () => {
        if (host.city.agents.get(id) !== agent) return;
        this.detached?.(id);
        await host.city.agents.remove(id);
      });
      loaded.push(agent);
    }
    return loaded;
  }

  /** 按登记顺序读取身份和模型摘要，列表不加载指令或传输完整执行配置。 */
  async catalog() {
    return Promise.all((await this.dependencies.agents.list_summaries()).map(config => this.summary(config)));
  }

  /** 目录和写入回执共用同一份资料投影，头像仅返回版本化的文件位置。 */
  private async summary(config: Omit<LocalAgentConfig, 'instruction'>) {
    const avatar_file = config.data_missing ? undefined : await this.dependencies.agents.get_avatar_file(config.agent_id);
    return {
      ...(avatar_file ? { avatar_file } : {}),
      ...this.identity(config), version: config.version,
      role: config.role?.length ? [...config.role] : undefined,
      reasoning_effort: typeof config.execution?.reasoning_effort === 'string' ? config.execution.reasoning_effort.trim() || undefined : undefined,
      ...(config.data_missing ? { data_missing: true as const } : {}),
    };
  }

  /** 与配置更新、删除共享写队列，只有内置生成器可以写 SVG。 */
  async set_avatar(agent_id: string, input: Record<string, unknown>) {
    require_agent_id(agent_id);
    const { coordinator, agents, host } = this.dependencies;
    return coordinator.mutate(async () => {
      await this.deletion.store.assert_reusable(agent_id);
      coordinator.assert_available(agent_id);
      const config = this.require_registered(agent_id);
      if (config.data_missing) throw new ResourceError('resource_not_found', 'Agent data unavailable', 3);
      if (input.action === 'remove') agents.remove_avatar(agent_id);
      else if (input.action === 'generate') agents.set_generated_avatar(agent_id, avatar.to_svg(avatar.generate()));
      else {
        const { content } = input;
        require_resource_value(input.action === 'upload' && typeof content === 'string' && content.length <= 2796204, 'Expected a PNG, JPEG or WebP up to 2 MiB');
        const bytes = Buffer.from(content as string, 'base64');
        require_resource_value(bytes.length <= 2 * 1024 * 1024 && bytes.toString('base64') === content, 'Invalid avatar data');
        agents.set_avatar_bytes(agent_id, bytes);
      }
      host?.invalidate({ kind: 'agent', id: agent_id, operation: 'updated' });
      return this.summary(config);
    });
  }

  /** 本机编辑使用同一次读取的定义和版本；模型绑定取自当前执行实例。 */
  async definition(agent_id: string) {
    require_agent_id(agent_id);
    const config = this.require_registered(agent_id);
    return {
      ...this.identity(config), revision: resource_revision(config), instruction: config.instruction,
      binding_id: this.dependencies.host?.city.agents.get(agent_id)?.model?.binding_id,
    };
  }

  private identity(config: Omit<LocalAgentConfig, 'instruction'>) {
    return {
      agent_id: config.agent_id, name: config.name, role: config.role, description: config.description,
      approval_mode: config.approval_mode ?? 'ask', model: read_model_reference(config.execution?.model),
      reasoning_effort: typeof config.execution?.reasoning_effort === 'string' ? config.execution.reasoning_effort : undefined,
    };
  }

  /** 登记与运行实例的并集，运行状态只从当前宿主取得。 */
  list(input: Record<string, unknown> = {}) {
    require_resource_value(!(input.loaded && input.unloaded), "loaded and unloaded are mutually exclusive");
    const { agents, host } = this.dependencies;
    if ((input.loaded || input.unloaded) && !host) throw new ResourceError("host_offline", "Runtime filtering requires a connected City host", 5);
    const configs = agents.list();
    const query = String(input.query ?? "").toLowerCase();
    const items = configs.map(config => this.project(config.agent_id, config)).filter((item) =>
      (!query || `${item.agent_id}\n${item.name}\n${item.role?.join(" ") ?? ""}\n${item.description}`.toLowerCase().includes(query)) &&
      (!input.loaded || item.runtime_state === "loaded") && (!input.unloaded || item.runtime_state === "unloaded"));
    return { items, total: items.length };
  }

  /** 详情默认不公开主体指令或任何环境配置。 */
  async get(agent_id: string, include_instruction = false) {
    require_agent_id(agent_id);
    const config = this.dependencies.agents.get(agent_id);
    if (!config) throw new ResourceError("resource_not_found", `Agent not found: ${agent_id}`, 3);
    return { agent: { ...this.project(agent_id, config ?? undefined), ...(include_instruction ? { instruction: config?.instruction ?? null } : {}), references: await this.dependencies.agent_references(agent_id) } };
  }

  /** 新建纯身份配置；不 mkdir 项目、不初始化 skills、不绑定 Workspace。 */
  async create(input: Record<string, unknown>) {
    require_resource_value(typeof input.name === "string" && input.name.trim(), "name is required");
    const agent_id = input.id === undefined ? create_agent_id(input.name) : input.id;
    require_agent_id(agent_id);
    return await this.dependencies.coordinator.mutate(async () => {
      await this.deletion.store.assert_reusable(agent_id);
      if (this.dependencies.coordinator.blocked_agents.has(agent_id)) throw new ResourceError("resource_busy", "Agent ID has an incomplete runtime application or deletion; recover it before reuse", 4);
      if (this.dependencies.agents.get(agent_id) || this.dependencies.host?.city.agents.get(agent_id)) throw new ResourceError("dependency_conflict", `Agent already exists: ${agent_id}`, 4);
      const references = await this.dependencies.agent_references(agent_id);
      if (references.length) throw new ResourceError("dependency_conflict", "Agent ID has unresolved references", 4, false, { references });
      const model_id = optional_model(input.model);
      const definition_id = optional_text(input.definition_id);
      const reasoning_effort = optional_text(input.reasoning_effort);
      if (definition_id && !this.dependencies.block_sources?.catalog.agents.has(definition_id)) throw new ResourceError("definition_unavailable", "The selected Agent definition is unavailable", 2);
      const model = await this.resolve_selected_model(model_id, input.binding_id);
      const config = this.dependencies.agents.create({ agent_id, approval_mode: optional_approval_mode(input.approval_mode) ?? "ask", name: input.name as string, role: optional_role(input.role), description: optional_text(input.description) ?? "", instruction: optional_text(input.instruction) ?? "", ...((model_id || definition_id || reasoning_effort) ? { execution: { ...(model?.model_reference ? { model: { ...model.model_reference }, ...(model.binding_id ? { binding_id: model.binding_id } : {}) } : {}), ...(definition_id ? { definition_id } : {}), ...(reasoning_effort ? { reasoning_effort } : {}) } as JsonObject } : {}) });
      this.dependencies.host?.invalidate({ kind: "agent", id: agent_id, operation: "created", revision: resource_revision(config) });
      try {
        if (this.dependencies.host) await this.register(config);
      } catch (error) { this.application_failed(config, error); }
      return this.saved_result(config, true);
    });
  }

  /** 在写队列中读取最新 Agent，只替换指定用途并返回本层选择。 */
  async change_model(agent_id: string, change: ModelChange): Promise<ModelSetConfig> {
    require_agent_id(agent_id);
    const { coordinator, agents, host } = this.dependencies;
    return coordinator.mutate(async () => {
      coordinator.assert_available(agent_id);
      await this.deletion.store.assert_reusable(agent_id);
      const current = this.require_registered(agent_id);
      const models = change_model_override(agent_models(current.execution), change);
      const execution = project_models(current.execution ?? {}, models);
      const next = { ...current, execution };
      const config = resource_revision(next) === resource_revision(current) ? current : agents.save(next);
      try { host?.city.agents.get(agent_id)?.reconfigure({ models }); }
      catch (error) { this.application_failed(config, error); }
      if (config !== current) host?.invalidate({ kind: 'agent', id: agent_id, operation: 'updated', revision: resource_revision(config) });
      return models;
    });
  }

  /** 只修改 Agent 的会话默认值，离线目录不应阻止窗口调整或改变原模型绑定。 */
  async set_context_window(agent_id: string, value: ContextWindowPolicy | null, check_session?: () => Promise<void>): Promise<void> {
    require_agent_id(agent_id);
    require_resource_value(value !== undefined, "context_window is required");
    const policy = read_context_window(value ?? undefined);
    const { coordinator, agents, host } = this.dependencies;
    await coordinator.mutate(async () => {
      await check_session?.();
      coordinator.assert_available(agent_id);
      await this.deletion.store.assert_reusable(agent_id);
      const current = this.require_registered(agent_id);
      const execution = { ...current.execution };
      if (policy === undefined) delete execution.context_window;
      else execution.context_window = policy;
      const changed = current.execution?.context_window !== policy;
      const config = changed ? agents.save({ ...current, execution }) : current;
      try { host?.city.agents.get(agent_id)?.set({ context_window: value }); }
      catch (error) { this.application_failed(config, error); }
      if (changed) host?.invalidate({ kind: "agent", id: agent_id, operation: "updated", revision: resource_revision(config) });
    });
  }

  /** 保存前解析模型；同值重试仍应用运行配置，历史 Session 快照不批量改写。 */
  async update(agent_id: string, input: Record<string, unknown>) {
    require_agent_id(agent_id);
    require_resource_value(["name", "role", "description", "model", "instruction", "unset_model", "approval_mode", "reasoning_effort"].some((key) => input[key] !== undefined && input[key] !== false), "At least one Agent configuration field is required");
    require_resource_value(!(input.model !== undefined && input.unset_model), "model and unset_model are mutually exclusive");
    return await this.dependencies.coordinator.mutate(async () => {
      await this.deletion.store.assert_reusable(agent_id);
      const current = this.require_registered(agent_id);
      assert_resource_revision(current, optional_text(input.if_revision));
      const name = optional_text(input.name);
      if (name !== undefined) require_resource_value(name.trim(), "name must not be empty");
      const changing_chat = input.model !== undefined || !!input.unset_model;
      const changing_selection = changing_chat || input.reasoning_effort !== undefined;
      let execution = { ...current.execution };
      const selected_model_id = input.model !== undefined ? optional_model(input.model) : undefined;
      if (changing_chat) {
        const models = agent_models(execution);
        delete models.chat;
        execution = project_models(execution, models);
        delete execution.model_id;
        delete execution.binding_id;
      }
      if (input.reasoning_effort !== undefined) {
        const effort = optional_text(input.reasoning_effort)!;
        if (effort) execution.reasoning_effort = effort;
        else delete execution.reasoning_effort;
      }
      const next = { ...current, ...(input.approval_mode !== undefined ? { approval_mode: optional_approval_mode(input.approval_mode) } : {}), ...(name !== undefined ? { name: name.trim() } : {}), ...(input.role !== undefined ? { role: optional_role(input.role) } : {}), ...(input.description !== undefined ? { description: optional_text(input.description)! } : {}), ...(input.instruction !== undefined ? { instruction: optional_text(input.instruction)! } : {}), execution };

      const saved_model = read_model_reference(execution.model);
      // 修改资料不触发目录访问，也不替换当前的延迟客户端。
      const model = !changing_selection ? undefined : input.model !== undefined
        ? await this.resolve_selected_model(selected_model_id, input.binding_id)
        : await this.dependencies.host?.resolve_model(saved_model, next);
      if (input.model !== undefined) {
        if (!model?.model_reference) throw new ResourceError("validation_error", "Selected model has no Downtown reference", 2);
        execution.model = { ...model.model_reference } as JsonObject;
        if (model.binding_id) execution.binding_id = model.binding_id;
      }
      const changed = resource_revision(next) !== resource_revision(current);
      const config = changed ? this.dependencies.agents.save(next) : current;
      if (changed) this.dependencies.host?.invalidate({ kind: "agent", id: agent_id, operation: "updated", revision: resource_revision(config) });
      try {
        const host = this.dependencies.host;
        if (host) {
          const agent = host.city.agents.get(agent_id);
          if (agent) agent.reconfigure({ approval_mode: config.approval_mode ?? "ask", name: config.name, role: config.role ?? [], description: config.description, instruction: config.instruction, ...(changing_selection ? { models: agent_models(config.execution), model } : {}) });
          else await this.register(config);
          this.dependencies.coordinator.blocked_agents.delete(agent_id);
        }
      } catch (error) { this.application_failed(config, error); }
      return this.saved_result(config, changed);
    });
  }

  /** 显式模型选择捕获实际来源；离线由持有 root 租约的 CLI 注入同一目录解析。 */
  private async resolve_selected_model(model_id: ModelReference | undefined, binding_id: unknown) {
    if (!model_id) return undefined;
    const { host, resolve_model } = this.dependencies;
    const model = host ? await host.resolve_model(model_id) : await resolve_model?.(model_id);
    if ((host || binding_id !== undefined) && (!model || model.id !== model_id.id || !same_model(model.model_reference, model_id)
      || (binding_id !== undefined && model.binding_id !== binding_id))) {
      throw new ResourceError('dependency_conflict', 'Model account changed', 4);
    }
    return model;
  }

  /** 仅返回待确认目录的公开身份，不传输路径、指令或配置。 */
  async import_candidates() {
    return this.dependencies.agents.list_import_candidates();
  }

  /** 仅设置导入入口使用：登记已确认的现有目录，再按登记装配运行实例。 */
  async import_existing(agent_ids: readonly string[]): Promise<void> {
    const { agents, coordinator, host } = this.dependencies;
    require_resource_value(Array.isArray(agent_ids) && agent_ids.length > 0, 'Expected Agent IDs');
    const ids = [...new Set(agent_ids)];
    for (const id of ids) require_agent_id(id);
    await coordinator.mutate(async () => {
      const registered = new Set(agents.registered_ids());
      for (const id of ids) {
        require_resource_value(!registered.has(id), 'Agent already registered');
        await this.deletion.store.assert_reusable(id);
      }
      await assert_session_storage_ready(this.dependencies.root_path, [...agents.registered_ids(), ...ids]);
      agents.import_existing(ids);
      const errors: unknown[] = [];
      for (const id of ids) {
        try { if (host) await this.register(agents.get(id)!); }
        catch (error) { errors.push(error); }
        finally { host?.invalidate({ kind: "agent", id, operation: "created" }); }
      }
      await host?.sync_groups?.();
      if (errors.length) throw new AggregateError(errors, "Agent registration saved, but runtime loading failed");
    });
  }

  /** 永久删除的事务与恢复语义由独立用例持有。 */
  async delete(agent_id: string, if_revision?: string, operation_id?: string, if_incarnation?: string) {
    return await this.deletion.execute(agent_id, if_revision, operation_id, if_incarnation);
  }

  private project(agent_id: string, config?: LocalAgentConfig) {
    const runtime = config && !config.data_missing ? this.dependencies.host?.city.agents.get(agent_id) : undefined;
    const runtime_state: "loaded" | "unloaded" | "unknown" = this.dependencies.host ? runtime ? "loaded" : "unloaded" : "unknown";
    const role = config ? config.role : runtime?.role;
    return { agent_id, approval_mode: config?.approval_mode ?? runtime?.approval_mode ?? "ask", name: config?.name ?? runtime?.name ?? agent_id, ...(role ? { role } : {}), description: config?.description ?? runtime?.description ?? "", version: config?.version ?? null, model: read_model_reference(config?.execution?.model) ?? null, definition_id: typeof config?.execution?.definition_id === "string" ? config.execution.definition_id : null, registered: !!config, ...(config?.data_missing ? { data_missing: true } : {}), runtime_state, revision: config ? resource_revision(config) : null, created_at: config?.created_at ?? null, updated_at: config?.updated_at ?? null };
  }

  private require_registered(agent_id: string): LocalAgentConfig {
    const config = this.dependencies.agents.get(agent_id);
    if (!config) throw new ResourceError(this.dependencies.host?.city.agents.get(agent_id) ? "dependency_conflict" : "resource_not_found", `Agent is not registered in this root: ${agent_id}`, this.dependencies.host?.city.agents.get(agent_id) ? 4 : 3);
    return config;
  }

  /** 回执作用域为 Agent；模型在下一 Turn 捕获，审批在下一请求读取，指令快照独立。 */
  private async saved_result(config: LocalAgentConfig, changed: boolean) {
    const revision = resource_revision(config);
    return { summary: await this.summary(config), agent: this.project(config.agent_id, config), changed, saved_revision: revision, applied_revision: this.dependencies.host ? revision : null, effective_scope: "agent", model_validation: this.dependencies.host ? "validated" : "deferred" };
  }

  private application_failed(config: LocalAgentConfig, error: unknown): never {
    this.dependencies.coordinator.blocked_agents.add(config.agent_id);
    throw new ResourceError("partial_failure", error instanceof Error ? error.message : "Agent runtime application failed", 9, false, { committed: true, saved_revision: resource_revision(config), applied_revision: null, effective_scope: "agent" });
  }
}

/** 用户控制面的策略枚举；模型公开对象不得透传此字段。 */
function optional_approval_mode(value: unknown): AgentApprovalMode | undefined {
  require_resource_value(value === undefined || value === "ask" || value === "always-allow", "approval_mode must be ask or always-allow");
  return value as AgentApprovalMode | undefined;
}

/** 从 Agent 执行配置读取结构化模型引用。 */
function read_model_reference(value: unknown): ModelReference | undefined {
  return is_model_reference(value) ? { ...value } : undefined;
}

/** 严格区分缺省和清空，避免 String(object) 成为配置。 */
function optional_text(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  require_resource_value(typeof value === "string", "Configuration fields must be strings");
  return value;
}

/** 模型清空只接受独立 unset_model 标志。 */
function optional_model(value: unknown): ModelReference | undefined {
  if (value === undefined) return undefined;
  require_resource_value(is_model_reference(value), "model requires a structured source and original id");
  return { ...value };
}

/** 校验公开资源输入，再复用跨层角色归一化规则。 */
function optional_role(input: unknown): string[] | undefined {
  require_resource_value(input === undefined || (Array.isArray(input) && input.every((item) => typeof item === "string")), "role must be an array of strings");
  return normalize_agent_role(input as string[] | undefined);
}
