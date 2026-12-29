/** 本机 City 归档管理。列表仅取摘要，历史按页读取，变更交给原所有者。 */
import type { ResourceDependencies } from './types.js';
import { ResourceError, require_resource_value } from './ResourceError.js';

/** 时间戳区分同一个会话的不同归档操作。 */
export interface ArchiveAddress {
  /** 区分同名的个人与群聊所有者。 */
  owner_type: 'agent' | 'group';
  /** 原始所有者标识。 */
  owner_id: string;
  /** 原始会话 ID。 */
  session_id: string;
  /** 本次归档的毫秒时间戳。 */
  archived_at: number;
}

/** 列表显示字段不参与寻址。 */
export interface ArchiveEntry extends ArchiveAddress {
  /** 当前所属 Agent 或 Group 的名称。 */
  owner_name: string;
  /** 会话标题。 */
  title: string;
}

/** 入口校验，不采信客户端的标题和名称。 */
function address(value: unknown): ArchiveAddress {
  const item = value as ArchiveAddress;
  require_resource_value(item && (item.owner_type === 'agent' || item.owner_type === 'group') &&
    typeof item.owner_id === 'string' && item.owner_id && typeof item.session_id === 'string' && item.session_id &&
    Number.isSafeInteger(item.archived_at) && item.archived_at >= 0, 'Invalid archive address');
  return item;
}

/** 列表与清理覆盖相同的所有者，包括暂时不可用的配置项。 */
export class SessionArchives {
  constructor(private readonly dependencies: ResourceDependencies) {}

  private get city() {
    const host = this.dependencies.host;
    if (!host) throw new ResourceError('capability_missing', 'Local City required', 5);
    return host.city;
  }

  private owners() {
    const { agents, groups } = this.dependencies;
    const city = this.city;
    const names = new Map(agents.list().map(item => [item.agent_id, item.name]));
    const group_names = new Map((groups?.list() ?? []).map(item => [item.group_id, item.name]));
    const agent_ids = new Set([...names.keys(), ...city.agents.list().map(item => item.id)]);
    const group_ids = new Set([...group_names.keys(), ...city.groups.list().map(item => item.id)]);
    return [
      ...Array.from(agent_ids, id => ({ owner_type: 'agent' as const, owner_id: id, owner_name: names.get(id) || id, owner: city.agents.get(id) })),
      ...Array.from(group_ids, id => ({ owner_type: 'group' as const, owner_id: id, owner_name: group_names.get(id) || id, owner: city.groups.get(id) })),
    ];
  }

  async list() {
    const items: ArchiveEntry[] = [];
    let failed_count = 0;
    for (const { owner, ...identity } of this.owners()) {
      if (!owner) { failed_count++; continue; }
      try {
        for (const entry of await owner.sessions.archive_entries()) items.push({ ...identity, ...entry });
      } catch { failed_count++; }
    }
    items.sort((a, b) => b.archived_at - a.archived_at);
    return { items, failed_count };
  }

  restore(value: unknown) {
    const item = address(value);
    return this.dependencies.coordinator.mutate(async () => {
      const owner = this.city[item.owner_type === 'agent' ? 'agents' : 'groups'].get(item.owner_id);
      if (!owner) throw new Error('archive_owner_unavailable');
      if ('type' in item) {
        const agent = item.owner_type === 'agent' && this.city.agents.get(item.owner_id);
        if (!agent || (item.type !== 'chat' && item.type !== 'work')) throw new Error('invalid_archive_address');
        return agent.sessions.restore(item.session_id, { archived_at: item.archived_at, type: item.type });
      }
      return owner.sessions.restore(item.session_id, item.archived_at);
    });
  }

  /** 只读对话内容，排除工具参数、模型上下文和内联附件。 */
  async messages(value: unknown, before: unknown) {
    const { owner_type, owner_id, session_id, archived_at } = address(value);
    if (before !== undefined && typeof before !== 'string') throw new Error('invalid_archive_cursor');
    const owner = this.city[owner_type === 'agent' ? 'agents' : 'groups'].get(owner_id);
    if (!owner || !(await owner.sessions.archive_entries()).some(row => row.session_id === session_id && row.archived_at === archived_at)) throw new Error('archive_changed');
    if ('archived_messages' in owner.sessions) {
      const page = await owner.sessions.archived_messages(session_id, { before, limit: 32 });
      return { items: page.messages.map(row => ({ id: row.id, author: row.sender_id || row.sender_type, text: row.text })), before: page.next_before };
    }
    const view = await owner.sessions.read_archived(session_id);
    const page = await view.messages({ before_sequence: before === undefined ? undefined : Number(before), limit: 32, detail: 'summary' });
    return {
      items: page.items.map(row => ({ id: row.message_id, author: row.role === 'agent' ? owner.name : row.role,
        text: row.parts.map(part => {
          switch (part.type) {
            case 'text': return part.text;
            case 'file': return `[${part.filename || part.media_type}]`;
            case 'error': return part.message;
            case 'tool': return `[${part.tool_name}]`;
            default: return '';
          }
        }).filter(Boolean).join('\n') || '…',
      })),
      before: page.next_before_sequence?.toString(),
    };
  }

  /** 新归档不在已确认的范围内；不传快照时使用 City 全量清理命令。 */
  clean(expected: unknown) {
    if (expected !== undefined && !Array.isArray(expected)) throw new Error('invalid_archive_selection');
    const entries = expected?.map(address);
    return this.dependencies.coordinator.mutate(async () => {
      let removed_count = 0;
      let failed_count = 0;
      for (const { owner_type, owner_id, owner } of this.owners()) {
        const selected = entries?.filter(item => item.owner_type === owner_type && item.owner_id === owner_id);
        if (selected?.length === 0) continue;
        if (!owner) { failed_count++; continue; }
        try { removed_count += (await owner.sessions.clean_archive(selected)).removed_session_ids.length; }
        catch { failed_count++; }
      }
      return { removed_count, failed_count };
    });
  }
}
