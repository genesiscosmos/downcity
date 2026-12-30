/** npm 与 Go 的平台名映射。通用包和独立安装包共享同一构建矩阵。 */
import { join } from 'node:path';
import { build_cli } from './build.mjs';

export const systems = new Map([['darwin', 'darwin'], ['linux', 'linux'], ['win32', 'windows']]);
export const cpus = new Map([['x64', 'amd64'], ['arm64', 'arm64']]);
export const platforms = [...systems.keys()].flatMap(os => [...cpus.keys()].map(cpu => `${os}-${cpu}`));
export function binary_name(target) {
  return `downcity-${target}${target.startsWith('win32-') ? '.exe' : ''}`;
}

if (import.meta.main) {
  const bin = join(import.meta.dirname, '../packages/cli/bin');
  for (const target of platforms) {
    const [os, cpu] = target.split('-');
    build_cli(join(bin, binary_name(target)), { ...process.env, GOOS: systems.get(os), GOARCH: cpus.get(cpu) });
  }
}
