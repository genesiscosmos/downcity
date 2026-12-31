/** 本机归档使用独立的所有者地址，不能按在线会话验证。路径只在这里声明。 */
import type { ArchiveAddress, SessionArchives } from './SessionArchives.js';
import type { Call } from './DirectoryQueries.js';
import { named_methods, type ArgumentNames } from '../../city/transport/MethodBinding.js';
import { require_resource_value } from './ResourceError.js';

interface ArchiveOperations {
  /** 列出当前可访问的全部归档。 */
  list(): ReturnType<SessionArchives['list']>;
  /** 从指定位置向前读取归档，不恢复会话。 */
  messages(entry: ArchiveAddress, before?: string): ReturnType<SessionArchives['messages']>;
  /** 仅恢复地址和版本均匹配的归档。 */
  restore(entry: ArchiveAddress): ReturnType<SessionArchives['restore']>;
  /** 仅清理明确选择的版本，缺少选择不能视作清空全部。 */
  clean(entries: readonly ArchiveAddress[]): ReturnType<SessionArchives['clean']>;
  /** 独立的全量清理命令。 */
  clean_session_archives(): ReturnType<SessionArchives['clean']>;
}

const paths = {
  list: 'session.archives', messages: 'session.archive_messages', restore: 'session.restore_archive',
  clean: 'session.clean_selection', clean_session_archives: 'session.clean_archives',
} as const;
const methods = named_methods<ArchiveOperations>()({
  list: [], messages: ['entry', 'before'], restore: ['entry'], clean: ['entries'], clean_session_archives: [],
} satisfies { [K in keyof ArchiveOperations]: ArgumentNames<ArchiveOperations[K]> });

/** 归档按所有者和版本寻址，不要求在线会话 ID。 */
export const archive_paths: ReadonlySet<string> = new Set(Object.values(paths));

export function archive_proxy(query: Call, request: Call) {
  const { clean_session_archives, ...archives } = methods.proxy((name, input) =>
    (name === 'clean' || name === 'clean_session_archives' ? request : query)(paths[name], input));
  return { archives, clean_session_archives };
}

export function bind_archives(archives: SessionArchives) {
  const target: ArchiveOperations = {
    list: () => archives.list(),
    messages: (entry, before) => archives.messages(entry, before),
    restore: entry => archives.restore(entry),
    clean(entries) {
      require_resource_value(Array.isArray(entries), 'Archive selection required');
      return archives.clean(entries);
    },
    clean_session_archives: () => archives.clean(undefined),
  };
  return methods.names.map(name => [paths[name],
    (input: Record<string, unknown>) => methods.invoke(target, name, input)] as const);
}
