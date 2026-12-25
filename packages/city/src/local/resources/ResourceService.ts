/** 白名单资源用例组合；命令、TUI、管理通道和 Desktop IPC 不重复实现业务。 */
import { session_contract } from '../../city/transport/SessionContract.js';
import type { DirectorySource } from '../../city/rpc/Resources.js';
import { agent_queries, group_queries, workspace_queries } from './DirectoryQueries.js';
import { bind_resources } from '../../city/rpc/Registry.js';
import { rpc_operation } from '../../city/rpc/Kernel.js';
import type { Agent } from "@downcity/agent";
import type { CityChange, ResourceChange } from "./types/ResourceChange.js";
import { project_methods } from "../../block/projects/ProjectManagement.js";
import { ConfigResources } from "./ConfigResources.js";
import { GroupSessionResources, type GroupChange } from './GroupSessionResources.js';
import { GroupResources } from "./GroupResources.js";
import { AgentResources } from "./AgentResources.js";
import { WorkspaceResources } from "./WorkspaceResources.js";
import { SessionResources } from "./SessionResources.js";
import type { ResourceDependencies } from "./types.js";
import type { ResourceDispatcher } from "./ManagementChannel.js";
import { validate_resource_input } from "./ResourceInput.js";
import { ResourceError, require_agent_id, require_resource_value } from "./ResourceError.js";

/** 本机资源共享业务服务，不持有租约/DB 的释放权。 */
export class ResourceService implements ResourceDispatcher {
  /** Agent 身份配置用例。 */
  readonly agents: AgentResources;
  /** 群定义、成员与运行实例同步。 */
  readonly groups: GroupResources;
  private readonly group_sessions: GroupSessionResources;
  /** 观察本群公开事件，断开只释放该监听。 */
  readonly watch_group = (input: Record<string, unknown>, receive: (change: GroupChange) => void) => this.group_sessions.watch(input, receive);
  /** 项目登记用例。 */
  readonly workspaces: WorkspaceResources;
  /** 会话浏览与执行用例。 */
  readonly sessions: SessionResources;
  /** 既有共享配置写入口，与资源删除共用协调器。 */
  readonly config: ConfigResources;
  private readonly queries: Map<string, (input: Record<string, unknown>) => Promise<unknown>>;
  /** 支持的完整操作名，不允许任意函数路径访问。 */
  private readonly directory: DirectorySource;
  readonly capabilities = ["agent.list", "agent.avatar", "agent.get", "agent.create", "agent.update", "agent.delete", "agent.deletion.inspect", "agent.deletion.execute", "agent.deletion.result", "group.list", "workspace.register", "workspace.initialize", "workspace.list", "workspace.get", "workspace.update", "workspace.remove", session_contract.create.ipc, session_contract.list.ipc, session_contract.get.ipc, session_contract.messages.ipc, "session.receipt", "session.send", "session.retry_model_step", "session.stop", "session.archive", "config.token.list", "config.token.get", "config.token.create", "config.token.update", "config.token.regenerate", "config.token.remove", "config.block.get", "config.block.set", "config.env.get", "config.env.set", "config.env.delete"];

  constructor(private readonly dependencies: ResourceDependencies) {
    if (dependencies.host) this.capabilities.push(rpc_operation, "city.watch", "session.clean_archives", "session.compact", "session.settings", "session.set_settings", "session.rename", "session.remove", "session.fork", "session.rewrite", "session.catalog", "session.workspace_activity", "session.record", "session.tool_detail", "session.default_chat", "session.enqueue", "session.pending", "config.env.read", "config.env.replace", "city.blocks", session_contract.events.ipc, "session.status", "session.interactions", "session.respond", "session.submit_private_question", ...project_methods.map(key => `city.blocks.${key}`));
    if (dependencies.block_sources) this.capabilities.push(...dependencies.block_sources.service.capabilities);
    if (dependencies.town) this.capabilities.push(...dependencies.town.capabilities);
    this.groups = new GroupResources(dependencies);
    this.group_sessions = new GroupSessionResources(dependencies);
    if (dependencies.host && dependencies.groups) this.capabilities.push(...[
      'watch', 'self', 'create', 'messages', 'send', 'respond', 'submit_private_question', 'retry_member', 'stop', 'rename', 'archive', 'archived', 'remove', 'clean_archive',
    ].map(key => `group.session.${key}`));
    if (dependencies.host && dependencies.groups) this.capabilities.push('group.create', 'group.update', 'group.remove');
    this.agents = new AgentResources(dependencies, agent => this.attach_agent(agent), id => this.detach_agent(id));
    this.workspaces = new WorkspaceResources(dependencies);
    const identity = ({ agent_id, name, role, description }: import('../types/LocalConfig.js').LocalAgentConfig) =>
      ({ id: agent_id, name, role, description });
    this.directory = {
      agents: async () => dependencies.agents.list().map(identity),
      agent: async id => {
        require_agent_id(id);
        const config = dependencies.agents.get(id);
        return config ? identity(config) : null;
      },
      workspaces: async () => {
        const { items } = await this.workspaces.list();
        return items.map(({ workspace_id, name }) => ({ id: workspace_id, name }));
      },
    };
    this.queries = new Map([
      ...agent_queries.bind(this.agents),
      ...workspace_queries.bind(this.workspaces),
      ...(dependencies.host && dependencies.groups ? group_queries.bind(this.groups) : []),
    ]);
    this.capabilities.push(...this.queries.keys());
    this.sessions = new SessionResources(dependencies, this.agents);
    this.config = new ConfigResources(dependencies);
  }

  private readonly subscribers = new Set<(event: CityChange) => void>();
  private readonly session_listeners = new Map<string, () => void>();

  /** 监听器只负责写入本地事件流，不能阻塞资源事务等待远端读取。 */
  readonly watch_changes = (subscriber: (event: CityChange) => void) => {
    this.subscribers.add(subscriber);
    return () => { this.subscribers.delete(subscriber); };
  };

  private publish(event: CityChange): void {
    for (const subscriber of this.subscribers) {
      try { subscriber(event); } catch { this.subscribers.delete(subscriber); }
    }
  }

  /** 重新构造允许跨进程的字段，避免把业务对象中的附加数据带入通知。 */
  readonly invalidate = ({ kind, id, operation, revision, agent_id, workspace_id }: ResourceChange) => {
    this.publish({ event: 'resource', change: { kind, id, operation, revision, agent_id, workspace_id } });
  };

  /** 初始加载和运行中创建共用同一条生命周期路径。 */
  private attach_agent(agent: Agent): void {
    const agent_id = agent.id;
    this.detach_agent(agent_id);
    const created = agent.sessions.on_created(({ id, type, kind, workspace_id }) => {
      this.publish({ event: 'session_created', agent_id, session_id: id, type, kind, workspace_id });
    });
    const removed = agent.sessions.on_removed(async ({ action, session_id, type, kind, workspace_id }) => {
      try {
        if (type === 'chat') await this.sessions.chat_removed(agent, session_id);
      } finally {
        this.publish({ event: 'session_removed', agent_id, action, session_id, type, kind, workspace_id });
      }
    });
    this.session_listeners.set(agent_id, () => { created(); removed(); });
  }

  /** 卸载或启动回滚时解除旧实例的监听。 */
  detach_agent(agent_id: string): void {
    this.session_listeners.get(agent_id)?.();
    this.session_listeners.delete(agent_id);
  }

  /** 同一实例只恢复一次；替换后的同名 Agent 仍须读取自身的持久工作。 */
  private readonly resumed_work = new WeakSet<Agent>();
  private readonly resumed_chat = new WeakSet<Agent>();

  /** Block 工具就绪后恢复队列。最多两个并发槽，异常时也必须等待在途恢复结束才能关库。 */
  async resume_agents(agents: readonly Agent[], stopped: () => boolean = () => false): Promise<void> {
    const failures: Error[] = [];
    let next = 0;
    const worker = async () => {
      while (!stopped()) {
        const agent = agents[next++];
        if (!agent) return;
        const active = () => !stopped() && this.dependencies.host?.city.agents.get(agent.id) === agent;
        if (active() && !this.resumed_chat.has(agent)) {
          try {
            await this.sessions.resume_chat(agent);
            this.resumed_chat.add(agent);
          } catch (cause) {
            failures.push(new Error(`Chat recovery failed: ${agent.id}`, { cause }));
          }
        }
        if (active() && !this.resumed_work.has(agent)) {
          try {
            await agent.resume_work();
            this.resumed_work.add(agent);
          } catch (cause) {
            failures.push(new Error(`Work recovery failed: ${agent.id}`, { cause }));
          }
        }
      }
    };
    await Promise.all([worker(), worker()]);
    if (failures.length) throw new AggregateError(failures, 'City work recovery failed');
  }

  /** 订阅只允许已验证的会话地址。 */
  readonly watch: NonNullable<ResourceDispatcher["watch"]> = (input, subscriber) => {
    validate_resource_input(session_contract.events.ipc, input);
    return this.sessions.watch(input, subscriber);
  };

  /** 清理每个所有者的归档；某个所有者不可用不影响其他清理。 */
  private clean_archives() {
    const { coordinator, host, agents, groups } = this.dependencies;
    if (!host) throw new ResourceError('capability_missing', 'Local City required', 5);
    return coordinator.mutate(async () => {
      let removed_count = 0;
      let failed_count = 0;
      const agent_ids = new Set([...agents.list().map(item => item.agent_id), ...host.city.agents.list().map(item => item.id)]);
      const group_ids = new Set([...(groups?.list() ?? []).map(item => item.group_id), ...host.city.groups.list().map(item => item.id)]);
      const owners = [...Array.from(agent_ids, id => host.city.agents.get(id)), ...Array.from(group_ids, id => host.city.groups.get(id))];
      for (const owner of owners) {
        if (!owner) { failed_count++; continue; }
        try { removed_count += (await owner.sessions.clean_archive()).removed_session_ids.length; }
        catch { failed_count++; }
      }
      return { removed_count, failed_count };
    });
  }

  /** input 只能为普通记录；每个领域用例继续检查实际字段。 */
  async dispatch(method: string, input: Record<string, unknown>): Promise<unknown> {
    require_resource_value(input && typeof input === "object" && !Array.isArray(input), "Resource input must be an object");
    if (method === rpc_operation && this.dependencies.host) {
      const city = this.dependencies.host.city;
      return bind_resources(this.directory, scope => city.sdk_records(scope), 'local')(input);
    }
    if (method === "city.blocks" && this.dependencies.host) return this.dependencies.host.city.blocks.snapshots();
    if (method.startsWith("city.blocks.") && this.dependencies.host) {
      const city = this.dependencies.host.city;
      return city.manage_project(method.slice("city.blocks.".length), input);
    }
    if (method.startsWith("block.") && this.dependencies.block_sources) return await this.dependencies.block_sources.service.dispatch(method, input);
    if (method === 'session.clean_archives') return this.clean_archives();
    validate_resource_input(method, input);
    if (method.startsWith('group.session.')) return this.group_sessions.dispatch(method.slice('group.session.'.length), input);
    if (method.startsWith("config.")) return await this.config.call(method, input);
    if (method.startsWith("town.")) {
      if (!this.dependencies.town) throw new ResourceError("capability_missing", "Owner does not provide Town management", 5);
      return await this.dependencies.town.dispatch(method, input);
    }
    const target = (): string => { require_resource_value(typeof input.id === "string", "A complete resource ID is required"); return input.id; };
    const revision = typeof input.if_revision === "string" ? input.if_revision : undefined;
    try {
      const query = this.queries.get(method);
      if (query) return await query(input);
      switch (method) {
        case "agent.avatar": return await this.agents.set_avatar(target(), input);
        case "agent.list": return this.agents.list(input);
        case "agent.get": return await this.agents.get(target(), input.include_instruction === true);
        case "agent.create": return await this.agents.create(input);
        case "agent.update": return await this.agents.update(target(), input);
        case "agent.deletion.inspect": return await this.agents.deletion.inspect(target());
        case "agent.deletion.result": return await this.agents.deletion.operation_result(target(), String(input.operation_id ?? ""));
        case "agent.delete":
        case "agent.deletion.execute": return await this.agents.delete(target(), revision, typeof input.operation_id === "string" ? input.operation_id : undefined, typeof input.if_incarnation === "string" ? input.if_incarnation : undefined);
        case 'group.create': return await this.groups.save(input);
        case 'group.update': return await this.groups.save(input, target());
        case 'group.remove': return await this.groups.remove(target(), revision);
        case "group.list": {
          const items = this.dependencies.groups?.list() ?? [];
          return { items, total: items.length };
        }
        case "workspace.list": return await this.workspaces.list(input);
        case "workspace.get": return await this.workspaces.get(target());
        case "workspace.register": return await this.workspaces.register(String(input.path ?? ""), typeof input.name === "string" ? input.name : undefined, input.source as import("../types/LocalConfig.js").LocalWorkspaceConfig["source"], { initialize_dependencies: input.initialize_dependencies === true, confirmed_prompt: typeof input.confirmed_prompt === "string" ? input.confirmed_prompt : undefined });
        case "workspace.initialize": return await this.workspaces.initialize(target());
        case "workspace.update": return await this.workspaces.update(target(), { name: input.name as string | undefined, manager_agent_id: input.unset_manager === true ? null : input.manager_agent_id as string | null | undefined }, revision);
        case "workspace.remove": return await this.workspaces.remove(target(), revision);
        case session_contract.create.ipc: return await this.sessions.create(input);
        case session_contract.list.ipc: return await this.sessions.list(input);
        case "session.status": return await this.sessions.status(input);
        case "session.interactions": return await this.sessions.interactions(input);
        case "session.respond": return await this.sessions.respond(input);
        case "session.submit_private_question": return await this.sessions.submit_private_question(input);
        case session_contract.get.ipc: return await this.sessions.get(input);
        case session_contract.messages.ipc: return await this.sessions.history(input);
        case "session.receipt": return await this.sessions.receipt(input);
        case "session.catalog": return await this.sessions.catalog(input);
        case "session.workspace_activity": return await this.sessions.workspace_activity(input);
        case "session.record": return await this.sessions.record(input);
        case "session.tool_detail": return await this.sessions.tool_detail(input);
        case "session.default_chat": return await this.sessions.default_chat(input);
        case "session.compact": return await this.sessions.compact(input);
        case "session.settings": return await this.sessions.settings(input);
        case "session.set_settings": return await this.sessions.set_settings(input);
        case "session.rename": return await this.sessions.rename(input);
        case "session.remove": return await this.sessions.remove(input);
        case "session.fork": return await this.sessions.fork(input);
        case "session.rewrite": return await this.sessions.rewrite(input);
        case "session.pending": return await this.sessions.pending(input);
        case "session.enqueue": return await this.sessions.enqueue(input);
        case "session.send": return await this.sessions.send(input);
        case "session.retry_model_step": return await this.sessions.retry_model_step(input);
        case "session.stop": return await this.sessions.stop(input);
        case "session.archive": return await this.sessions.archive(input);
        default: throw new ResourceError("capability_missing", `Unsupported resource operation: ${method}`, 5);
      }
    } catch (error) {
      if (error instanceof ResourceError) throw error;
      if (error instanceof Error && "code" in error) {
        if (error.code === "session_busy") throw new ResourceError("resource_busy", error.message, 4);
        if (error.code === "turn_changed") throw new ResourceError("turn_changed", error.message, 4);
        if (error.code === "EACCES" || error.code === "EPERM") throw new ResourceError("permission_denied", "Resource access was denied", 6);
        if (error.code === "ENOENT") throw new ResourceError("resource_not_found", "Requested resource or input file does not exist", 3);
      }
      const code = error instanceof Error ? error.message.split(":", 1)[0] : "";
      const mapping: Record<string, [string, number]> = {
        session_not_found: ["resource_not_found", 3], session_address_conflict: ["dependency_conflict", 4],
        session_list_cursor_invalid: ["cursor_expired", 4], session_address_changed: ["dependency_conflict", 4], session_storage_not_found: ["resource_not_found", 3], session_migration_required: ["migration_required", 5], session_list_cursor_expired: ["cursor_expired", 4], session_pagination_unavailable: ["capability_missing", 5],
        session_recovery_required: ["migration_required", 5], session_validation_error: ["validation_error", 2],
      };
      const mapped = mapping[code ?? ""];
      if (mapped) throw new ResourceError(mapped[0], (error as Error).message, mapped[1]);
      throw error;
    }
  }

  /** 收口已接受的删除并释放浏览快照；City/DB/root 租约随后由组合根逆序释放。 */
  async dispose(): Promise<void> {
    this.subscribers.clear();
    for (const id of this.session_listeners.keys()) this.detach_agent(id);
    try { await this.dependencies.town?.dispose?.(); }
    finally {
      try { await this.agents.deletion.settle(); }
      finally { await this.sessions.dispose(); }
    }
  }
}
