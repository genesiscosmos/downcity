/** Node 入口的路径解析只做字符串处理，发现时再验证文件系统身份。 */
import { homedir } from 'node:os';
import path from 'node:path';

/** 固定当前工作目录，防止 start 前 chdir 改变连接目标。 */
export function local_endpoint(input?: string): string {
  const endpoint = input ?? (process.env.DC_PLATFORM_ROOT?.trim() || '~/.downcity');
  if (endpoint.startsWith('~/')) return path.join(homedir(), endpoint.slice(2));
  if (!path.isAbsolute(endpoint) && !/^\.{1,2}(?:\/|$)/.test(endpoint) && !(process.platform === 'win32' && /^\.{1,2}\\/.test(endpoint))) {
    throw new TypeError('City endpoint requires an absolute path, ~/path, ./path or HTTP(S) URL');
  }
  return path.resolve(endpoint);
}
