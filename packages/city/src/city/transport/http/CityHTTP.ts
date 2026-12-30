/**
 * CityHTTP：在一个 HTTP Server 上暴露 City 持有的全部 Agent。
 *
 * 监听地址负责接收请求，显式 public_url 负责对外连接与连接码；不管理 Tunnel。
 * SDK 路由复用既有 Agent 与 Session，不提供内部进程状态或本机管理端点。
 */


import { agent_main_workspace_owner, get_agent_main_workspace_id } from '../../../workspace/WorkspaceIdentity.js';
import type { SessionMetadataAddress, SessionMetadataResult } from '@downcity/agent';
import type { InteractionHost } from '../../rpc/Interaction.js';
import type { RecordStore } from '../../rpc/Resources.js';
import { bind_resources } from '../../rpc/Registry.js';
import { register_sdk_rpc } from '../../rpc/SdkTransport.js';
import { attach_rpc } from '../../rpc/Socket.js';
import { Hono, type Context } from "hono";
import { authorized_response } from "./AuthorizedResponse.js";
import { create_city_cors } from "./CityCors.js";
import { format_http_address } from "./HttpAddress.js";
import { encode_city_connection } from "@/remote/CityConnection.js";
import { normalize_city_connection_url } from "@/remote/CityConnectionUrl.js";
import {
  AgentHTTP,
  create_agent_http_server_handle,
  type AgentHttpServerHandle,
} from "@/city/transport/http/AgentHTTP.js";
import type { CityHttpRuntimeOptions } from "@/city/transport/types/CityHttpRuntime.js";
import type {
  AgentHttpBinding,
  AgentHttpListenOptions,
} from "@/city/transport/types/AgentHttpBinding.js";
import type { CityRuntimeAccess } from "@/city/types/CityRuntimeAccess.js";
import type { WorkspaceRuntime } from "@/workspace/index.js";

/** CityHTTP 实际使用的 City 内部访问能力。 */
type CityHttpAccess = Pick<
  CityRuntimeAccess,
  "get_agent" | "list_agents" | "list_workspaces" | "enter_workspace" | "block_scope"
>;

/** 在单一 HTTP 端口暴露 City 的多 Agent transport。 */
export class CityHTTP {
  private readonly runtime_access: CityHttpAccess;
  private readonly runtime_options: CityHttpRuntimeOptions;
  private readonly routers_by_agent = new Map<string, { agent: import("@downcity/agent").Agent; router: Hono }>();
  private readonly routers_by_workspace = new Map<string, { workspace: WorkspaceRuntime; router: Hono }>();
  private readonly extension_disposers = new Map<string, () => void | Promise<void>>();
  /** 每个 Agent 路由装配与释放的独立串行链。 */
  private readonly agent_operation_chains = new Map<string, Promise<void>>();
  private cached_router: Hono | null = null;
  private cached_server: AgentHttpServerHandle | null = null;

  constructor(runtime_access: CityHttpAccess, runtime_options: CityHttpRuntimeOptions = {}, private readonly open_records?: (scope: string) => RecordStore,
    private readonly interaction?: InteractionHost,
    private readonly catalog?: {
      /** 只经常规调用管线运行免审批的只读动作。 */
      read_action: import('../../runtime/CityCore.js').CityCore['read_project_action'];
      /** 交付公开投影前读取群组。 */ groups(): readonly import('@downcity/agent').Group[];
      /** 读取当前 Town 可见服务，返回前由公开视图投影。 */ services(): Promise<readonly unknown[]>;
      /** 读取当前实例快照。 */ blocks(): readonly import('../../../block/index.js').BlockSnapshot[];
      /** 宿主唯一的基本身份注册入口。 */ create_agent(identity: import('../../rpc/Resources.js').AgentIdentity): Promise<import('@downcity/agent').Agent>;
    }) {
    this.runtime_access = runtime_access;
    if (runtime_options.public_url !== undefined && !runtime_options.authorize_agent) {
      throw new Error("City HTTP public_url requires an authorize_agent callback");
    }
    this.runtime_options = {
      ...runtime_options,
      ...(runtime_options.public_url !== undefined
        ? { public_url: normalize_city_connection_url(runtime_options.public_url) }
        : {}),
    };
  }

  /** 返回按 Agent ID 分区的 Hono Router。 */
  router(): Hono {
    if (this.cached_router) return this.cached_router;
    const root = new Hono();
    if (this.runtime_options.allowed_origins) root.use("*", create_city_cors(this.runtime_options.allowed_origins));
    // SDK 内部路由只处理已验证的调用，不在 City 的公网路由表重复注册。
    const sdk = new Hono();
    register_sdk_rpc(root, sdk);
    sdk.all("/agents/:agent_id/api/sdk/*", async (context) => await this.dispatch_agent(context));
    root.all("/agents/:agent_id/workspaces/:workspace_id", async (context) => await this.dispatch_workspace(context));
    root.all("/agents/:agent_id/workspaces/:workspace_id/*", async (context) => await this.dispatch_workspace(context));
    if (this.runtime_options.city_router) root.route("/", this.runtime_options.city_router);
    this.cached_router = root;
    return root;
  }

  /** 返回 City 级 HTTP Server 句柄。 */
  server(): AgentHttpServerHandle {
    if (this.cached_server) return this.cached_server;
    const open = this.open_records ?? (() => { throw Error('Records unavailable'); });
    const handle = create_agent_http_server_handle(this.router(), server => attach_rpc(server, (request, input) => {
      const authorize = this.runtime_options.authorize_records;
      const directory = this.runtime_options.authorize_directory;
      const catalog = this.catalog;
      const create = catalog?.create_agent;
      const allow_create = this.runtime_options.authorize_agent_create;
      return bind_resources({
        session_commands: !!this.runtime_options.sessions,
        access: () => {
          this.runtime_options.authenticate_directory?.(request);
          // 仅按 Agent 授权的嵌入式宿主没有目录授权；不根据可见 Agent 推断权限。
          if (!this.runtime_options.describe_access) return { permissions: [], workspaces: [], records: [] };
          return this.runtime_options.describe_access(request);
        },
        groups: !catalog || !directory ? undefined : async () => {
          if (await directory(request, 'groups.list') !== true) throw Error('Groups unavailable');
          const groups = catalog.groups();
          const allowed = await Promise.all(groups.map(async group => {
            for (const agent of group.members) if (!await this.authorize_agent(agent, request)) return false;
            return true;
          }));
          return groups.filter((_, index) => allowed[index]);
        },
        services: !catalog || !directory ? undefined : async () => {
          if (await directory(request, 'town.services.catalog') !== true) throw Error('Services unavailable');
          const items = await catalog.services();
          if (await directory(request, 'town.services.catalog') !== true) throw Error('Services unavailable');
          return items;
        },
        read_file: this.runtime_options.read_project_file && ((id, path) => this.runtime_options.read_project_file!(request, id, path)),
        read_action: async (id, project, block, action, payload) => {
          const agent = this.runtime_access.get_agent(id);
          const allow = this.runtime_options.authorize_action;
          if (!catalog || !agent || !this.runtime_options.authorize_agent || !allow ||
              !await this.authorize_agent(agent, request) || !await this.allow_project(request, id, project)) throw Error('Action unavailable');
          const check = () => {
            if (this.runtime_access.get_agent(id) !== agent || allow(request, block, action, id, project) !== true) throw Error('Action unavailable');
          };
          check();
          const value = await catalog.read_action(id, project, block, action, payload, check);
          check();
          if (!await this.authorize_agent(agent, request) || !await this.allow_project(request, id, project)) throw Error('Action unavailable');
          return value;
        },
        create_work: async (agent_id, workspace_id, kind) => {
          const agent = this.runtime_access.get_agent(agent_id);
          if (!agent || !this.runtime_options.authorize_agent ||
              !await this.authorize_agent(agent, request) ||
              !await this.allow_project(request, agent_id, workspace_id) ||
              this.runtime_access.get_agent(agent_id) !== agent) throw Error('Project unavailable');
          const owner = this.runtime_options.sessions?.(agent_id);
          if (owner) return owner.create({ type: 'work', workspace: workspace_id, kind });
          const workspace = await this.runtime_access.enter_workspace(agent_id, workspace_id);
          if (!workspace || workspace.id !== workspace_id) throw Error('Project unavailable');
          const session = await agent.sessions.create({ type: 'work', kind, workspace, inherit_workspace: false });
          return session.get_info();
        },
        create_agent: !create || !this.runtime_options.authorize_agent || !allow_create ? undefined : async identity => {
          if (await allow_create({ request, identity: Object.freeze(identity) }) !== true) throw Error('Agent creation unavailable');
          return create.call(catalog, identity);
        },
        blocks: !catalog || (!this.runtime_options.authorize_block_summary && !directory) ? undefined : async () => {
          const allow = this.runtime_options.authorize_block_summary;
          if (directory && await directory(request, 'blocks.list') !== true) return null;
          if (!allow) return catalog.blocks();
          const visible = await Promise.all(catalog.blocks().map(async block =>
            await allow({ request, block_id: block.name }) === true ? block : null));
          return visible.filter(block => block !== null);
        },
        agents: async () => {
          this.runtime_options.authenticate_directory?.(request);
          const agents = this.runtime_access.list_agents();
          const visible = await Promise.all(agents.map(async agent => await this.authorize_agent(agent, request) ? agent : null));
          return visible.filter(agent => agent !== null);
        },
        agent: async id => {
          const agent = this.runtime_access.get_agent(id);
          return agent && await this.authorize_agent(agent, request) ? agent : null;
        },
        workspaces: !this.runtime_options.authorize_workspace_summary && !directory ? undefined : async () => {
          const allow = this.runtime_options.authorize_workspace_summary;
          if (directory && await directory(request, 'workspaces.list') !== true) return null;
          const summaries = this.runtime_options.workspace_summaries?.() ?? this.runtime_access.list_workspaces().map(({ id, name }) => ({ id, name }));
          const projects = summaries.filter(item => agent_main_workspace_owner(item.id) === undefined);
          if (!allow) return projects;
          const visible = await Promise.all(projects.map(async ({ id, name }) =>
            await allow({ workspace_id: id, request }) === true ? { id, name } : null));
          return visible.filter(item => item !== null);
        },
      }, open, async (scope, table, method) =>
        method === 'set' ? await this.runtime_options.authorize_records_write?.({ request, scope, table, method }) === true
          : !!authorize && await authorize({ request, scope, table, method }) === true,
        // 交互不得使用目录在本机回环上的匿名发现权限。
        this.runtime_options.authorize_agent ? this.interaction : undefined,
        async address => {
          const { agent: id, session_id, type, expected_workspace_id, expected_kind } = address;
          const owner = this.runtime_options.sessions?.(id);
          const metadata = (await this.session_access(request, id, [{ session_id, type }])).get(session_id);
          if (!owner || !metadata || metadata.kind !== expected_kind || metadata.workspace_id !== expected_workspace_id) {
            throw Error('Session unavailable');
          }
          return owner.commands(request, address);
        }, async (id, references) => {
          if (!this.runtime_options.authorize_workspace_use) return new Set(references.map(ref => ref.session_id));
          const addresses = references.map(({ session_id, session_type }) => ({ session_id, type: session_type }));
          return new Set((await this.session_access(request, id, addresses)).keys());
        })(input);
    }));
    this.cached_server = {
      listen: async options => {
        const host = (options.host || "127.0.0.1").trim().toLowerCase() || "127.0.0.1";
        const loopback = host === "localhost" || host === "::1" || host === "[::1]"
          || (/^127(?:\.(?:\d{1,3})){3}$/.test(host) && host.split(".").every(part => Number(part) <= 255));
        if (!loopback && !this.runtime_options.authorize_agent) {
          throw new Error("City HTTP non-loopback listener requires an authorize_agent callback");
        }
        return await handle.listen(options);
      },
      close: () => handle.close(),
      binding: () => handle.binding(),
    };
    return this.cached_server;
  }

  /** 监听 City 级 HTTP 端口。 */
  async listen(options: AgentHttpListenOptions): Promise<AgentHttpBinding> {
    return await this.server().listen(options);
  }

  /** 返回当前监听绑定；尚未监听时返回 null。 */
  binding(): AgentHttpBinding | null {
    return this.cached_server?.binding() ?? null;
  }

  /**
   * 返回供客户端使用的地址；不从请求或代理头推断，也不验证 Tunnel 是否在线。
   * 显式 public_url 可在监听前读取；未配置且尚未监听时为空。
   * 通配监听地址无法作为连接目标，必须显式配置 public_url。
   */
  client_url(): string | null {
    if (this.runtime_options.public_url) return this.runtime_options.public_url;
    const binding = this.binding();
    if (!binding) return null;
    return normalize_city_connection_url(format_http_address(binding.host, binding.port));
  }

  /** 封装宿主已签发的独立凭据；不签发、保存或校验凭据的服务端授权。 */
  connection_code(token: string): string {
    const url = this.client_url();
    if (!url) throw new Error("City HTTP requires public_url or an active listener to create a connection code");
    return encode_city_connection({ url, token });
  }

  /** 幂等关闭独立启动的 HTTP Server。 */
  async close(): Promise<void> {
    const server = this.cached_server;
    const server_results = server
      ? await Promise.allSettled([server.close()])
      : [];
    this.routers_by_agent.clear();
    const route_keys = new Set([
      ...this.routers_by_workspace.keys(),
      ...this.extension_disposers.keys(),
    ]);
    const results = await Promise.allSettled(
      [...route_keys].map(async (route_key) => await this.detach_route(route_key)),
    );
    const errors = [...server_results, ...results].flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    if (errors.length > 0) throw new AggregateError(errors, "CityHTTP extension close failed");
  }

  /** 立即释放指定 Agent 的宿主扩展并清除路由缓存。 */
  async detach_agent(agent_id_input: string): Promise<void> {
    const agent_id = String(agent_id_input || "").trim();
    if (!agent_id) return;
    this.routers_by_agent.delete(agent_id);
    const route_keys = new Set([
      ...[...this.routers_by_workspace.keys()].filter((key) => key.startsWith(`${agent_id}/`)),
      ...[...this.extension_disposers.keys()].filter((key) => key.startsWith(`${agent_id}/`)),
    ]);
    await Promise.all([...route_keys].map(async (route_key) => await this.detach_route(route_key)));
  }

  /** 释放一个 Agent/Workspace 路由对应的宿主扩展。 */
  private async detach_route(route_key: string): Promise<void> {
    await this.enqueue_agent_operation(route_key, async () => {
      const dispose = this.extension_disposers.get(route_key);
      if (dispose) await dispose();
      this.routers_by_workspace.delete(route_key);
      if (this.extension_disposers.get(route_key) === dispose) {
        this.extension_disposers.delete(route_key);
      }
    });
  }

  /** 每次请求校验授权，发现结果不作为后续访问的权限缓存。 */
  private async authorize_agent(agent: import("@downcity/agent").Agent, request: Request): Promise<boolean> {
    if (!this.runtime_options.authorize_agent) {
      // 已装配认证扩展的宿主必须显式提供发现授权，避免绕过既有 Gateway。
      return !this.runtime_options.create_agent_extension;
    }
    return await this.runtime_options.authorize_agent({ agent, request }) === true;
  }

  /** 资源命令和交互请求按当前持久归属核权。未解析到活动记录时不接受引用中的归属。 */
  private async session_access(request: Request, id: string, addresses: readonly SessionMetadataAddress[]) {
    const agent = this.runtime_access.get_agent(id);
    if (!agent || !this.runtime_options.authorize_agent || !await this.authorize_agent(agent, request)) throw Error('Agent unavailable');
    const unique = new Map<string, SessionMetadataAddress>();
    for (const address of addresses) {
      const existing = unique.get(address.session_id);
      if (existing && existing.type !== address.type) throw Error('Session address conflict');
      unique.set(address.session_id, address);
    }
    const targets = [...unique.values()];
    const metadata = new Map<string, SessionMetadataResult['metadata']>();
    for (let start = 0; start < targets.length; start += 100) {
      const batch = targets.slice(start, start + 100);
      const views = await agent.sessions.read_metadata(batch);
      views.forEach((view, index) => {
        const ref = batch[index];
        if (view && !view.archived && view.session_id === ref.session_id && view.metadata.type === ref.type) {
          metadata.set(view.session_id, view.metadata);
        }
      });
    }
    const filter = this.project_filter(id);
    const projects = new Set(filter ? await filter(request) : [get_agent_main_workspace_id(id)]);
    for (const [key, item] of metadata) {
      if (!item.workspace_id || !projects.has(item.workspace_id)) metadata.delete(key);
    }
    if (this.runtime_access.get_agent(id) !== agent || !await this.authorize_agent(agent, request)) throw Error('Agent unavailable');
    return metadata;
  }

  /** 无 Workspace 的 Agent SDK 路由；不调用 enter_workspace。 */
  private async dispatch_agent(context: Context): Promise<Response> {
    const agent_id = context.req.param("agent_id") ?? "";
    return this.dispatch_session_request(agent_id, context.req.raw);
  }

  private async dispatch_session_request(agent_id: string, request: Request): Promise<Response> {
    const agent = this.runtime_access.get_agent(agent_id);
    if (!agent || !await this.authorize_agent(agent, request)) return Response.json({ success: false, error: "Agent unavailable" }, { status: 404 });
    let cached = this.routers_by_agent.get(agent_id);
    if (!cached || cached.agent !== agent) {
      const projects = this.project_filter(agent_id);
      const restore_scope = async (request: Request) => {
        if (!projects || !this.runtime_options.authorize_agent) throw Error('Archive unavailable');
        const allowed_workspace_ids = await projects(request);
        if (this.runtime_access.get_agent(agent_id) !== agent || !await this.authorize_agent(agent, request)) throw Error('Archive unavailable');
        return { agent_id, allowed_workspace_ids };
      };
      cached = { agent, router: new AgentHTTP(agent, undefined, projects, this.runtime_options.sessions?.(agent_id), restore_scope).router() };
      this.routers_by_agent.set(agent_id, cached);
    }
    const url = new URL(request.url);
    url.pathname = url.pathname.slice(`/agents/${encodeURIComponent(agent_id)}`.length);
    const router = cached.router;
    // The internal SDK router only receives canonical paths reconstructed from the RPC manifest.
    // Read persisted ownership without starting the executor, including for archived history.
    const target = /^\/api\/sdk\/(sessions|archived-sessions)\/([^/]+)/.exec(url.pathname);
    let project: string | undefined;
    if (target && this.runtime_options.authorize_workspace_use) {
      const session_id = decodeURIComponent(target[2]!);
      const archived = target[1] === 'archived-sessions';
      const type = url.searchParams.get('type') ?? 'work';
      const view = await (archived ? agent.sessions.read_archived(session_id) : agent.sessions.read(session_id, type)).catch(() => null);
      if (!view || view.session_id !== session_id || view.archived !== archived) {
        return Response.json({ success: false, error: 'Session unavailable' }, { status: 404 });
      }
      const workspace_id = view.metadata.workspace_id;
      if (workspace_id && workspace_id !== get_agent_main_workspace_id(agent_id)) {
        if (!await this.allow_project(request, agent_id, workspace_id)) {
          return Response.json({ success: false, error: 'Session unavailable' }, { status: 404 });
        }
        project = workspace_id;
      }
    }
    const check = async () => this.runtime_access.get_agent(agent_id) === agent &&
      await this.authorize_agent(agent, request) &&
      (!project || await this.allow_project(request, agent_id, project));
    return authorized_response(new Request(url, request), check, async request => await router.fetch(request));
  }

  /** Cache only the resolver. Each list or subtree operation gets a fresh project set. */
  private project_filter(agent_id: string) {
    if (!this.runtime_options.authorize_workspace_use) return undefined;
    return async (request: Request) => {
      const batch = this.runtime_options.authorized_projects;
      if (batch) return [get_agent_main_workspace_id(agent_id), ...batch(request, agent_id)];
      const projects = this.runtime_options.workspace_summaries?.() ?? this.runtime_access.list_workspaces();
      const ids = await Promise.all(projects.map(async item =>
        await this.allow_project(request, agent_id, item.id) ? item.id : null));
      return [get_agent_main_workspace_id(agent_id), ...ids.filter(id => id !== null)];
    };
  }

  /** Project grants never include a private Agent workspace. */
  private async allow_project(request: Request, agent_id: string, workspace_id: string) {
    return agent_main_workspace_owner(workspace_id) === undefined &&
      await this.runtime_options.authorize_workspace_use?.({ request, agent_id, workspace_id }) === true;
  }

  private async dispatch_workspace(context: Context): Promise<Response> {
    const agent_id = decodeURIComponent(String(context.req.param("agent_id") || "")).trim();
    const workspace_id = decodeURIComponent(String(context.req.param("workspace_id") || "")).trim();
    const agent = this.runtime_access.get_agent(agent_id);
    if (!agent) return context.json({ success: false, error: `Agent not found: ${agent_id}` }, 404);
    if (this.runtime_options.authorize_agent && !await this.authorize_agent(agent, context.req.raw)) return context.json({ success: false, error: "Agent access denied" }, 403);
    const archive_url = new URL(context.req.url);
    const archive_prefix = `/agents/${encodeURIComponent(agent_id)}/workspaces/${encodeURIComponent(workspace_id)}`;
    if (archive_url.pathname.slice(archive_prefix.length).startsWith("/api/sdk/archived-sessions")) {
      // 归档属于Agent存储，兼容已绑定Workspace的客户端URL也不能装配Shell。
      archive_url.pathname = archive_url.pathname.slice(archive_prefix.length);
      if (this.runtime_options.authorize_workspace_use) {
        // Archive history must be authorized against persisted ownership, not the URL binding.
        archive_url.pathname = `/agents/${encodeURIComponent(agent_id)}${archive_url.pathname}`;
        return this.dispatch_session_request(agent_id, new Request(archive_url, context.req.raw));
      }
      const archive_router = new AgentHTTP(agent).router();
      return await authorized_response(new Request(archive_url, context.req.raw), () => this.authorize_agent(agent, context.req.raw), async request => await archive_router.fetch(request));
    }
    const check_access = async () => await this.authorize_agent(agent, context.req.raw) &&
      (!this.runtime_options.authorize_workspace_use || workspace_id === get_agent_main_workspace_id(agent_id) ||
        await this.allow_project(context.req.raw, agent_id, workspace_id));
    if (this.runtime_options.authorize_workspace_use && !await check_access()) {
      return context.json({ success: false, error: 'Workspace unavailable' }, 403);
    }
    const workspace = await this.runtime_access.enter_workspace(agent_id, workspace_id)
      .catch(() => null);
    if (!workspace) return context.json({
      success: false,
      error: `Workspace not found: ${workspace_id}`,
    }, 404);
    const router = await this.resolve_workspace_router(agent_id, workspace_id, workspace);
    if (!router) {
      return context.json({ success: false, error: `Agent not found: ${agent_id}` }, 404);
    }
    const url = new URL(context.req.url);
    const prefix = `/agents/${encodeURIComponent(agent_id)}/workspaces/${encodeURIComponent(workspace_id)}`;
    url.pathname = url.pathname.slice(prefix.length) || "/";
    if (!this.runtime_options.authorize_agent && !this.runtime_options.authorize_workspace_use) return await router.fetch(new Request(url, context.req.raw));
    return await authorized_response(new Request(url, context.req.raw), check_access, async (request) => await router.fetch(request));
  }

  /** 串行解析或创建指定 Agent 的唯一 Router。 */
  private async resolve_workspace_router(
    agent_id: string,
    workspace_id: string,
    workspace: WorkspaceRuntime,
  ): Promise<Hono | null> {
    const route_key = `${agent_id}/${workspace_id}`;
    return await this.enqueue_agent_operation(route_key, async () => {
      // Agent 可能在请求排队期间被 City 删除，装配前必须重新确认所有权。
      const agent = this.runtime_access.get_agent(agent_id);
      if (!agent) return null;
      const current_workspace = await this.runtime_access.enter_workspace(agent_id, workspace_id)
        .catch(() => null);
      if (current_workspace !== workspace) return null;
      const cached = this.routers_by_workspace.get(route_key);
      if (cached && cached.workspace === workspace) return cached.router;
      if (cached) {
        const dispose = this.extension_disposers.get(route_key);
        if (dispose) await dispose();
        this.routers_by_workspace.delete(route_key);
        if (this.extension_disposers.get(route_key) === dispose) {
          this.extension_disposers.delete(route_key);
        }
      }

      const blocks = this.runtime_access.block_scope(agent_id, workspace_id);
      const sdk_router = new AgentHTTP({ agent, workspace, blocks }, undefined, this.project_filter(agent_id), this.runtime_options.sessions?.(agent_id)).router();
      const extension = this.runtime_options.create_agent_extension?.({
        agent,
        workspace,
        blocks,
        sdk_router,
      });
      const router = extension?.router ?? sdk_router;
      this.routers_by_workspace.set(route_key, { workspace, router });
      if (extension?.dispose) this.extension_disposers.set(route_key, extension.dispose);
      return router;
    });
  }

  /** 按 Agent ID 串行执行路由装配或释放，并在完成后清理空闲链。 */
  private enqueue_agent_operation<TResult>(
    agent_id: string,
    operation: () => Promise<TResult>,
  ): Promise<TResult> {
    const previous = this.agent_operation_chains.get(agent_id) ?? Promise.resolve();
    const result = previous.then(operation);
    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    this.agent_operation_chains.set(agent_id, settled);
    void settled.finally(() => {
      if (this.agent_operation_chains.get(agent_id) === settled) {
        this.agent_operation_chains.delete(agent_id);
      }
    });
    return result;
  }
}
