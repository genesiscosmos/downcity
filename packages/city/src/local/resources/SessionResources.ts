/** Session 管理用例；地址固定为 Agent/type/完整 ID，纯浏览不恢复 executor 或改目录。 */
import { apply_session_settings, session_settings } from './SessionSettings.js';
import { read_context_window, same_model } from '@downcity/type';
import { require_session_message, validate_resource_input } from './ResourceInput.js';
import { session_tool_summary, session_tool_detail, tool_version } from "./SessionTools.js";
import { session_file_limit, type SessionCommands } from '../../city/rpc/Resources.js';
import { detect_file_mime_type } from '../../workspace/file/FileEncoding.js';
import { ChatInbox } from './ChatInbox.js';
import path from "node:path";
import fs from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { AgentSessionBrowser, type AgentSession, type AgentSessionInfo, type SessionMutationSubscriber } from "@downcity/agent";
import type { SessionReadView } from "@downcity/agent";
import type { ResourceDependencies } from "./types.js";
import { get_agent_main_workspace_id } from "../runtime/AgentMainWorkspace.js";
import { require_agent_id, require_resource_value, require_workspace_id, ResourceError } from "./ResourceError.js";

const default_chat_key = "desktop.main_chatroom";

/** 三个入口共享的 Session 浏览、执行、停止和归档实现。 */
export class SessionResources {
  /** 宿主存活期间保留分页身份；离线 client 每次用例释放。 */
  private readonly browsers = new Map<string, AgentSessionBrowser>();

  constructor(private readonly dependencies: ResourceDependencies, private readonly agents?: import('./AgentResources.js').AgentResources) {}

  private owner(input: Record<string, unknown>) {
    const agent = this.require_host().city.agents.get(this.agent_id(input));
    if (!agent) throw new ResourceError('resource_not_found', 'Agent not loaded', 3);
    return agent;
  }

  /** 不把模型客户端、凭据或执行配置传给连接方。 */
  async settings(input: Record<string, unknown>) {
    if (input.for_execution === true) return this.dependencies.coordinator.mutate(async () => {
      const session = await this.resolve_session(input);
      await this.require_host().prepare_session?.(this.agent_id(input), session);
      return session_settings(this.owner(input), session);
    });
    const session = await this.control_session(input);
    return session_settings(this.owner(input), session);
  }

  /** 压缩仅在真实工作区启动，执行期间不占用全局写队列。 */
  async compact(input: Record<string, unknown>) {
    const { result } = await this.dependencies.coordinator.mutate(async () => {
      const session = await this.resolve_session(input);
      await this.require_host().prepare_session?.(this.agent_id(input), session);
      return { result: session.compact() };
    });
    return await result;
  }

  /** 每个作用域只进入一次写队列，父级设置也在写入前复核会话地址。 */
  async set_settings(input: Record<string, unknown>) {
    const host = this.require_host();
    const agent_id = this.agent_id(input);
    const { scope = 'session', ...settings } = input.settings as Record<string, unknown>;
    if (scope === 'agent' || scope === 'city') {
      require_resource_value(settings.context_window !== undefined && Object.keys(settings).length === 1, 'session_context_window_invalid');
      const value = read_context_window(settings.context_window ?? undefined) ?? null;
      if (scope === 'agent') {
        if (!this.agents) throw new ResourceError('capability_missing', 'Agent settings unavailable', 5);
        await this.agents.set_context_window(agent_id, value, async () => { await this.resolve_session(input); });
      } else await this.dependencies.coordinator.mutate(async () => {
        await this.resolve_session(input);
        host.settings.context_window = value ?? undefined;
        host.city.set({ context_window: value });
        host.invalidate({ kind: 'settings', id: 'context_window', operation: 'updated' });
      });
    } else {
      require_resource_value(scope === 'session', 'session_settings_scope_invalid');
      await this.dependencies.coordinator.mutate(async () => {
        const session = await this.resolve_session(input);
        await host.prepare_session?.(agent_id, session);
        await apply_session_settings(host, this.owner(input), session, settings as import('@downcity/agent').AgentSessionSettings);
      });
    }
    return this.settings(input);
  }

  /** 重命名只需要已有会话，不切换其工作区。 */
  async rename(input: Record<string, unknown>) {
    return this.dependencies.coordinator.mutate(async () => {
      const session = await this.control_session(input);
      const title = await session.rename(input.title as string);
      this.invalidate(this.agent_id(input));
      return title;
    });
  }

  /** 删除不恢复执行器；先核实持久地址，成功后再释放对应草稿和默认指针。 */
  async remove(input: Record<string, unknown>) {
    return this.dependencies.coordinator.mutate(async () => {
      const agent = this.owner(input);
      const view = await this.read_view(input);
      this.dependencies.coordinator.assert_available(agent.id, view.metadata.workspace_id);
      require_resource_value(!view.archived, 'Archived Session cannot be removed here');
      const removed = await agent.sessions.remove(view.session_id, this.type(input));
      this.invalidate(agent.id);
      return removed;
    });
  }

  /** 分支保留锚点；命名或投影准备失败只撤销本次创建的分支。 */
  async fork(input: Record<string, unknown>) {
    return project_session(await this.fork_info(input), false, this.agent_id(input));
  }

  /** 所有入口共用写队列。原地替换不创建分支，失败时绝不能删除源会话。 */
  async fork_info(input: Record<string, unknown>, options: import('@downcity/agent').AgentSessionForkInput = {}) {
    return this.dependencies.coordinator.mutate(async () => {
      const source = await this.resolve_session(input);
      if (options.replace) {
        try { return await (await source.fork(options)).get_info(); }
        finally { this.invalidate(this.agent_id(input)); }
      }
      const branch = await this.branch(source, input, options.include_message !== false);
      return branch.get_info();
    });
  }

  private async branch(source: AgentSession, input: Record<string, unknown>, include_message: boolean) {
    const agent = this.owner(input);
    const branch = await source.fork({ message_id: input.message_id as string, include_message });
    try {
      if (typeof input.title === 'string') await branch.rename(input.title);
      await this.require_host().prepare_session?.(agent.id, branch);
      return branch;
    } catch (error) {
      await agent.sessions.remove(branch.id, branch.type).catch(() => false);
      throw error;
    } finally { this.invalidate(agent.id); }
  }

  /** 同一次写队列操作覆盖锚点校验、历史变更和受理，不等待模型完成。 */
  async rewrite(input: Record<string, unknown>) {
    validate_resource_input('session.rewrite', input);
    const message = input.message as import('./ChatInbox.js').ChatSubmission;
    const request_id = input.request_id as string;
    const message_id = input.message_id as string;
    return this.dependencies.coordinator.mutate(async () => {
      const agent = this.owner(input);
      const source = await this.resolve_session(input);
      if ((await source.status()).live_execution) throw new ResourceError('resource_busy', 'Session is executing', 4);
      const previous = await this.browser(agent.id).receipt(source.id, source.type, request_id);
      require_resource_value(!previous.accepted, 'Rewrite request already accepted');
      let page = await source.messages();
      let anchor = page.items.find(item => item.message_id === message_id);
      let before = Infinity;
      while (!anchor && page.has_more && page.next_before_sequence !== undefined && page.next_before_sequence < before) {
        before = page.next_before_sequence;
        page = await source.messages({ before_sequence: before });
        anchor = page.items.find(item => item.message_id === message_id);
      }
      require_resource_value(anchor?.role === 'user', 'Visible user message required');
      const allowed = new Set(anchor.parts.flatMap(part => part.type === 'file' ? [part.url] : []));
      if (Array.isArray(message.query)) for (const part of message.query) {
        if (part.type === 'file') require_resource_value(part.url.startsWith('data:') || allowed.has(part.url), 'Attachment does not belong to the message');
      }
      await this.require_host().prepare_session?.(agent.id, source);
      this.check_model(agent.id, source, message);
      const target = input.action === 'fork' ? await this.branch(source, input, false) : source;
      try {
        this.check_model(agent.id, target, message);
        const info = project_session(await target.get_info(), false, agent.id);
        if (target === source) await source.fork({ message_id, include_message: false, replace: true });
        const turn = await this.submit(agent.id, target, message.query, request_id);
        return { session: info, turn_id: turn.id };
      } catch (error) {
        if (target !== source) await agent.sessions.remove(target.id, target.type).catch(() => false);
        throw error;
      } finally { this.invalidate(agent.id); }
    });
  }

  /** 释放快照资源，不操作 Session 生命周期。 */
  async dispose(): Promise<void> {
    const browsers = [...this.browsers.values()]; this.browsers.clear();
    const results = await Promise.allSettled(browsers.map(browser => browser.dispose()));
    const errors = results.filter((result): result is PromiseRejectedResult => result.status === "rejected").map(result => result.reason);
    if (errors.length) throw new AggregateError(errors, "Session browse disposal failed");
  }

  /** 创建明确类型的会话；Chat 使用 Agent 私有目录，Work 要求登记项目。 */
  async create(input: Record<string, unknown>) {
    const { agent_id, info } = await this.create_info(input);
    return { session: project_session(info, false, agent_id) };
  }

  /** IPC 与 HTTP 共用同一写队列和创建事务，各自按协议投影已提交的会话。 */
  async create_info(input: Record<string, unknown>) {
    return this.dependencies.coordinator.mutate(() => this.create_session(input));
  }

  /** 调用方持有资源写队列，默认聊天室选择和新建共用一次写入。 */
  private async create_session(input: Record<string, unknown>) {
    const host = this.require_host();
    const type = this.type(input);
    require_resource_value(type !== "chat" || (input.workspace === undefined && input.workspace_path === undefined), "Chat uses the Agent private Workspace");
    const private_work = type === 'work' && typeof input.agent === 'string' && input.workspace === get_agent_main_workspace_id(input.agent);
    const config = type === 'chat' || private_work ? undefined : await this.resolve_workspace(input);
    require_resource_value(input.agent !== undefined || config?.manager_agent_id !== undefined, "Select an Agent explicitly or configure the Workspace manager before creating work");
    const agent_id = this.agent_id({ ...input, agent: input.agent === undefined ? config?.manager_agent_id : input.agent });
    const agent = this.dependencies.agents.get_summary(agent_id) ? host.city.agents.get(agent_id) : null;
    if (!agent) throw new ResourceError("resource_not_found", `Agent not loaded: ${agent_id}; select an available Agent explicitly`, 3);
    const workspace_id = config?.workspace_id ?? get_agent_main_workspace_id(agent_id);
    const workspace = await this.execution_workspace(agent_id, workspace_id);
    const session = await agent.sessions.create({ workspace, inherit_workspace: false,
      ...(typeof input.title === 'string' ? { title: input.title } : {}), ...(typeof input.type === "string" ? { type: input.type as "chat" | "work" } : {}), ...(typeof input.kind === "string" ? { kind: input.kind } : {}) });
    try {
      await host.prepare_session?.(agent_id, session);
      const info = await session.get_info();
      if (info.workspace_id !== workspace_id || info.type !== type) {
        throw new ResourceError('dependency_conflict', 'Created Session address mismatch', 4);
      }
      return { agent_id, info };
    } catch (error) {
      await agent.sessions.remove(session.id, session.type).catch(() => false);
      throw error;
    } finally { this.invalidate(agent_id); }
  }

  /** 只读查询不创建会话；明确打开时由同一个宿主串行处理所有客户端。 */
  async default_chat(input: Record<string, unknown>) {
    const agent_id = this.agent_id(input);
    const host = this.require_host();
    const browser = this.browser(agent_id);
    const read = async () => {
      const id = await browser.variables.get(default_chat_key);
      if (typeof id !== 'string' || !id || id.trim() !== id) return null;
      try {
        const view = await browser.get(id, 'chat');
        if (view.archived || view.metadata.type !== 'chat' || view.session_id !== id) return null;
        return project_session({ ...view.metadata, id }, false, agent_id);
      } catch (error) {
        if (error instanceof Error && error.message === 'session_not_found') return null;
        throw error;
      }
    };
    return this.dependencies.coordinator.mutate(async () => {
      const current = await read();
      if (current || input.create !== true) return current;
      const agent = host.city.agents.get(agent_id);
      if (!agent) throw new ResourceError('resource_not_found', 'Agent not loaded', 3);
      const previous = await agent.variables.get(default_chat_key);
      const { info } = await this.create_session({ agent: agent_id, type: 'chat', kind: 'desktop' });
      const session = project_session(info, false, agent_id);
      if (await agent.variables.compare_exchange(default_chat_key, previous, session.id)) return session;
      const selected = await read();
      if (!selected) throw new ResourceError('dependency_conflict', 'Default chat changed; reopen the chat', 4);
      return selected;
    });
  }

  /** 只清除被移除的原会话，不覆盖其他客户端刚选出的新会话。 */
  async chat_removed(agent: import('@downcity/agent').Agent, session_id: string) {
    await agent.variables.compare_exchange(default_chat_key, session_id, undefined);
    await this.chat_inbox.remove(agent, session_id);
  }

  /** 目录与工作区活动只使用当前读租约，不创建执行器。 */
  async workspace_activity(input: Record<string, unknown>) {
    return this.browser(this.agent_id(input)).workspace_activity();
  }

  /** 读取当前对话对象，不向本机目录返回外部账号和会话路由。 */
  private chat_subject(agent_id: string, id: string, type: string, kind: string, group_id?: string) {
    if (type !== 'chat') return undefined;
    if (group_id) return { name: this.dependencies.groups?.get(group_id)?.name || group_id };
    if (kind !== 'channel') return undefined;
    const messenger = this.dependencies.host?.city.blocks.get('messenger');
    if (!messenger || !('session_subject' in messenger) || typeof messenger.session_subject !== 'function') return undefined;
    const subject: unknown = messenger.session_subject(agent_id, id);
    if (!subject || typeof subject !== 'object') return undefined;
    if ('name' in subject && typeof subject.name === 'string') return { name: subject.name };
    if ('provider' in subject && typeof subject.provider === 'string') return { provider: subject.provider };
    return undefined;
  }

  /** 保留原始时间戳、层级、分页游标；仅投影已加载会话的执行标记。 */
  async catalog(input: Record<string, unknown>) {
    const agent_id = this.agent_id(input);
    const type = this.type(input);
    const archived = input.archived === true;
    const page = await this.browser(agent_id).list({ type,
      ...(input.limit === undefined ? {} : { limit: integer_option(input.limit, 50, 1, 200) }),
      ...(typeof input.workspace_id === 'string' ? { workspace_id: input.workspace_id } : {}),
      ...(typeof input.cursor === 'string' ? { cursor: input.cursor } : {}),
      ...(typeof input.kind === 'string' ? { kind: input.kind } : {}),
      ...(typeof input.query === 'string' ? { query: input.query } : {}),
    }, archived);
    const agent = archived ? null : this.dependencies.host?.city.agents.get(agent_id);
    const items = await Promise.all(page.items.map(async item => {
      const session = agent?.sessions.peek(item.id, type);
      const executing = !!session && session.kind === item.kind && session.workspace_id === item.workspace_id
        && (await session.status()).state === 'running';
      return { ...item, executing, chat_subject: this.chat_subject(agent_id, item.id, type, item.kind, item.group_id) };
    }));
    return { ...page, items };
  }

  /** 未指定分类时只查活动记录 UUID，置顶失效不能回落到另一条记录。 */
  async record(input: Record<string, unknown>) {
    const agent_id = this.agent_id(input);
    const id = this.session_id(input);
    const view = input.type === undefined && !input.archived
      ? await this.browser(agent_id).get_record(id) : await this.read_view(input);
    const { metadata, archived, session_id } = view;
    if (archived !== (input.archived === true)) throw new Error('session_not_found');
    const session = archived ? undefined : this.dependencies.host?.city.agents.get(agent_id)?.sessions.peek(session_id, metadata.type);
    this.check_address(input, view, session);
    const status = await session?.status();
    const page = input.messages === true ? await view.messages({ detail: 'summary', limit: 50,
      ...(input.before_sequence === undefined ? {} : { before_sequence: integer_option(input.before_sequence, 1, 1, Number.MAX_SAFE_INTEGER) }),
    }) : undefined;
    const context = page && input.before_sequence === undefined ? await view.read_context_usage() : undefined;
    const { type, kind, parent, delegation_depth, parent_session_type, group_id, workspace_id, title,
      created_at, updated_at, last_turn_finished_at, message_count, preview_text, model_label } = metadata;
    return { session_id, archived, status, page, context, metadata: { type, kind, parent, delegation_depth,
      chat_subject: this.chat_subject(agent_id, session_id, type, kind, group_id),
      parent_session_type, group_id, workspace_id, title, created_at, updated_at, last_turn_finished_at,
      message_count, preview_text, model_label } };
  }

  /** 消息、工具、版本必须同时匹配，永不返回原始工具输入和输出。 */
  async tool_detail(input: Record<string, unknown>) {
    const { message_id, part_id, version } = input;
    require_resource_value(typeof message_id === 'string' && message_id.trim() && typeof part_id === 'string' && part_id.trim()
      && typeof version === 'string' && version.trim() && typeof input.type === 'string' && typeof input.archived === 'boolean'
      && typeof input.expected_workspace_id === 'string' && !!input.expected_workspace_id && typeof input.expected_kind === 'string' && !!input.expected_kind,
      'session_part_address_invalid');
    const view = await this.read_view(input);
    const part = await view.part(part_id, message_id);
    if (part.type !== 'tool' || tool_version(part) !== version) throw new Error('session_part_version_conflict');
    return session_tool_detail(part);
  }

  /** active/archived 独立分页；离线只提供首页而不伪造可持续游标。 */
  async list(input: Record<string, unknown>) {
    const agent_id = this.agent_id(input);
    const type = this.type(input);
    const page = await this.browser(agent_id).list({ type, limit: integer_option(input.limit, 50, 1, 200), ...(typeof input.workspace === "string" ? { workspace_id: input.workspace } : {}), ...(typeof input.query === "string" ? { query: input.query } : {}), ...(typeof input.cursor === "string" ? { cursor: input.cursor } : {}), ...(typeof input.kind === "string" ? { kind: input.kind } : {}) }, input.archived === true);
    const runtime = this.dependencies.host?.city.agents.get(agent_id);
    return { ...page, items: await Promise.all(page.items.map(async (info) => ({ ...project_session(info, input.archived === true, agent_id), ...(info.archived_at !== undefined ? { archived_at: info.archived_at } : {}), runtime: await this.observe(runtime?.sessions.peek(info.id, type)) }))), pagination_available: true, next_cursor: page.next_cursor ?? null };
  }

  /** 历史/归档/孤儿会话均可读取，当前状态只观察已有内存实例。 */
  async get(input: Record<string, unknown>) {
    const agent_id = this.agent_id(input);
    const type = this.type(input);
    const session_id = this.session_id(input);
    const view = await this.read_view(input);
    const metadata = { ...view.metadata, id: view.session_id };
    const cached = view.archived ? undefined : this.dependencies.host?.city.agents.get(agent_id)?.sessions.peek(session_id, type);
    return { session: project_session(metadata, view.archived, agent_id), runtime: await this.observe(cached), pending_interaction_count: (await view.interactions()).length };
  }

  /** canonical Message 页；直接贯通 SDK 解码，不展开附件。 */
  async history(input: Record<string, unknown>) {
    const view = await this.read_view(input);
    return await view.messages({ limit: integer_option(input.limit, 50, 1, 200), ...(input.before_sequence !== undefined ? { before_sequence: integer_option(input.before_sequence, 1, 1, Number.MAX_SAFE_INTEGER) } : {}) });
  }

  /** 订阅持久身份，不排入创建者持有的写队列，也不为历史浏览加载执行器。 */
  async watch(input: Record<string, unknown>, subscriber: SessionMutationSubscriber) {
    require_resource_value(input.archived !== true, 'Archived Sessions cannot be watched');
    const view = await this.read_view(input);
    const { workspace_id, kind } = view.metadata;
    if (view.archived || !workspace_id) throw new ResourceError('dependency_conflict', 'Session unavailable', 4);
    await this.validate_workspace(input, workspace_id);
    const agent = this.owner(input);
    this.dependencies.coordinator.assert_available(agent.id, workspace_id);
    const type = this.type(input);
    this.check_address(input, view, agent.sessions.peek(view.session_id, type));
    return agent.sessions.on_attached(view.session_id, type, session => session.subscribe(event => {
      if (session.workspace_id === workspace_id && session.kind === kind) return subscriber(event);
    }));
  }

  /** 已加载实例与持久化地址必须一致；检查身份无需访问项目目录。 */
  private check_address(input: Record<string, unknown>, view: SessionReadView, session?: AgentSession): void {
    const { workspace_id, kind } = view.metadata;
    // 释放中的项目拒绝新读取。登记已删除后，只读历史仍属于原 Agent。
    const { coordinator, workspaces } = this.dependencies;
    if (workspace_id && coordinator.blocked_workspaces.has(workspace_id) && workspaces?.get(workspace_id)) {
      coordinator.assert_available(undefined, workspace_id);
    }
    if ((input.expected_workspace_id !== undefined && input.expected_workspace_id !== workspace_id)
      || (input.expected_kind !== undefined && input.expected_kind !== kind)
      || (session && (session.workspace_id !== workspace_id || session.kind !== kind))) {
      throw new ResourceError("dependency_conflict", "Session address changed; refresh before continuing", 4);
    }
  }

  /** 已运行的 Session 按原地址控制，不因项目目录移动而重建执行环境。 */
  private async control_session(input: Record<string, unknown>, existing_only = false) {
    const agent_id = this.agent_id(input);
    const id = this.session_id(input);
    const type = this.type(input);
    const session = this.require_host().city.agents.get(agent_id)?.sessions.peek(id, type);
    if (!session) {
      if (existing_only) throw new ResourceError("dependency_conflict", "Session is no longer active", 4);
      return this.resolve_session(input);
    }
    const view = await this.browser(agent_id).get(id, type);
    this.check_address(input, view, session);
    const workspace_id = view.metadata.workspace_id;
    if (view.archived || !workspace_id) throw new ResourceError("dependency_conflict", "Session unavailable", 4);
    await this.validate_workspace(input, workspace_id);
    this.dependencies.coordinator.assert_available(agent_id, workspace_id);
    return session;
  }

  /** 读取当前执行者的完整状态，包含正在等待的 Turn。 */
  async status(input: Record<string, unknown>) {
    const session = await this.dependencies.coordinator.mutate(() => this.control_session(input));
    return session.status();
  }

  /** 读取待处理交互，不消费请求。 */
  async interactions(input: Record<string, unknown>) {
    const session = await this.dependencies.coordinator.mutate(() => this.control_session(input));
    return session.interactions();
  }

  /** 响应只交给持有等待者的原实例，最终快照校验在 Session 串行队列内完成。 */
  async respond(input: Record<string, unknown>) {
    const session = await this.dependencies.coordinator.mutate(() => this.control_session(input, true));
    return session.respond(input.answer as Parameters<AgentSession['respond']>[0]);
  }

  /** 私密入口只确认提交，禁止将原始结果或异常传回管理通道。 */
  async submit_private_question(input: Record<string, unknown>) {
    try {
      const session = await this.dependencies.coordinator.mutate(() => this.control_session(input, true));
      await session.submit_private_question(input.answer as Parameters<AgentSession['respond']>[0]);
      return null;
    } catch {
      throw new ResourceError("submission_failed", "Private answer submission failed", 4);
    }
  }

  private async resolve_session(input: Record<string, unknown>, expected?: import('./ChatInbox.js').ChatEntry) {
    const agent_id = this.agent_id(input);
    const session_id = this.session_id(input);
    const type = this.type(input);
    const host = this.require_host();
    const view = await this.browser(agent_id).get(session_id, type);
    if (view.archived) throw new ResourceError("dependency_conflict", "Archived Sessions cannot execute", 4);
    const workspace_id = view.metadata.workspace_id;
    this.check_address(input, view);
    if (expected && (expected.workspace_id !== workspace_id || expected.session_kind !== view.metadata.kind)) {
      throw new ResourceError('dependency_conflict', 'Chat address changed', 4);
    }
    if (!workspace_id) throw new ResourceError("workspace_missing", "Session has no Workspace", 4);
    await this.validate_workspace(input, workspace_id);
    const agent = host.city.agents.get(agent_id);
    if (!agent) throw new ResourceError("resource_not_found", `Agent not loaded: ${agent_id}`, 3);
    const workspace = await this.execution_workspace(agent_id, workspace_id);
    return await agent.sessions.get(session_id, type, { workspace });
  }

  /** 独立进程只恢复已经校验并保存的消息；编辑器文档本身不作为可执行输入。 */
  readonly chat_inbox = new ChatInbox(agent_id => path.join(this.dependencies.root_path, "agents", agent_id, "chat-inbox"), async (entry, persist, queued, saved) => {
    if (!saved || !entry.request_id?.trim()) throw new Error('Invalid Chat submission');
    require_session_message(saved);
    const { agent_id, session_id, request_id } = entry;
    // 串行保护定位与落盘，不在写锁内等待 Session 消费或模型返回。
    const delivery = await this.dependencies.coordinator.mutate(async () => {
      if ((await this.browser(agent_id).receipt(session_id, 'chat', request_id)).accepted) {
        await this.read_view({ agent: agent_id, type: 'chat', session_id,
          expected_workspace_id: entry.workspace_id, expected_kind: entry.session_kind });
        return;
      }
      const session = await this.resolve_session({ agent: agent_id, type: 'chat', session_id }, entry);
      await this.require_host().prepare_session?.(agent_id, session);
      this.check_model(agent_id, session, saved);
      await persist(saved);
      this.check_model(agent_id, session, saved);
      return { accepted: this.submit(agent_id, session, saved.query, request_id, queued) };
    });
    await delivery?.accepted;
  }, entry => this.dependencies.host?.delivery_failed?.(entry), entry => entry.submission !== undefined);

  /** 只读待投递快照；正文由 City 从自己的 Agent 目录加载。 */
  async pending(input: Record<string, unknown>) {
    require_resource_value(input.archived !== true, 'Only active Chat drafts are available');
    const view = await this.read_view(input);
    if (this.type(input) !== 'chat') return [];
    const agent_id = this.agent_id(input);
    const browser = this.browser(agent_id);
    const items = await this.chat_inbox.snapshot(agent_id, key => browser.variables.get(key), view.session_id);
    return items.filter(item => item.workspace_id === view.metadata.workspace_id && item.session_kind === view.metadata.kind);
  }

  /** 仅在宿主排队；同一 Session 的新请求与启动恢复共享 FIFO。 */
  async enqueue(input: Record<string, unknown>) {
    validate_resource_input('session.enqueue', input);
    const host = this.require_host();
    const agent_id = this.agent_id(input);
    const agent = host.city.agents.get(agent_id);
    if (!agent) throw new ResourceError('resource_not_found', 'Agent not loaded', 3);
    const request_id = input.request_id as string;
    await this.chat_inbox.send(agent, {
      agent_id, session_id: this.session_id(input), request_id,
      workspace_id: input.expected_workspace_id as string, session_kind: input.expected_kind as string,
      input: input.draft as Record<string, unknown>, created_at: Date.now(),
    }, input.message as import('./ChatInbox.js').ChatSubmission, host.chat_ready);
    return { request_id };
  }

  /** 恢复与首次提交都在入队前核对实际模型及继承账号。 */
  private check_model(agent_id: string, session: AgentSession, saved: import('./ChatInbox.js').ChatSubmission): void {
    const model = session.get('model');
    const inherited = session.get('model_config').source === '@agent'
      ? this.require_host().city.agents.get(agent_id)?.model?.binding_id : undefined;
    if (!model || !same_model(model.model_reference, saved.model) || (model.binding_id ?? inherited) !== saved.binding_id) {
      throw new ResourceError('dependency_conflict', 'Session model identity changed', 4);
    }
  }

  /** 在发布管理地址前恢复，按原请求身份串行至入队。 */
  async resume_chat(agent: import('@downcity/agent').Agent): Promise<void> {
    await this.chat_inbox.resume(agent);
  }

  /** 已完成模型和地址校验的本机输入。回执仅确认受理，连接关闭后执行仍由 Session 持有。 */
  async submit(agent_id: string, session: AgentSession, query: import('@downcity/agent').AgentSessionPromptInput['query'],
    request_id?: string, on_queued?: () => void, user_id = 'local') {
    const handle = await session.prompt({ actor: { kind: 'user', user_id }, query, request_id },
      on_queued ? { on_queued, resume_interrupted: false } : undefined);
    // 不等待完成的调用也必须观察拒绝，避免后台失败成为宿主的未处理异常。
    void handle.finished.catch(() => undefined);
    this.invalidate(agent_id);
    return handle;
  }

  /** 只重试原失败步骤。协调器只保护会话定位，不占用整个模型执行期间的写队列。 */
  async retry_model_step(input: Record<string, unknown>) {
    const { message_id, error_part_id } = input;
    require_resource_value(typeof message_id === 'string' && message_id.trim(), 'message_id is required');
    require_resource_value(typeof error_part_id === 'string' && error_part_id.trim(), 'error_part_id is required');
    const agent_id = this.agent_id(input);
    const session = await this.dependencies.coordinator.mutate(async () => {
      const target = await this.resolve_session(input);
      await this.require_host().prepare_session?.(agent_id, target);
      return target;
    });
    try { return await session.retry_model_step({ message_id, error_part_id }); }
    finally { this.invalidate(agent_id); }
  }

  /** SessionCommands 已验证文件名、内容和总预算；只生成 Data URL，不接收路径。 */
  async send_files(input: Record<string, unknown>, user_id: string) {
    const files = input.files as Parameters<SessionCommands['send_files']>[1];
    const text = input.text as string;
    const query = files.map(({ name, content_base64 }) => {
      const media_type = detect_file_mime_type(name) ?? 'application/octet-stream';
      return { type: 'file' as const, filename: name, media_type, url: `data:${media_type};base64,${content_base64}` };
    });
    return this.send_query({ ...input, no_wait: true }, user_id, text.trim() ? [{ type: 'text', text }, ...query] : query);
  }

  /** 只读租约读取，不启动执行器，也不暴露原始文件路径。 */
  async read_file(input: Record<string, unknown>) {
    const agent_id = this.agent_id(input);
    const session_id = this.session_id(input);
    const type = this.type(input);
    const browser = this.browser(agent_id);
    this.check_address(input, await browser.get(session_id, type));
    return browser.read_attachment(session_id, type, input.message_id as string, input.part_id as string, session_file_limit);
  }

  /** 接收与完成分开，no_wait 关闭客户端后由宿主持有执行。 */
  async send(input: Record<string, unknown>, user_id = 'local', signal?: AbortSignal) {
    const message = input.message;
    require_session_message(message);
    return this.send_query(input, user_id, typeof message === 'string' ? message : message.query,
      typeof message === 'string' ? undefined : message, signal);
  }

  /** 文本和附件共享地址校验、请求身份、宿主提交和回执生命周期。 */
  private async send_query(input: Record<string, unknown>, user_id: string, query: Parameters<SessionResources['submit']>[2], saved?: import('./ChatInbox.js').ChatSubmission, signal?: AbortSignal) {
    const agent_id = this.agent_id(input);
    const type = this.type(input);
    const session_id = this.session_id(input);
    const request_id = input.request_id === undefined ? randomUUID() : String(input.request_id);
    require_resource_value(request_id.trim(), "request_id must not be empty");
    const host = this.require_host();
    const receipt = await this.dependencies.coordinator.mutate(async () => {
      const session = await this.resolve_session(input);
      await host.prepare_session?.(agent_id, session);
      if (!session.get("model")) throw new ResourceError("validation_error", "Configure the Agent model before sending", 2);
      if (saved) this.check_model(agent_id, session, saved);
      const handle = await this.submit(agent_id, session, query, scoped_request_id(user_id, request_id), undefined, user_id);
      return { session, handle };
    });
    const data = { session_address: { agent_id, type, session_id }, request_id, turn_id: receipt.handle.id, accepted: true, completed: false, result: null as unknown };
    if (input.no_wait) return data;
    const timeout_ms = integer_option(input.wait_timeout_ms, 300_000, 1, Number.MAX_SAFE_INTEGER);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let interval: ReturnType<typeof setInterval> | undefined;
    // 接收事务已提交。停机只结束回执等待，绝不重新提交或丢弃请求身份。
    let stop_waiting: () => void = () => {};
    try {
      const interrupted = new Promise<never>((_resolve, reject) => {
        stop_waiting = () => reject(new ResourceError('runtime_closing', 'City stopped waiting for the accepted turn', 5, false, data));
        if (signal?.aborted) return stop_waiting();
        signal?.addEventListener('abort', stop_waiting, { once: true });
        timer = setTimeout(() => reject(new ResourceError("operation_timeout", "Turn wait timed out; execution continues in the host", 7, false, data)), timeout_ms);
        let checking = false;
        interval = setInterval(() => {
          if (checking) return;
          checking = true;
          void receipt.session.interactions().then((interactions) => {
            if (interactions.length) reject(new ResourceError("interaction_required", "Turn is waiting for user interaction in the host", 4, false, { ...data, interaction_id: interactions[0]!.interaction_id, interaction_type: interactions[0]!.type }));
          }).catch(reject).finally(() => { checking = false; });
        }, 250);
      });
      const result = await Promise.race([receipt.handle.finished, interrupted]);
      const completed = { ...data, completed: true, result };
      if (!result.success) throw new ResourceError("turn_failed", result.error ?? "Turn failed or was stopped", 8, false, completed);
      return completed;
    } finally {
      signal?.removeEventListener('abort', stop_waiting);
      clearTimeout(timer);
      clearInterval(interval);
    }
  }

  /** 断线恢复只读事实；与输入接收串行，避免把尚在接收中的请求误判未接收。 */
  async receipt(input: Record<string, unknown>, user_id = 'local') {
    const agent_id = this.agent_id(input);
    const type = this.type(input);
    const session_id = this.session_id(input);
    require_resource_value(typeof input.request_id === "string" && input.request_id.trim(), "request_id is required");
    const request_id = input.request_id;
    return await this.dependencies.coordinator.mutate(async () => {
      if (input.expected_workspace_id !== undefined || input.expected_kind !== undefined) await this.read_view(input);
      const receipt = await this.browser(agent_id).receipt(session_id, type, scoped_request_id(user_id, request_id), user_id);
      const cached = this.dependencies.host?.city.agents.get(agent_id)?.sessions.peek(session_id, type);
      const status = await cached?.status();
      return { ...receipt, session_address: { agent_id, type, session_id }, request_id, execution_state: receipt.completed ? "completed" : !receipt.accepted ? "not_found" : status?.live_execution && status.active_turn_id === receipt.turn_id ? "running" : "interrupted" };
    });
  }

  /** 默认先读取当前 Turn，再条件停止；从未加载的空闲历史无需恢复。 */
  async stop(input: Record<string, unknown>) {
    const agent_id = this.agent_id(input);
    const type = this.type(input);
    const session_id = this.session_id(input);
    const host = this.require_host();
    const view = await this.browser(agent_id).get(session_id, type);
    const session = host.city.agents.get(agent_id)?.sessions.peek(session_id, type);
    this.check_address(input, view, session);
    if (!session) return { stopped: false, turn_id: null, cancelled_queued_prompts: 0, reason: "idle" };
    const status = await session.status();
    const expected = typeof input.turn_id === "string" ? input.turn_id : status.active_turn_id;
    if (expected && expected !== status.active_turn_id) throw new ResourceError("turn_changed", "Current Turn changed; refresh before stopping", 4);
    if (!expected) return { stopped: false, turn_id: null, cancelled_queued_prompts: 0, reason: "idle" };
    const supplied = input.expected_message;
    if (supplied !== undefined && (!supplied || typeof supplied !== "object" || !("message_id" in supplied)
      || !("revision" in supplied) || typeof supplied.message_id !== "string" || !Number.isSafeInteger(supplied.revision))) {
      throw new ResourceError("invalid_input", "expected_message requires message_id and revision", 2);
    }
    // 显式 turn_id 不自动补成新检查点；无目标的宿主操作按当前状态捕获可见消息。
    const message = typeof input.turn_id === "string" ? undefined : (await session.messages()).items
      .filter(message => message.role === "agent" && message.turn_id === expected).at(-1);
    const checkpoint = supplied as import("@downcity/type").SessionMessageCheckpoint | undefined
      ?? (message ? { message_id: message.message_id, revision: message.revision } : undefined);
    return await session.stop(expected, checkpoint);
  }

  /** 独立注册，确保不支持地址核对的宿主在写入前拒绝调用。 */
  async archive_checked(input: Record<string, unknown>) {
    const expected = [input.expected_workspace_id, input.expected_kind].filter(value => value !== undefined);
    require_resource_value(expected.length && expected.every(value => typeof value === 'string' && value.trim()), 'Expected archive root address');
    return this.archive(input);
  }

  /** 归档递归由 SDK 负责；失败明确表示可能部分提交，不承诺原子回滚。 */
  async archive(input: Record<string, unknown>, assert_access?: (workspace_id: string) => void) {
    const agent_id = this.agent_id(input);
    const type = this.type(input);
    const session_id = this.session_id(input);
    const host = this.require_host();
    return await this.dependencies.coordinator.mutate(async () => {
      const agent = host.city.agents.get(agent_id);
      if (!agent) throw new ResourceError("resource_not_found", `Agent not loaded: ${agent_id}`, 3);
      try {
        const root_result = await agent.sessions.archive({ id: session_id, type,
          ...(typeof input.expected_workspace_id === 'string' ? { expected_workspace_id: input.expected_workspace_id } : {}),
          ...(typeof input.expected_kind === 'string' ? { expected_kind: input.expected_kind } : {}),
          ...(typeof input.operation_id === "string" ? { operation_id: input.operation_id } : {}),
          ...(typeof input.root_session_id === "string" ? { root_session_id: input.root_session_id } : {}),
        }, assert_access);
        // 重试可能只读取既有归档回执，此时集合不会再次发出移除事件。
        if (type === 'chat' && !root_result.changed && !root_result.superseded) await this.chat_removed(agent, session_id);
        return { session_address: { agent_id, type, session_id }, root_result, changed: root_result.changed ?? false };
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "session_busy") throw new ResourceError("resource_busy", error.message, 4);
        const handle = error as { operation_id?: string; root_session_id?: string; plan_fingerprint?: string };
        if (error instanceof Error && "code" in error && error.code === "session_archive_address_conflict") {
          throw new ResourceError("dependency_conflict", "Session address changed; refresh the directory before archiving", 4, false, {
            session_address: { agent_id, type, session_id }, operation_id: handle.operation_id,
            root_session_id: handle.root_session_id, plan_fingerprint: handle.plan_fingerprint,
          });
        }
        throw new ResourceError("partial_failure", "Session archive incomplete; resume the original operation_id", 9, false, {
          partial_state: "unknown", session_address: { agent_id, type, session_id }, operation_id: handle.operation_id,
          root_session_id: handle.root_session_id, plan_fingerprint: handle.plan_fingerprint,
        });
      } finally { this.invalidate(agent_id); }
    });
  }

  private browser(agent_id: string): AgentSessionBrowser {
    this.dependencies.coordinator.assert_available(agent_id);
    if (!this.dependencies.agents.get_summary(agent_id)) throw new ResourceError("resource_not_found", `Agent not found: ${agent_id}`, 3);
    let browser = this.browsers.get(agent_id);
    if (!browser) {
      browser = new AgentSessionBrowser({ agent_id, summarize: this.dependencies.host?.summarize_tool ?? session_tool_summary, storage_root_path: path.join(this.dependencies.root_path, "agents", agent_id), immutable: this.dependencies.immutable });
      this.browsers.set(agent_id, browser);
    }
    return browser;
  }

  /** 归档参数必须显式携带稳定UUID；活动请求不回落归档。 */
  private async read_view(input: Record<string, unknown>): Promise<SessionReadView> {
    const browser = this.browser(this.agent_id(input));
    if (input.archived === true) {
      const archived = await browser.get_archived({ session_id: this.session_id(input),
        ...(typeof input.type === "string" ? { type: this.type(input) } : {}),
      });
      this.check_address(input, archived);
      return archived;
    }
    const view = await browser.get(this.session_id(input), this.type(input));
    this.check_address(input, view);
    return view;
  }

  private invalidate(agent_id: string): void { this.browsers.get(agent_id)?.invalidate(); }
  private agent_id(input: Record<string, unknown>): string { require_agent_id(input.agent); return input.agent; }
  private session_id(input: Record<string, unknown>): string { require_resource_value(typeof input.session_id === "string" && input.session_id.trim(), "A complete Session ID is required"); return input.session_id; }
  private type(input: Record<string, unknown>): string { const type = input.type ?? "work"; require_resource_value(type === "chat" || type === "work", "type must be chat or work"); return type; }
  private require_host() { if (!this.dependencies.host) throw new ResourceError("host_offline", "Start City explicitly before Session execution or lifecycle operations", 5); return this.dependencies.host; }

  private async resolve_workspace(input: Record<string, unknown>) {
    require_resource_value(!(input.workspace !== undefined && input.workspace_path !== undefined), "workspace and workspace_path are mutually exclusive");
    let config;
    if (input.workspace !== undefined) { require_workspace_id(input.workspace); config = this.dependencies.workspaces?.get(input.workspace); }
    else if (typeof input.workspace_path === "string") config = this.dependencies.workspaces?.get_by_path(await fs.realpath(path.resolve(input.workspace_path)));
    else throw new ResourceError("usage_error", "An explicit Workspace is required", 2);
    if (!config) throw new ResourceError("workspace_missing", "Workspace is not registered", 4);
    return config;
  }

  /** 私有 Chat 目录只允许所属 Agent；项目目录仍由 Repository 校验。 */
  private async execution_workspace(agent_id: string, workspace_id: string) {
    const host = this.require_host();
    if (workspace_id === get_agent_main_workspace_id(agent_id)) {
      this.dependencies.coordinator.assert_available(agent_id, workspace_id);
      if (!host.resolve_chat_workspace) throw new ResourceError("capability_missing", "Current host cannot assemble Chat Workspaces", 5);
      return await host.resolve_chat_workspace(agent_id);
    }
    const config = this.dependencies.workspaces?.get(workspace_id);
    if (!config) throw new ResourceError("workspace_missing", "Session Workspace must be registered before execution", 4);
    this.dependencies.coordinator.assert_available(agent_id, workspace_id);
    return await host.resolve_workspace(config);
  }

  private async validate_workspace(input: Record<string, unknown>, workspace_id: string): Promise<void> {
    if (input.workspace !== undefined || input.workspace_path !== undefined) {
      if ((await this.resolve_workspace(input)).workspace_id !== workspace_id) throw new ResourceError("dependency_conflict", "Workspace does not match the persisted Session directory", 4);
    }
  }

  private async observe(session?: AgentSession) {
    if (!this.dependencies.host) return { state: "unknown", active_turn_id: null, observed_at: new Date().toISOString() };
    const status = await session?.status();
    return { state: status?.state ?? "idle", active_turn_id: status?.active_turn_id ?? null, observed_at: new Date().toISOString() };
  }
}

/** SDK 时间戳只在资源 DTO 边界转换，canonical history 保持原格式。 */
function project_session(info: Pick<AgentSessionInfo, "id" | "type" | "kind"> & Partial<AgentSessionInfo>, archived: boolean, agent_id: string) {
  return { agent_id, id: info.id, type: info.type, kind: info.kind, ...(info.parent ? { parent: info.parent } : {}), workspace_id: info.workspace_id ?? null, title: info.title ?? null, preview_text: info.preview_text ?? null, message_count: info.message_count ?? 0, model_label: info.model_label ?? null, created_at: info.created_at === undefined ? null : new Date(info.created_at).toISOString(), updated_at: info.updated_at === undefined ? null : new Date(info.updated_at).toISOString(), timezone: info.timezone ?? null, archived };
}

/** 严格参数校验，不静默截断页数或超时。 */
function integer_option(value: unknown, fallback: number, minimum: number, maximum: number): number {
  if (value === undefined) return fallback;
  const numeric = Number(value);
  require_resource_value(Number.isSafeInteger(numeric) && numeric >= minimum && numeric <= maximum, `Expected an integer between ${minimum} and ${maximum}`);
  return numeric;
}

/** 隔离不同连接身份的幂等键；原始请求标识只用于向各自的调用方回执。 */
function scoped_request_id(user_id: string, request_id: string) {
  return user_id === 'local' ? request_id : createHash('sha256').update(JSON.stringify([user_id, request_id])).digest('hex');
}
