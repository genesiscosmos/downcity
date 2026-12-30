/** Workspace 登记与生命周期用例；项目文件与 Session 历史始终保留。 */

import { agent_main_workspace_owner } from '../../workspace/WorkspaceIdentity.js';
import { WorkspaceSshAuthorization } from '../runtime/WorkspaceSshAuthorization.js';
import type { LocalWorkspaceSshInput } from '../types/WorkspaceSsh.js';
import { WorkspaceFiles } from './WorkspaceFiles.js';
import { Workspace } from "../../workspace/index.js";
import fs from "node:fs/promises";
import { SshWorkspace, SshHostKeyError, normalize_ssh_host, type SshRequestOptions } from "@downcity/workspace-ssh";
import path from "node:path";
import type { LocalWorkspaceConfig } from "../types/LocalConfig.js";
import type { ResourceDependencies } from "./types.js";
import { count_workspace_sessions, read_session_agent_references } from "./SessionReferences.js";
import { assert_resource_revision, resource_revision } from "./ResourceCoordinator.js";
import { require_agent_id, require_resource_value, require_workspace_id, ResourceError, is_missing_file } from "./ResourceError.js";

/** SSH 登记中的显式安装选择和主机确认。 */
interface WorkspaceRegistrationOptions {
  /** 在登记前安装缺失的 SSH Workspace 依赖。 */
  initialize_dependencies?: boolean;
  /** Desktop 原生对话框已确认的 OpenSSH 主机指纹提示。 */
  confirmed_prompt?: string;
}

/** 管理项目登记，路径和 SSH 授权不通过此用例修改。 */
export class WorkspaceResources {
  private readonly initializing_hosts = new Set<string>();

  readonly files: WorkspaceFiles;

  constructor(private readonly dependencies: ResourceDependencies) { this.files = new WorkspaceFiles(dependencies); }

  private readonly changing_ssh = new Set<string>();

  private ssh_authorization(id: string) {
    require_workspace_id(id);
    const { root_path, workspaces } = this.dependencies;
    if (!workspaces) throw new ResourceError('capability_missing', 'Local Workspace repository required', 5);
    return new WorkspaceSshAuthorization(root_path, workspaces);
  }

  /** 只检查已登记的本机授权，不启动 Shell。 */
  async ssh_status(id: string) {
    return this.ssh_authorization(id).status(id);
  }

  /** 独占切换由 City 持有。只在短事务内预留项目，停止会话时不占用全局写队列。 */
  async change_ssh(id: string, authorization: LocalWorkspaceSshInput | null) {
    const service = this.ssh_authorization(id);
    const { coordinator, host } = this.dependencies;
    const create = host?.create_workspace;
    if (!host || !create) throw new ResourceError('capability_missing', 'Workspace replacement unavailable', 5);
    require_resource_value(authorization === null || (authorization && typeof authorization.socket_path === 'string'
      && !!authorization.socket_path && typeof authorization.known_hosts === 'string' && !!authorization.known_hosts
      && authorization.known_hosts.length <= 1024 * 1024), 'Invalid SSH authorization');
    const requested = authorization === null ? null : { socket_path: authorization.socket_path, known_hosts: authorization.known_hosts };
    await coordinator.mutate(() => {
      coordinator.assert_available(undefined, id);
      this.files.assert_idle(id);
      coordinator.blocked_workspaces.add(id);
      this.changing_ssh.add(id);
    });
    let committed = false;
    try {
      await service.change(id, requested, host.city.workspaces, async config => {
        committed = true;
        await host.release_workspace?.(id);
        return create(config);
      });
      return await service.status(id);
    } finally {
      this.changing_ssh.delete(id);
      coordinator.blocked_workspaces.delete(id);
      // 配置提交之后即使新实例装配失败，也必须让客户端重新读取授权状态。
      if (committed) host.invalidate({ kind: 'workspace', id, operation: 'updated' });
    }
  }

  /** 本机默认项目由宿主创建；重复请求复用同一登记和运行实例。 */
  async ensure_default() {
    const { root_path, host, workspaces, coordinator } = this.dependencies;
    if (!host || !workspaces) throw new ResourceError('capability_missing', 'Local Workspace host required', 5);
    const workspace_path = path.join(root_path, 'workspaces', 'app');
    await fs.mkdir(workspace_path, { recursive: true });
    return coordinator.mutate(async () => {
      const existing = workspaces.get_by_path(workspace_path);
      const config = existing ?? workspaces.ensure({ workspace_path, name: 'app' });
      if (!existing) host.invalidate({ kind: 'workspace', id: config.workspace_id, operation: 'created', revision: resource_revision(config) });
      await host.resolve_workspace(config);
      return this.describe(config);
    });
  }

  /** 单项与列表共用本机投影，不传递 SSH 凭据或其他私有配置。 */
  private describe(config: LocalWorkspaceConfig) {
    return {
      workspace_id: config.workspace_id, workspace_path: config.workspace_path,
      name: config.name, manager_agent_id: config.manager_agent_id,
      created_at: config.created_at, updated_at: config.updated_at,
      revision: resource_revision(config),
      ...(config.source && { source: { kind: config.source.kind, host: config.source.host } }),
    };
  }

  /** 只读持久登记，不探测目录或装配运行实例。 */
  async registration(id: string) {
    const config = this.dependencies.workspaces?.get(id);
    return config ? this.describe(config) : null;
  }

  /** 只为已加载且仍登记的 Agent 打开项目，不创建 Session 或恢复失效 Agent。 */
  async connect_agent(id: string, agent_id: string) {
    require_workspace_id(id);
    require_agent_id(agent_id);
    const { coordinator, agents, host } = this.dependencies;
    coordinator.assert_available(agent_id, id);
    const agent = host?.city.agents.get(agent_id);
    if (!host || !agent || !agents.get(agent_id)) throw new ResourceError('resource_not_found', 'Agent unavailable', 3);
    const config = this.require_registered(id);
    const workspace = await host.resolve_workspace(config);
    coordinator.assert_available(agent_id, id);
    if (host.city.agents.get(agent_id) !== agent || host.city.workspaces.get(id) !== workspace) {
      throw new ResourceError('dependency_conflict', 'Agent or Workspace changed during connection', 4);
    }
    return this.describe(this.require_registered(id));
  }

  /** 客户端保存本机图标后通知所有连接；配置版本只由登记记录决定。 */
  async icon_changed(id: string) {
    require_workspace_id(id);
    this.dependencies.coordinator.assert_available(undefined, id);
    const record = this.describe(this.require_registered(id));
    this.dependencies.host?.invalidate({ kind: 'workspace', id, operation: 'updated', revision: record.revision });
    return record;
  }

  /** 本机客户端查询文件位置。仅接受有效登记，或由本机 Workspace 持有的 Agent 私有目录。 */
  async location(id: string) {
    require_workspace_id(id, true);
    const { coordinator, host, workspaces } = this.dependencies;
    const agent_id = agent_main_workspace_owner(id);
    if (agent_id === undefined) {
      const item = workspaces?.get(id);
      if (!item) return null;
      coordinator.assert_available(undefined, id);
      return this.describe(item);
    }
    require_agent_id(agent_id);
    coordinator.assert_available(agent_id, id);
    const workspace = host?.city.workspaces.get(id);
    if (!(workspace instanceof Workspace)) return null;
    return {
      workspace_id: id, workspace_path: workspace.path, name: workspace.name ?? id,
      source: undefined, revision: null, created_at: null, updated_at: null,
    };
  }

  /** 只允许登记在本机的目录参与本地文件匹配。 */
  async local_roots() {
    return (this.dependencies.workspaces?.list() ?? []).filter(item => !item.source).map(item => item.workspace_path);
  }

  /** 按仓库顺序返回登记目录。 */
  async catalog() {
    return (this.dependencies.workspaces?.list() ?? []).map(config => this.describe(config));
  }

  /** 登记和运行索引并集，内部 main 目录默认隐藏。 */
  async list(input: Record<string, unknown> = {}) {
    const configs = new Map((this.dependencies.workspaces?.list() ?? []).map((config) => [config.workspace_id, config]));
    const ids = new Set([...configs.keys(), ...(this.dependencies.host?.city.workspaces.list().map((workspace) => workspace.id) ?? [])]);
    const query = String(input.query ?? "").toLowerCase();
    const items: Awaited<ReturnType<WorkspaceResources["project"]>>[] = [];
    for (const id of [...ids].sort()) {
      if (agent_main_workspace_owner(id) !== undefined && !input.include_internal) continue;
      const item = await this.project(id, configs.get(id));
      if (!query || `${item.workspace_id}\n${item.name}\n${item.workspace_path}`.toLowerCase().includes(query)) items.push(item);
    }
    return { items, total: items.length };
  }

  /** 详情不输出 SSH socket 或密钥配置。 */
  async get(workspace_id: string) {
    require_workspace_id(workspace_id, true);
    const config = this.dependencies.workspaces?.get(workspace_id);
    if (!config && !this.dependencies.host?.city.workspaces.get(workspace_id)) throw new ResourceError("resource_not_found", `Workspace not found: ${workspace_id}`, 3);
    return { workspace: await this.project(workspace_id, config ?? undefined), session_count: await this.session_count(workspace_id) };
  }

  /** 登记现有目录；仅显式选择时初始化 SSH 依赖，不写入项目资产。 */
  async register(workspace_path: string, name?: string, source?: LocalWorkspaceConfig["source"], options: WorkspaceRegistrationOptions = {}) {
    if (source) require_resource_value(source.kind === "ssh" && typeof source.host === "string", "SSH source requires kind=ssh and host");
    require_resource_value(!options.initialize_dependencies || source?.kind === "ssh", "Dependency initialization requires an SSH Workspace");
    if (source) return await this.register_remote(workspace_path, name, source, options);
    require_resource_value(typeof workspace_path === "string" && workspace_path.trim(), "Workspace path is required");
    const real_path = await fs.realpath(path.resolve(workspace_path));
    require_resource_value((await fs.stat(real_path)).isDirectory(), "Workspace path must be a directory");
    await fs.access(real_path, fs.constants.R_OK | fs.constants.X_OK);
    if (name !== undefined) require_resource_value(typeof name === "string" && name.trim(), "name must not be empty");
    return await this.dependencies.coordinator.mutate(async () => {
      const repository = this.dependencies.workspaces;
      if (!repository) throw new ResourceError("internal_error", "Workspace repository is unavailable for a write operation", 1);
      // 对旧记录只报告 alias 冲突，不自动合并稳定 ID。
      const aliases: string[] = [];
      for (const config of repository.list()) {
        if (config.source || config.workspace_path === real_path) continue;
        try { if (await fs.realpath(config.workspace_path) === real_path) aliases.push(config.workspace_id); }
        catch (error) { if (!is_missing_file(error)) throw error; }
      }
      if (aliases.length) throw new ResourceError("dependency_conflict", "Existing Workspace aliases resolve to this directory", 4, false, { workspace_ids: aliases });
      const existing = repository.get_by_path(real_path);
      const config = existing ?? repository.ensure({ workspace_path: real_path, name });
      if (!existing) this.dependencies.host?.invalidate({ kind: "workspace", id: config.workspace_id, operation: "created", revision: resource_revision(config) });
      return { workspace: await this.project(config.workspace_id, config), changed: !existing, name_mismatch: !!existing && name !== undefined && name !== existing.name };
    });
  }

  /** 验证远端目录后才登记；未知身份通过结构化挑战返回，确认仅用于当前目标。 */
  private async register_remote(workspace_path: string, name: string | undefined, source: NonNullable<LocalWorkspaceConfig["source"]>, options: WorkspaceRegistrationOptions) {
    source = { kind: "ssh", host: normalize_ssh_host(source.host) };
    const workspace = new SshWorkspace({ id: "registration", root_path: workspace_path, host: source.host });
    try {
      let validation;
      const request = { discover_host: true, confirmed_prompt: options.confirmed_prompt };
      try {
        validation = options.initialize_dependencies
          ? await this.initialize_remote(workspace, source.host, request)
          : await workspace.validate(request);
      }
      catch (error) {
        if (error instanceof SshHostKeyError) throw new ResourceError("dependency_conflict", "SSH host identity requires explicit confirmation", 4, false, { ssh_host_challenge: error.challenge });
        throw error;
      }
      return await this.dependencies.coordinator.mutate(async () => {
        const repository = this.dependencies.workspaces;
        if (!repository) throw new Error("Workspace repository is unavailable");
        const existing = repository.list().find((item) => item.source?.host === source.host && item.workspace_path === validation.root_path);
        const config = existing ?? repository.ensure({ workspace_path: validation.root_path, name, source });
        if (!existing) this.dependencies.host?.invalidate({ kind: "workspace", id: config.workspace_id, operation: "created", revision: resource_revision(config) });
        return { workspace: await this.project(config.workspace_id, config), changed: !existing, name_mismatch: !!existing && !!name && name !== existing.name };
      });
    } finally { await workspace.dispose(); }
  }

  /** 已登记的 SSH Workspace 可补齐依赖，仍使用登记的主机及规范路径。 */
  async initialize(workspace_id: string) {
    require_workspace_id(workspace_id);
    const config = this.require_registered(workspace_id);
    const source = config.source;
    require_resource_value(source?.kind === "ssh", "Dependency initialization requires an SSH Workspace");
    const workspace = new SshWorkspace({ id: workspace_id, root_path: config.workspace_path, host: source.host, canonical_root: true });
    try {
      await this.initialize_remote(workspace, source.host);
      return { workspace_id, dependencies_ready: true };
    } finally { await workspace.dispose(); }
  }

  /** 同一个 SSH 目标同时只安装一次；远端网络等待不占用资源协调器。 */
  private async initialize_remote(workspace: SshWorkspace, host: string, request?: SshRequestOptions) {
    if (this.initializing_hosts.has(host)) throw new ResourceError("resource_busy", `Dependency initialization is already running for ${host}`, 4);
    this.initializing_hosts.add(host);
    try { return await workspace.initialize(request); }
    finally { this.initializing_hosts.delete(host); }
  }

  /** 项目配置只影响之后的默认选择，不重建实例或迁移会话。 */
  async update(workspace_id: string, input: {
    /** 新名称；省略时保留。 */ name?: string;
    /** 默认负责人；null 清除绑定，省略时保留。 */ manager_agent_id?: string | null;
  }, if_revision?: string) {
    require_workspace_id(workspace_id);
    require_resource_value(input.name !== undefined || input.manager_agent_id !== undefined, "name or manager_agent_id is required");
    if (input.name !== undefined) require_resource_value(typeof input.name === "string" && input.name.trim(), "name must not be empty");
    if (input.manager_agent_id !== undefined && input.manager_agent_id !== null) require_agent_id(input.manager_agent_id);
    return await this.dependencies.coordinator.mutate(async () => {
      const current = this.require_registered(workspace_id);
      assert_resource_revision(current, if_revision);
      if (input.manager_agent_id && !this.dependencies.agents.get(input.manager_agent_id)) {
        throw new ResourceError("resource_not_found", `Agent not found: ${input.manager_agent_id}`, 3);
      }
      const changed = (input.name !== undefined && current.name !== input.name.trim())
        || (input.manager_agent_id !== undefined && (current.manager_agent_id ?? null) !== input.manager_agent_id);
      const config = changed ? this.dependencies.workspaces!.update(workspace_id, input) : current;
      if (changed) this.dependencies.host?.invalidate({ kind: "workspace", id: workspace_id, operation: "updated", revision: resource_revision(config) });
      return { workspace: await this.project(workspace_id, config), changed, revision: resource_revision(config) };
    });
  }

  /** 门禁先于释放；失败保持 blocked，防止懒解析重新装回旧实例。 */
  async remove(workspace_id: string, if_revision?: string) {
    require_workspace_id(workspace_id);
    return await this.dependencies.coordinator.mutate(async () => {
      if (this.changing_ssh.has(workspace_id)) throw new ResourceError('resource_busy', 'Workspace authorization is changing', 4);
      const current = this.require_registered(workspace_id);
      assert_resource_revision(current, if_revision);
      const agent_ids = this.dependencies.agents.list().map((agent) => agent.agent_id);
      for (const agent_id of agent_ids) {
        const unsettled = (await read_session_agent_references(this.dependencies.root_path, [agent_id], agent_id, this.dependencies.immutable)).filter((reference) => reference.kind === "unsettled_prompt" || reference.kind === "pending_execution");
        for (const reference of unsettled) {
          const browser = new (await import("@downcity/agent")).AgentSessionBrowser({ agent_id, storage_root_path: path.join(this.dependencies.root_path, "agents", agent_id), immutable: this.dependencies.immutable });
          try { if ((await browser.get(String(reference.session_id), String(reference.type))).metadata.workspace_id === workspace_id) throw new ResourceError("resource_busy", "Workspace has unsettled persisted execution", 4); }
          finally { await browser.dispose(); }
        }
      }
      const retained_session_count = await this.session_count(workspace_id);
      const { host, coordinator } = this.dependencies;
      const releases: (() => void)[] = [];
      try {
        for (const agent of host?.city.agents.list() ?? []) releases.push(agent.sessions.guard_idle(workspace_id));
      } catch (error) { for (const release of releases) release(); throw error; }
      coordinator.blocked_workspaces.add(workspace_id);
      let releasing = false;
      try {
        this.files.assert_idle(workspace_id);
        await host?.assert_workspace_idle(workspace_id);
        releasing = true;
        await host?.release_workspace?.(workspace_id);
        if (host?.city.workspaces.get(workspace_id)) await host.city.workspaces.remove(workspace_id);
        this.dependencies.workspaces!.remove(workspace_id);
        host?.invalidate({ kind: "workspace", id: workspace_id, operation: "removed" });
        return { workspace_id, removed: true, retained_project_path: current.workspace_path, retained_session_count, retained_history: true };
      } catch (error) {
        if (!releasing) { coordinator.blocked_workspaces.delete(workspace_id); throw error; }
        throw new ResourceError("partial_failure", error instanceof Error ? error.message : "Workspace release failed", 9, false, { committed: false, blocked: true, retained_project_path: current.workspace_path });
      } finally { for (const release of releases) release(); }
    });
  }

  private async session_count(workspace_id: string): Promise<number> {
    return await count_workspace_sessions(this.dependencies.root_path, this.dependencies.agents.list().map((agent) => agent.agent_id), workspace_id, this.dependencies.immutable);
  }

  private require_registered(workspace_id: string): LocalWorkspaceConfig {
    const config = this.dependencies.workspaces?.get(workspace_id);
    if (!config) throw new ResourceError("resource_not_found", `Workspace not registered: ${workspace_id}`, 3);
    return config;
  }

  private async project(workspace_id: string, config?: LocalWorkspaceConfig) {
    const runtime = this.dependencies.host?.city.workspaces.get(workspace_id);
    const workspace_path = config?.workspace_path ?? runtime?.path ?? null;
    let path_state = "unknown";
    if (config?.source) path_state = "remote";
    else if (workspace_path) {
      try { path_state = (await fs.stat(workspace_path)).isDirectory() ? "available" : "inaccessible"; }
      catch (error) { path_state = is_missing_file(error) ? "missing" : "inaccessible"; }
    }
    return { source: config?.source ?? { kind: "local" as const }, workspace_id, name: config?.name ?? workspace_id, manager_agent_id: config?.manager_agent_id ?? null, workspace_path, registered: !!config, internal: agent_main_workspace_owner(workspace_id) !== undefined, path_state, runtime_state: this.dependencies.coordinator.blocked_workspaces.has(workspace_id) ? "blocked" : this.dependencies.host ? runtime ? "loaded" : "unloaded" : "unknown", created_at: config?.created_at ?? null, updated_at: config?.updated_at ?? null, revision: config ? resource_revision(config) : null, ssh_authorized: config?.ssh !== undefined };
  }
}
