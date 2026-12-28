/** 本机 Group 的登记、运行时装配与目录投影。缺少在线成员时仍保留完整登记。 */
import { randomUUID as random_uuid } from 'node:crypto';
import { Group } from '@downcity/agent';
import type { LocalGroupConfig } from '../types/LocalConfig.js';
import type { ResourceDependencies } from './types.js';
import { resource_revision } from './ResourceCoordinator.js';
import { ResourceError, require_agent_id, require_resource_value } from './ResourceError.js';

/** 完整群定义，不包含窗口的当前会话选择。 */
export interface GroupInput {
  /** 用户可见名称，不作为稳定标识。 */
  name: string;
  /** 协作目标，省略或传空串时清空。 */
  instruction?: string;
  /** 有序成员标识，重复项保留第一次出现的位置。 */
  member_agent_ids: readonly string[];
}

/** 仅可编辑字段参与冲突检测，消息和会话变化不使草稿失效。 */
function revision({ name, instruction, member_agent_ids }: GroupInput): string {
  return resource_revision({ name, instruction: instruction ?? '', member_agent_ids });
}

/** 群和成员变更由同一个 City 写队列串行执行。 */
export class GroupResources {
  constructor(private readonly dependencies: ResourceDependencies) {}

  private owner() {
    const { host, groups } = this.dependencies;
    if (!host || !groups) throw new ResourceError('capability_missing', 'Group management requires a local host', 5);
    return { host, groups, city: host.city };
  }

  private async apply(config: LocalGroupConfig): Promise<'created' | 'updated' | undefined> {
    const { city } = this.owner();
    const members = config.member_agent_ids.flatMap(id => city.agents.get(id) ?? []);
    const existing = city.groups.get(config.group_id);
    const definition = { name: config.name, instruction: config.instruction || undefined, members };
    if (!existing) {
      city.groups.add(new Group({ id: config.group_id, ...definition }));
      return 'created';
    }
    if (existing.name === config.name && (existing.instruction ?? '') === (config.instruction ?? '')
      && existing.members.length === members.length && existing.members.every((member, index) => member === members[index])) return;
    await existing.update_definition(definition);
    return 'updated';
  }

  /** 启动时立即登记每个新实例的回滚动作；运行中仅通知发生变化的群。 */
  async sync(on_created?: (id: string) => void): Promise<void> {
    const { groups, host } = this.owner();
    for (const config of groups.list()) {
      const operation = await this.apply(config);
      if (operation === 'created') on_created?.(config.group_id);
      if (operation && !on_created) host.invalidate({ kind: 'group', id: config.group_id, operation: 'updated', revision: revision(config) });
    }
  }

  private async summary(config: LocalGroupConfig) {
    const group = this.owner().city.groups.get(config.group_id);
    const sessions = await group?.sessions.list() ?? [];
    return {
      group_id: config.group_id, name: config.name, instruction: config.instruction,
      member_agent_ids: config.member_agent_ids, revision: revision(config),
      sessions: sessions.map(({ id, title, created_at, updated_at, message_count, workspace_id, preview_text }) =>
        ({ id, title, created_at, updated_at, message_count, workspace_id, preview_text })),
    };
  }

  /** 读取登记和会话摘要，不打开群聊或改变当前会话。 */
  async catalog() {
    return Promise.all(this.owner().groups.list().map(config => this.summary(config)));
  }

  /** 仅检查群组登记，不读取成员或会话摘要。 */
  async exists(id: string): Promise<boolean> {
    return Boolean(this.owner().groups.get(id));
  }

  /** 按登记身份查询，不能以当前在线成员替代已保存的成员。 */
  async get(id: string) {
    const config = this.owner().groups.get(id);
    if (!config) throw new ResourceError('resource_not_found', 'Group not found', 3);
    return this.summary(config);
  }

  /** 在队列内复核成员与版本。仅装配失败时回滚登记。 */
  async save(input: Record<string, unknown>, id?: string) {
    const { host, city, groups } = this.owner();
    const { coordinator } = this.dependencies;
    const { name, instruction, member_agent_ids } = input;
    require_resource_value(typeof name === 'string' && name.trim(), 'Group name is required');
    require_resource_value(instruction === undefined || typeof instruction === 'string', 'Invalid Group instruction');
    require_resource_value(Array.isArray(member_agent_ids) && member_agent_ids.length, 'Group members are required');
    const ids = [...new Set(member_agent_ids.map((value: unknown) => {
      require_agent_id(value);
      return value;
    }))];
    return coordinator.mutate(async () => {
      const current = id === undefined ? null : groups.get(id);
      if (id !== undefined && !current) throw new ResourceError('resource_not_found', 'Group not found', 3);
      if (input.if_revision !== undefined && (!current || revision(current) !== input.if_revision)) {
        throw new ResourceError('dependency_conflict', 'Group changed; reload before saving', 4);
      }
      for (const agent_id of ids) {
        coordinator.assert_available(agent_id);
        if (!city.agents.get(agent_id) || !this.dependencies.agents.get_summary(agent_id)) {
          throw new ResourceError('dependency_conflict', 'Group member unavailable', 4);
        }
      }
      const definition = { name: name.trim(), instruction, member_agent_ids: ids };
      const config = current ? groups.update(current.group_id, definition)
        : groups.create({ group_id: `group-${random_uuid()}`, ...definition });
      try { await this.apply(config); }
      catch (error) {
        if (current) groups.update(current.group_id, current);
        else groups.remove(config.group_id);
        throw error;
      }
      host.invalidate({ kind: 'group', id: config.group_id, operation: current ? 'updated' : 'created', revision: revision(config) });
      return this.summary(config);
    });
  }

  /** 仅删除已登记的群；保留历史清理失败不阻断注销的既有语义。 */
  async remove(id: string, if_revision?: string): Promise<boolean> {
    const { host, city, groups } = this.owner();
    return this.dependencies.coordinator.mutate(async () => {
      const current = groups.get(id);
      if (!current) return false;
      if (if_revision !== undefined && revision(current) !== if_revision) throw new ResourceError('dependency_conflict', 'Group changed; reload before deleting', 4);
      const group = city.groups.get(current.group_id);
      if (group) {
        await group.sessions.purge().catch(() => undefined);
        await city.groups.remove(current.group_id);
      }
      await city.workspaces.remove(`group-main:${current.group_id}`);
      const removed = groups.remove(current.group_id);
      if (removed) host.invalidate({ kind: 'group', id: current.group_id, operation: 'removed' });
      return removed;
    });
  }
}
