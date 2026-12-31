/** npm 与 Go 的平台名映射。通用包和独立安装包共享同一构建矩阵。 */
import { join } from 'node:path';
import { build_cli } from './build.mjs';

import { platforms, systems, cpus, binary_name } from './targets.mjs';

if (import.meta.main) {
  const bin = join(import.meta.dirname, '../packages/cli/bin');
  for (const target of platforms) {
    const [os, cpu] = target.split('-');
    build_cli(join(bin, binary_name(target)), { ...process.env, GOOS: systems.get(os), GOARCH: cpus.get(cpu) });
  }
}
