/** 群组登记与会话代理。群组订阅保持独立的连接生命周期。 */
import type { ResourceAccess } from './ResourceAccess.js';
import { group_changes, group_queries, group_sessions } from '../local/resources/GroupMethods.js';
import type { GroupChange } from '../local/resources/GroupSessionResources.js';

export function group_client(access: ResourceAccess) {
  return {
    /** 仅返回群组身份；远程还要求所有成员可见。 */
    list: () => access.directory().list_groups(),
    sessions: (id: string) => {
      const local = access.management();
      return {
        watch: (group: (change: GroupChange) => void | Promise<void>, on_close: (error: Error) => void) => local.watch({ id }, { group, on_close }),
        ...group_sessions.proxy(id, (path, input) => local.call(path, input, { timeout_ms: 130000 })),
      };
    },
    ...group_queries.proxy(access.query),
    ...group_changes.proxy(access.request),
  };
}
