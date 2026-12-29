/** 本机群聊操作。浏览只访问持久化视图，执行按原 Workspace 恢复，控制操作仅使用存活实例。 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { Group, GroupEvent, GroupMessage, GroupMessagePageInput, GroupPromptInput, GroupSessionSummary, RespondSessionInteractionInput } from '@downcity/agent';
import { group_sessions } from './GroupMethods.js';
import type { ResourceDependencies } from './types.js';
import { require_resource_value, ResourceError } from './ResourceError.js';
import { require_message_query, require_interaction_answer } from './ResourceInput.js';

/** 只传群共享事件，成员的私人执行上下文不出宿主。 */
export interface GroupChange {
  /** 事件所属群聊。 */
  session_id: string;
  /** 群中公开的消息、预览、标题、成员状态或交互请求。 */
  event: GroupEvent;
}

/** 只允许读取明确的群聊身份，不接受路径或空白别名。 */
function identity(value: unknown): string {
  require_resource_value(typeof value === 'string' && value.trim() && value === value.trim() && !/[\\/\0]/u.test(value) && value !== '.' && value !== '..', 'Invalid group or session ID');
  return value;
}

/** 共享消息的重试摘要仅用于宿主幂等校验。 */
function project({ input_digest: _, ...message }: GroupMessage): GroupMessage { return message; }

/** 对应 SDK 的 city.groups.sessions(id)，操作与群定义删除共用写队列。 */
export class GroupSessionResources {
  constructor(private readonly dependencies: ResourceDependencies) {}

  private group(id: unknown) {
    const key = identity(id);
    const group = this.dependencies.host?.city.groups.get(key);
    if (!group || !this.dependencies.groups?.get(key)) throw new ResourceError('resource_not_found', 'Group not found', 3);
    return group;
  }

  watch(input: Record<string, unknown>, receive: (change: GroupChange) => void) {
    const group = this.group(input.id);
    return group.sessions.on_event((session_id, event) => receive({ session_id,
      event: event.type === 'message' ? { type: 'message', message: project(event.message) } : event }));
  }

  private async source(group: Group, session_id: string) {
    const source = await group.get_session_store().read_session_metadata(session_id);
    if (!source || source.archived || source.metadata.group_id !== group.id || source.metadata.session_id !== session_id) {
      throw new ResourceError('resource_not_found', 'GroupSession missing or archived', 3);
    }
    return source.metadata;
  }

  private async workspace(group: Group, id?: string) {
    if (!id) return undefined;
    const { host, root_path, workspaces } = this.dependencies;
    if (!host) throw new ResourceError('capability_missing', 'Local City required', 5);
    if (id.startsWith('group-main:')) {
      require_resource_value(id === `group-main:${group.id}`, 'Group Workspace mismatch');
      const workspace_path = path.join(root_path, 'groups', encodeURIComponent(group.id), 'main');
      await mkdir(workspace_path, { recursive: true, mode: 0o700 });
      return host.resolve_workspace({ workspace_id: id, workspace_path, name: `${group.id} main`, created_at: '', updated_at: '' });
    }
    const config = workspaces?.get(id);
    if (!config) throw new ResourceError('workspace_missing', 'Original Workspace is unavailable; restore it before execution', 4);
    return host.resolve_workspace(config);
  }

  async messages(id: string, session_id: string, input: GroupMessagePageInput) {
    const group = this.group(id);
    await this.source(group, identity(session_id));
    const page = await group.get_session_store().session(session_id).list_messages_page(input);
    return { ...page, session_id, messages: page.messages.map(message => ({ ...project(message),
      ...(message.failure ? { failure: { ...message.failure, retryable: group.sessions.can_retry_member(session_id, message.id) } } : {}),
    })) };
  }

  async send(group: Group, session_id: string, message: GroupPromptInput) {
    require_resource_value(group.members.length, 'Add a Group member before sending messages');
    const session = await this.restore(group, session_id);
    const { turn_id } = await session.prompt(message);
    const posted = (await session.messages()).find(item => item.turn_id === turn_id && item.sender_type === 'user');
    return { turn_id, message: posted && project(posted) };
  }

  private async restore(group: Group, session_id: string) {
    const source = await this.source(group, session_id);
    const workspace = await this.workspace(group, source.workspace_id);
    const session = await group.sessions.get(session_id, { workspace });
    if (!session) throw new ResourceError('resource_not_found', 'GroupSession not found', 3);
    return session;
  }

  /** 每次调用绑定已校验的群身份。控制操作不排队，写操作入队后才解析群对象。 */
  operations(id: string) {
    const active = (session_id: string) => {
      const session = this.group(id).sessions.peek(session_id);
      if (!session) throw new ResourceError('dependency_conflict', 'GroupSession no longer active', 4);
      return session;
    };
    const mutate = <T>(run: (group: Group) => Promise<T>) =>
      this.dependencies.coordinator.mutate(() => run(this.group(id)));
    const changed = () => this.dependencies.host!.invalidate({ kind: 'group', id, operation: 'updated' });
    return {
      messages: async (session_id: string, { before, limit }: GroupMessagePageInput = {}) => {
        require_resource_value(before === undefined || typeof before === 'string', 'Invalid cursor');
        require_resource_value(limit === undefined || (typeof limit === 'number' && Number.isInteger(limit) && limit > 0 && limit <= 100), 'Invalid page size');
        return this.messages(id, session_id, { before, limit });
      },
      archived: async (): Promise<GroupSessionSummary[]> => [...await this.group(id).sessions.archived()],
      stop: async (session_id: string): Promise<void> => { await active(session_id).stop(); },
      retry_member: async (session_id: string, message_id: string): Promise<void> => {
        await active(session_id).retry_member(identity(message_id));
      },
      respond: async (session_id: string, answer: RespondSessionInteractionInput): Promise<void> => {
        const session = active(session_id);
        require_interaction_answer(answer);
        await session.respond_interaction(answer);
      },
      submit_private_question: async (session_id: string, answer: RespondSessionInteractionInput) => {
        const session = active(session_id);
        require_interaction_answer(answer);
        try { await session.submit_private_question(answer); }
        catch { throw new ResourceError('submission_failed', 'Private answer submission failed', 4); }
      },
      self: () => mutate(async group => {
        const existing = await group.get_session_store().read_session_metadata(id);
        if (existing) { await this.source(group, id); return id; }
        const session = await group.sessions.self({ workspace: await this.workspace(group, `group-main:${id}`) });
        changed(); return session.id;
      }),
      create: (workspace_id?: string) => mutate(async group => {
        const workspace = await this.workspace(group, workspace_id === undefined ? undefined : identity(workspace_id));
        const session = await group.sessions.create({ workspace });
        changed(); return session.id;
      }),
      send: (session_id: string, message: GroupPromptInput) => mutate(async group => {
        require_message_query(message?.query);
        require_resource_value(message.request_id === undefined || (typeof message.request_id === 'string' && message.request_id.trim()), 'Invalid request ID');
        require_resource_value(message.mentions === undefined || (Array.isArray(message.mentions) && message.mentions.every(item => typeof item?.agent_id === 'string' && typeof item.name === 'string')), 'Invalid mentions');
        return this.send(group, session_id, message);
      }),
      rename: (session_id: string, title: string) => mutate(async group => {
        require_resource_value(typeof title === 'string' && title.trim(), 'Title required');
        const result = await (await this.restore(group, session_id)).rename(title);
        changed(); return result;
      }),
      archive: (session_id: string) => mutate(async group => {
        await this.source(group, session_id);
        await group.sessions.archive(session_id);
        changed();
      }),
      remove: (session_id: string) => mutate(async group => {
        const source = await this.source(group, session_id);
        await group.sessions.remove(session_id, { workspace: await this.workspace(group, source.workspace_id) });
        changed();
      }),
      clean_archive: () => mutate(async group => (await group.sessions.clean_archive()).removed_session_ids.length),
    };
  }

  async dispatch(method: string, input: Record<string, unknown>) {
    const id = identity(input.id);
    const name = group_sessions.names.find(key => key === method);
    if (!name) throw new ResourceError('capability_missing', 'Unknown group session operation', 5);
    if (group_sessions.requires_session(name)) identity(input.session_id);
    return group_sessions.invoke(this.operations(id), name, name === 'messages' ? { ...input, page: input } : input);
  }
}
