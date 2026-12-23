/** 离线命令只读取内建 Block 目录，不需要运行 City。 */
import { create_builtin_block_registrations } from '@downcity/blocks';
import { resolve_local_root_path } from '@downcity/city/local';

/** 仅用于目录展示和名称冲突检查。 */
export function create_cli_builtin_block_registrations() {
  return create_builtin_block_registrations({ platform_root_path: resolve_local_root_path() });
}
