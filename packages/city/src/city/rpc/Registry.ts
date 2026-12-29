/** 宿主只负责资源定位与调用者授权。同一视图内不逐方法编写路由。 */
import { dispatcher, resource } from './Kernel.js';
import { bind_interaction, type InteractionHost } from './Interaction.js';
import type { InteractionVisibility } from '../block/builtin/interaction/InteractionBlock.js';
import { z } from 'zod';
import { SessionCommands, session_address, session_results, type SessionAddress, Project, project_id, project_results, Directory, directory_results, type DirectorySource, Records, scope_name, type RecordStore, type RecordMethod } from './Resources.js';

const session = resource('session', z.string().min(1).max(8192), session_results);
/** 只序列化经过验证的稳定标识。引用不缓存权限。 */
export function session_client(address: SessionAddress, call: import('./Kernel.js').Call) {
  return session.proxy(JSON.stringify(session_address.parse(address)), call);
}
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

/** 进程内目录走同一份参数、方法及输出投影，无需序列化请求。 */
export function direct_directory(source: DirectorySource) {
  const view = new Directory(source);
  return directory.direct('city', async () => view);
}

/** 已绑定连接的公开目录；不保留上一次查询结果。 */
export function directory_client(call: import('./Kernel.js').Call) {
  return directory.proxy('city', call);
}

/** IPC 与 WebSocket 使用同一张分派表，目录和记录分别提供授权来源。 */
export function bind_resources(source: DirectorySource, open: Parameters<typeof resolve_records>[0],
  authorize: Parameters<typeof resolve_records>[1], interaction?: InteractionHost,
  resolve_session?: (address: SessionAddress) => Promise<SessionCommands>, visible?: InteractionVisibility) {
  return dispatcher({
    session: session.bind(async id => {
      if (!resolve_session) throw Error('Session unavailable');
      return resolve_session(session_address.parse(JSON.parse(id)));
    }),
    project: project.bind(async id => new Project(id, source)),
    directory: directory.bind(async () => new Directory(source)),
    records: records.bind(resolve_records(open, authorize)),
    interaction: bind_interaction(interaction, authorize === 'local' ? 'local' : new Directory(source), visible),
  });
}
