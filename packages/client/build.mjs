/** Bundle shared SDK code and declarations without installing the City host at runtime. */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { build } from 'tsup';
import { declarations, build_contract } from './contracts.mjs';
// 在裁剪未用代码之前检查依赖图，不能靠最终产物恰好移除监听器来维持边界。
const sdk_boundary = {
  name: 'client-sdk-boundary',
  setup(builder) {
    builder.onLoad({ filter: /[.][cm]?[jt]sx?$/ }, ({ path }) => {
      const file = path.replaceAll('\\', '/');
      if (/\/city\/src\/|\/(ManagementChannel|RootLease|CityCore|OwnerAccess|ResourceService)\.[jt]s$/.test(file)) {
        throw new Error(`Unexpected client dependency: ${file}`);
      }
    });
  },
};
await build({
  removeNodeProtocol: false, entry: ['src/index.ts'], format: ['esm'], target: 'node22',
  outDir: 'bin', clean: true, esbuildPlugins: [sdk_boundary],
  noExternal: ['@downcity/city/client-sdk'],
  esbuildOptions(options) { options.conditions = ['downcity-client-build']; },
  dts: { compilerOptions: { paths: declarations('@downcity/city/client-sdk') } },
});
await build_contract();

// Keep the standalone surface strict even when the host uses optional database drivers.
for (const path of ['bin/index.js', 'bin/index.d.ts']) {
  if (/node:sqlite|@downcity\/(city|downtown)\b/.test(readFileSync(path, 'utf8'))) throw Error(`Unexpected host dependency: ${path}`);
}
const tsc = fileURLToPath(import.meta.resolve('typescript/bin/tsc'));
const options = ['--ignoreConfig', '--noEmit', '--strict', '--module', 'nodenext', '--target', 'es2022', '--types', 'node'];
execFileSync(process.execPath, [tsc, ...options, 'bin/index.d.ts'], { stdio: 'inherit' });
execFileSync(process.execPath, [tsc, ...options, '--skipLibCheck', 'check.mts'], { stdio: 'inherit' });
