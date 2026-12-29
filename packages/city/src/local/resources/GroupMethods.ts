/** 群组管理契约。普通定义与会话方法分别绑定，订阅保留独立的生命周期。 */
import { named_methods } from '../../city/transport/MethodBinding.js';
import { directory, type ArgumentNames, type Call } from './DirectoryQueries.js';
import type { GroupResources, GroupInput } from './GroupResources.js';

export const group_queries = directory<GroupResources>()('group', { catalog: [], exists: ['id'], get: ['id'] });

/** 管理写操作只在存在群组仓库的在线宿主装配。 */
function mutations(groups: GroupResources) {
  return {
    create: (input: GroupInput) => groups.save({ ...input }),
    update: (id: string, input: GroupInput & { /** 编辑时读取的群组版本。 */ if_revision?: string }) => groups.save({ ...input }, id),
    remove: (id: string, if_revision?: string) => groups.remove(id, if_revision),
  };
}
export const group_changes = directory<ReturnType<typeof mutations>>()('group', {
  create: ['input'], update: ['id', 'input'], remove: ['id', 'if_revision'],
}, {
  encode: (_, { input, ...fields }) => ({ ...input as object, ...fields }),
  decode: (_, input) => ({ ...input, input }),
});
/** 离线列表直接读取仓库，群管理需要在线宿主。 */
export function bind_groups(groups: GroupResources, repository: import('./types.js').ResourceDependencies['groups'], online: boolean): import('./ResourceRegistry.js').Binding[] {
  return [
    ['group.list', async () => {
      const items = repository?.list() ?? [];
      return { items, total: items.length };
    }],
    ...(online && repository ? [...group_queries.bind(groups), ...group_changes.bind(mutations(groups))] : []),
  ];
}

/** 群会话以 id 定位；消息分页沿用扁平 IPC 字段，watch 单独走事件通道。 */
type GroupOperations = ReturnType<import('./GroupSessionResources.js').GroupSessionResources['operations']>;
const group_fields = {
  self: [], create: ['workspace_id'], messages: ['session_id', 'page'], send: ['session_id', 'message'],
  respond: ['session_id', 'answer'], submit_private_question: ['session_id', 'answer'],
  retry_member: ['session_id', 'message_id'], stop: ['session_id'], rename: ['session_id', 'title'],
  archive: ['session_id'], archived: [], remove: ['session_id'], clean_archive: [],
} satisfies { [K in keyof GroupOperations]: ArgumentNames<GroupOperations[K]> };
const group_methods = named_methods<GroupOperations>()(group_fields);
export const group_sessions = {
  ...group_methods,
  requires_session: (name: keyof GroupOperations) => (group_fields[name] as readonly string[]).includes('session_id'),
  proxy: (id: string, call: Call) => group_methods.proxy((name, input) => {
    const fields = name === 'messages' ? { ...input.page as object, session_id: input.session_id } : input;
    return call(`group.session.${name}`, { ...fields, id });
  }),
};
