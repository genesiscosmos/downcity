/** 本机管理通道的文件操作。只借用当前登记的 SSH 实例，本机写入限定根目录 README。 */
import { SshWorkspace } from '@downcity/workspace-ssh';
import { project_file_limit } from '../../city/rpc/Resources.js';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import type { ResourceDependencies } from './types.js';
import type { LocalWorkspaceConfig } from '../types/LocalConfig.js';
import { require_resource_value, require_workspace_id, ResourceError } from './ResourceError.js';

const text_limit = 2 * 1024 * 1024;

/** 文件操作与项目释放互斥，不在 SSH 等待期间持有全局登记写锁。 */
export class WorkspaceFiles {
  private readonly active = new Map<string, number>();
  constructor(private readonly dependencies: ResourceDependencies) {}

  assert_idle(id: string) {
    if (this.active.has(id)) throw new ResourceError('resource_busy', 'Workspace file operation is in progress', 4);
  }

  private async use<T>(id: string, operation: (config: LocalWorkspaceConfig) => Promise<T>) {
    require_workspace_id(id);
    const { coordinator, workspaces } = this.dependencies;
    coordinator.assert_available(undefined, id);
    const config = workspaces?.get(id);
    if (!config) throw new ResourceError('resource_not_found', 'Workspace not found', 3);
    this.active.set(id, (this.active.get(id) ?? 0) + 1);
    try { return await operation(config); }
    finally {
      const remaining = this.active.get(id)! - 1;
      if (remaining) this.active.set(id, remaining);
      else this.active.delete(id);
    }
  }

  private async ssh(config: LocalWorkspaceConfig) {
    const { host } = this.dependencies;
    if (!config.source || !host) throw new ResourceError('capability_missing', 'SSH Workspace required', 5);
    const workspace = await host.resolve_workspace(config);
    if (!(workspace instanceof SshWorkspace) || workspace.id !== config.workspace_id) throw new Error('SSH Workspace unavailable');
    return workspace.files;
  }

  /** 公开 RPC 仅读取项目根目录的普通文件，限制在单帧内，不跟随符号链接。 */
  async read_project_file(id: string, name: string) {
    require_resource_value(/^[^/\\:\0]+$/u.test(name) && name !== '.' && name !== '..', 'Expected a project file name');
    const limit = project_file_limit;
    return this.use(id, async config => {
      if (config.source) {
        const bytes = await (await this.ssh(config)).read_file_bounded(name, limit);
        require_resource_value(bytes.length <= limit, 'File too large');
        return bytes.toString('base64');
      }
      if (!constants.O_NOFOLLOW || !path.isAbsolute(config.workspace_path)) throw Error('File access unavailable');
      const file = await open(path.join(config.workspace_path, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const info = await file.stat();
        require_resource_value(info.isFile() && info.nlink === 1 && info.size <= limit, 'Expected a bounded regular file');
        const buffer = Buffer.alloc(info.size + 1);
        const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
        require_resource_value(bytesRead === info.size, 'File changed during read');
        return buffer.subarray(0, bytesRead).toString('base64');
      } finally { await file.close(); }
    });
  }

  /** 不返回远端绝对路径。 */
  async list_ssh_files(id: string) {
    return this.use(id, async config => {
      const files = await this.ssh(config);
      return (await files.read_directory('.')).filter(entry => entry.is_file).map(({ name, modified_at }) => ({ name, modified_at }));
    });
  }

  /** SSH 文件系统再次按根路径检查；附件限定在根目录。 */
  async read_ssh_file(id: string, relative_path: string, purpose: 'preview' | 'attachment' | 'media') {
    require_resource_value(purpose === 'preview' || purpose === 'attachment' || purpose === 'media', 'Invalid file purpose');
    require_resource_value(typeof relative_path === 'string' && !relative_path.includes('\\')
      && !relative_path.split('/').some(part => !part || part === '..' || part === '.')
      && (purpose !== 'attachment' || !relative_path.includes('/')), 'Invalid relative path');
    return this.use(id, async config => {
      const files = await this.ssh(config);
      const { is_file, size, modified_at } = await files.stat(relative_path);
      const limit = purpose === 'preview' ? text_limit : 20 * 1024 * 1024;
      require_resource_value(is_file, 'Expected a regular file');
      if (size > limit) throw new ResourceError('invalid_input', 'File exceeds size limit', 2, false, { reason: 'file_too_large' });
      const bytes = purpose === 'preview' ? await files.read_file_bounded(relative_path, limit) : await files.read_file(relative_path);
      require_resource_value(bytes.length === size && bytes.length <= limit, 'File changed during read');
      return { size, modified_at, base64: bytes.toString('base64') };
    });
  }

  /** 完整读取，不能将模型工具的分页结果作为完整编辑内容。 */
  async read_ssh_readme(id: string) {
    return this.use(id, async config => {
      const files = await this.ssh(config);
      try {
        const bytes = await files.read_file_bounded('README.md', text_limit);
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch (error) {
        if ((error as { code?: string }).code === 'file_not_found') return null;
        throw error;
      }
    });
  }

  /** 固定文件名；本机拒绝 README 符号链接，远端保留原子替换。 */
  async write_readme(id: string, content: string) {
    require_resource_value(typeof content === 'string' && Buffer.byteLength(content) <= text_limit, 'README.md exceeds the 2 MiB editor limit');
    await this.use(id, async config => {
      if (config.source) await (await this.ssh(config)).write_file_atomically('README.md', content);
      else {
        const file = await open(path.join(config.workspace_path, 'README.md'), constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
          require_resource_value((await file.stat()).isFile(), 'README.md must be a regular file');
          await file.truncate(0);
          await file.writeFile(content);
        } finally { await file.close(); }
      }
      this.dependencies.host?.invalidate({ kind: 'workspace', id, operation: 'updated' });
    });
  }

  /** 取消只针对本次查找。 */
  async find_ssh_files(id: string, pattern: string, limit: number, signal?: AbortSignal) {
    require_resource_value(typeof pattern === 'string' && !!pattern && Number.isSafeInteger(limit) && limit > 0 && limit <= 2000, 'Invalid file search');
    return this.use(id, async config => {
      signal?.throwIfAborted();
      const files = await this.ssh(config);
      signal?.throwIfAborted();
      return files.run_search_action({ action: 'find', input: { pattern, max_results: limit }, abort_signal: signal });
    });
  }
}
