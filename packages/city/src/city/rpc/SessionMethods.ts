/** 持久 City 公开的会话命令。只通告生成清单里的方法名，不包含管理方法或调用授权。 */
import { manifest, sdk_methods } from './Manifest.js';

import type { SessionCommands } from './Resources.js';

/** 由同一份清单派生会话引用和宿主能力，不混入集合级的归档操作。 */
export const command_names = Object.freeze(Object.keys(manifest.session) as (keyof SessionCommands)[]);
export const session_methods = Object.freeze([
  ...command_names,
  ...sdk_methods.filter(([domain, method]) => (domain === 'archives' && method === 'restore') ||
    (domain === 'sessions' && method === 'archive')).map(([, method]) => method),
]);
