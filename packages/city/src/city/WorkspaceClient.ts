/** 项目目录、管理与文件访问的 SDK 绑定。取消信号只交给本机传输。 */
import { ResourceError, require_workspace_id } from '../local/resources/ResourceError.js';
import type { ResourceAccess } from './ResourceAccess.js';
import { workspace_files, workspace_queries, workspace_operations, workspace_ssh, workspace_changes, search_workspace_files } from '../local/resources/WorkspaceMethods.js';
import { shell_queries } from '../local/resources/DirectoryQueries.js';
import type { WorkspaceResources } from '../local/resources/WorkspaceResources.js';
import { workspace_info } from './CityDirectory.js';

export function workspace_client(access: ResourceAccess): ReturnType<typeof shell_queries.proxy> & ReturnType<typeof workspace_queries.proxy> & ReturnType<typeof workspace_files.proxy>
    & ReturnType<typeof workspace_operations.proxy> & ReturnType<typeof workspace_ssh.proxy> & Pick<WorkspaceResources['files'], 'find_ssh_files'> & ReturnType<typeof workspace_changes.proxy> & {
    /** 只绑定项目 ID；读取、搜索、写入仍逐次核验管理连接。 */
    ref(id: string): ReturnType<typeof workspace_reference>;
    /** 仅返回可用 Workspace 的标识和名称，不包含本机路径。 */
    list(): Promise<Array<{
      /** Workspace 唯一标识。 */ id: string;
      /** Workspace 展示名称，未设置时为 undefined。 */ name: string | undefined;
    }>>;
  } {
  const files = file_client(access);
  return {
    ...shell_queries.proxy(access.request),
    ...workspace_operations.proxy(access.request),
    ...workspace_ssh.proxy(access.request),
    ...files,
    ref: id => workspace_reference(id, files, access),
    ...workspace_queries.proxy(access.request),
    ...workspace_changes.proxy(access.request),
    list: async () => {
      const items = await access.directory().list_workspaces();
      if (!items) throw new ResourceError('capability_missing', 'Workspace directory unavailable', 5);
      return items.map(workspace_info);
    },
  };
}

/** 搜索可取消；其他文件方法复用同一批管理代理。 */
function file_client(access: ResourceAccess) {
  const find_ssh_files: WorkspaceResources['files']['find_ssh_files'] = async (id, pattern, limit, abort_signal) =>
    await access.management().call(search_workspace_files, { id, pattern, limit }, { abort_signal }) as Awaited<ReturnType<WorkspaceResources['files']['find_ssh_files']>>;
  return { ...workspace_files.proxy(access.request), find_ssh_files };
}

function workspace_reference(id: string, files: ReturnType<typeof file_client>, access: ResourceAccess) {
  require_workspace_id(id);
  return Object.freeze({ id, files: Object.freeze({
    read: (name: string) => access.project(id).read_file(name),
    list_ssh_files: files.list_ssh_files.bind(null, id),
    read_ssh_file: files.read_ssh_file.bind(null, id),
    read_ssh_readme: files.read_ssh_readme.bind(null, id),
    find_ssh_files: files.find_ssh_files.bind(null, id),
    write_readme: files.write_readme.bind(null, id),
  }) });
}
