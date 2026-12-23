/** Agent 配置用例；身份、模型与用户审批策略由 Agent 持有，删除交给独立编排。 */
import { agent_models, project_models } from '../repositories/AgentModels.js';
import { read_model_set, type ModelSetConfig } from '@downcity/type';
import { normalize_agent_role, is_model_reference, read_context_window, type ContextWindowPolicy } from "@downcity/type";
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

  constructor(private readonly dependencies: ResourceDependencies) {
    this.deletion = new AgentDeletion(dependencies);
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
      if (definition_id && !this.dependencies.power_sources?.catalog.agents.has(definition_id)) throw new ResourceError("definition_unavailable", "The selected Agent definition is unavailable", 2);
      const model = await this.resolve_selected_model(model_id);
      const config = this.dependencies.agents.create({ agent_id, approval_mode: optional_approval_mode(input.approval_mode) ?? "ask", name: input.name as string, role: optional_role(input.role), description: optional_text(input.description) ?? "", instruction: optional_text(input.instruction) ?? "", ...((model_id || definition_id || reasoning_effort) ? { execution: { ...(model?.model_reference ? { model: { ...model.model_reference }, ...(model.binding_id ? { binding_id: model.binding_id } : {}) } : {}), ...(definition_id ? { definition_id } : {}), ...(reasoning_effort ? { reasoning_effort } : {}) } as JsonObject } : {}) });
      this.dependencies.host?.invalidate({ kind: "agent", id: agent_id, operation: "created", revision: resource_revision(config) });
      try {
        if (this.dependencies.host) this.dependencies.host.city.agents.add(await this.dependencies.host.create_agent(config));
      } catch (error) { this.application_failed(config, error); }
      return this.saved_result(config, true);
    });
  }

  /** 通过同一资源写队列替换用途集合；正在运行的 Turn 保留已捕获的模型。 */
  async set_models(agent_id: string, input: ModelSetConfig): Promise<void> {
    require_agent_id(agent_id);
    const models = read_model_set(input);
    const { coordinator, agents, host } = this.dependencies;
    await coordinator.mutate(async () => {
      coordinator.assert_available(agent_id);
      await this.deletion.store.assert_reusable(agent_id);
      const current = this.require_registered(agent_id);
      const execution = project_models(current.execution ?? {}, models);
      const next = { ...current, execution };
      const config = resource_revision(next) === resource_revision(current) ? current : agents.save(next);
      try { host?.city.agents.get(agent_id)?.reconfigure({ models }); }
      catch (error) { this.application_failed(config, error); }
      if (config !== current) host?.invalidate({ kind: 'agent', id: agent_id, operation: 'updated', revision: resource_revision(config) });
    });
  }

  /** 只修改 Agent 的会话默认值，离线目录不应阻止窗口调整或改变原模型绑定。 */
  async set_context_window(agent_id: string, value: ContextWindowPolicy | null): Promise<void> {
    require_agent_id(agent_id);
    require_resource_value(value !== undefined, "context_window is required");
    const policy = read_context_window(value ?? undefined);
    const { coordinator, agents, host } = this.dependencies;
    await coordinator.mutate(async () => {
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
    require_resource_value(["name", "role", "description", "model", "instruction", "unset_model", "approval_mode"].some((key) => input[key] !== undefined && input[key] !== false), "At least one Agent configuration field is required");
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
        ? await this.resolve_selected_model(selected_model_id)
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
          else host.city.agents.add(await host.create_agent(config));
          this.dependencies.coordinator.blocked_agents.delete(agent_id);
        }
      } catch (error) { this.application_failed(config, error); }
      return this.saved_result(config, changed);
    });
  }

  /** 显式模型选择捕获实际来源；离线由持有 root 租约的 CLI 注入同一目录解析。 */
  private async resolve_selected_model(model_id?: ModelReference) {
    if (!model_id) return undefined;
    if (this.dependencies.host) return await this.dependencies.host.resolve_model(model_id);
    return await this.dependencies.resolve_model?.(model_id);
  }

  /** 仅设置导入入口使用：登记已确认的现有目录，再按登记装配运行实例。 */
  async import_existing(agent_ids: readonly string[]): Promise<void> {
    const { agents, coordinator, host } = this.dependencies;
    const ids = [...new Set(agent_ids)];
    for (const id of ids) require_agent_id(id);
    await coordinator.mutate(async () => {
      for (const id of ids) await this.deletion.store.assert_reusable(id);
      await assert_session_storage_ready(this.dependencies.root_path, [...agents.registered_ids(), ...ids]);
      agents.import_existing(ids);
      const errors: unknown[] = [];
      for (const id of ids) {
        try { if (host) host.city.agents.add(await host.create_agent(agents.get(id)!)); }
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
  private saved_result(config: LocalAgentConfig, changed: boolean) {
    const revision = resource_revision(config);
    return { agent: this.project(config.agent_id, config), changed, saved_revision: revision, applied_revision: this.dependencies.host ? revision : null, effective_scope: "agent", model_validation: this.dependencies.host ? "validated" : "deferred" };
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
