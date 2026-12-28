/** 宿主只负责资源定位与调用者授权。同一视图内不逐方法编写路由。 */
import { dispatcher, resource } from './Kernel.js';
import { bind_interaction } from './Interaction.js';
import type { InteractionClient } from '../InteractionClient.js';
import { z } from 'zod';
import { Project, project_id, project_results, Directory, directory_results, type DirectorySource, Records, scope_name, type RecordStore, type RecordMethod } from './Resources.js';

export const project = resource('project', project_id, project_results);
export const records = resource('records', scope_name);

/** 本机使用当前宿主权限；网络连接必须传入独立的逐次授权策略。 */
function resolve_records(open: (scope: string) => RecordStore,
  authorize: 'local' | ((scope: string, table: string, method: RecordMethod) => Promise<boolean>)) {
  return async (scope: string, method: RecordMethod, args: Record<string, unknown>) => {
    const table = scope_name.parse(args.table);
    if (authorize !== 'local' && !await authorize(scope, table, method)) throw Error('Records unavailable');
    return new Records(open(scope));
  };
}

/** 只捕获打开资源的函数，连接状态与存储能力仍逐次检查。 */
export function direct_records(scope: string, open: (scope: string) => RecordStore) {
  return records.direct(scope, resolve_records(open, 'local'));
}

const directory = resource('directory', z.string().regex(/^city$/), directory_results);

/** 已绑定连接的公开目录；不保留上一次查询结果。 */
export function directory_client(call: import('./Kernel.js').Call) {
  return directory.proxy('city', call);
}

/** IPC 与 WebSocket 使用同一张分派表，目录和记录分别提供授权来源。 */
export function bind_resources(source: DirectorySource, open: Parameters<typeof resolve_records>[0],
  authorize: Parameters<typeof resolve_records>[1], interaction?: InteractionClient) {
  return dispatcher({
    project: project.bind(async id => new Project(id, source)),
    directory: directory.bind(async () => new Directory(source)),
    records: records.bind(resolve_records(open, authorize)),
    interaction: bind_interaction(interaction, authorize === 'local' ? 'local' : new Directory(source)),
  });
}
