/** 离线命令只读取内建 Power 目录，不需要运行 City。 */
import { create_builtin_power_registrations } from '@downcity/powers';
import { resolve_local_root_path } from '@downcity/city/local';

/** 仅用于目录展示和名称冲突检查。 */
export function create_cli_builtin_power_registrations() {
  return create_builtin_power_registrations({ platform_root_path: resolve_local_root_path() });
}
