/** Workspace 自己声明目录、项目管理和在线文件能力；SSH 取消信号不经过序列化。 */
import { directory } from './DirectoryQueries.js';
import type { WorkspaceResources } from './WorkspaceResources.js';

/** 本机授权需要独立的宿主工厂，不加入网络资源清单。 */
export const workspace_ssh = directory<WorkspaceResources>()('workspace', {
  ssh_status: ['id'], change_ssh: ['id', 'authorization'],
});

/** 仅本机管理通道可见。 */
export const workspace_files = directory<WorkspaceResources['files']>()('workspace', {
  list_ssh_files: ['id'], read_ssh_file: ['id', 'relative_path', 'purpose'],
  read_ssh_readme: ['id'], write_readme: ['id', 'content'],
});
export const workspace_queries = directory<WorkspaceResources>()('workspace', {
  catalog: [], registration: ['id'], location: ['id'], local_roots: [],
});
export const workspace_operations = directory<WorkspaceResources>()('workspace', {
  ensure_default: [], connect_agent: ['id', 'agent_id'], icon_changed: ['id'],
});

/** 保持 CLI 与 SDK 使用同一组项目注册选项、负责人清除语义和并发版本。 */
export const workspace_changes = directory<WorkspaceResources>()('workspace', {
  register: ['path', 'name', 'source', 'options'], initialize: ['id'],
  update: ['id', 'input', 'if_revision'], remove: ['id', 'if_revision'],
}, {
  encode: (_, { options, input, ...fields }) => ({ ...options as object, ...input as object, ...fields }),
  decode: (method, input) => {
    if (method === 'register') return {
      path: String(input.path ?? ''), name: typeof input.name === 'string' ? input.name : undefined,
      source: input.source, options: { initialize_dependencies: input.initialize_dependencies === true,
        confirmed_prompt: typeof input.confirmed_prompt === 'string' ? input.confirmed_prompt : undefined },
    };
    return { id: input.id, if_revision: typeof input.if_revision === 'string' ? input.if_revision : undefined,
      input: { name: input.name, manager_agent_id: input.unset_manager === true ? null : input.manager_agent_id } };
  },
});

export const search_workspace_files = 'workspace.find_ssh_files';
export function bind_workspaces(workspaces: WorkspaceResources, online: boolean, ssh: boolean) {
  return [
    ...workspace_queries.bind(workspaces), ...workspace_changes.bind(workspaces),
    ['workspace.list', (input: Record<string, unknown>) => workspaces.list(input)] as const,
    ['workspace.get', (input: Record<string, unknown>) => workspaces.get(input.id as string)] as const,
    ...(ssh ? workspace_ssh.bind(workspaces) : []),
    ...(online ? [...workspace_operations.bind(workspaces), ...workspace_files.bind(workspaces.files),
      [search_workspace_files, (input: Record<string, unknown>, signal?: AbortSignal) =>
        workspaces.files.find_ssh_files(input.id as string, input.pattern as string, input.limit as number, signal)] as const,
    ] : []),
  ];
}
