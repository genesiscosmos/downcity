/** 持久 City 公开的会话命令。只通告生成清单里的方法名，不包含管理方法或调用授权。 */
import { manifest, sdk_methods } from './Manifest.js';

export const session_methods = Object.freeze([
  ...Object.keys(manifest.session),
  ...sdk_methods.filter(([domain, method]) => (domain === 'archives' && method === 'restore') ||
    (domain === 'sessions' && method === 'archive')).map(([, method]) => method),
]);
