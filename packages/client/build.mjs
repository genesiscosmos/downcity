/** Bundle shared SDK code and declarations without installing the City host at runtime. */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { build } from 'tsup';
// 保留 Node 内建模块前缀，发布检查同时拦截宿主专用模块。
await build({ removeNodeProtocol: false, entry: ['src/index.ts'], format: ['esm'], target: 'node22', outDir: 'bin', dts: { compilerOptions: { noImplicitAny: false } }, clean: true });
await import('./contracts.mjs');

// Keep the standalone surface strict even when the host uses optional database drivers.
for (const path of ['bin/index.js', 'bin/index.d.ts']) {
  if (/node:sqlite|@downcity\/(city|downtown)\b/.test(readFileSync(path, 'utf8'))) throw Error(`Unexpected host dependency: ${path}`);
}
const tsc = fileURLToPath(import.meta.resolve('typescript/bin/tsc'));
const options = ['--ignoreConfig', '--noEmit', '--strict', '--module', 'nodenext', '--target', 'es2022', '--types', 'node'];
execFileSync(process.execPath, [tsc, ...options, 'bin/index.d.ts'], { stdio: 'inherit' });
execFileSync(process.execPath, [tsc, ...options, '--skipLibCheck', 'check.mts'], { stdio: 'inherit' });
