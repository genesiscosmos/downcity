/** 在 SDK 编译后打包本地进程，SDK 本身不依赖 CLI 和官方 Block 包。 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { cp, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
// silk-wasm 的 CJS 入口依赖 __filename。使用同一安装版本的 ESM 入口并保留相邻 WASM。
const resolve_block = createRequire(new URL('../../implementations/blocks/package.json', import.meta.url));
const silk_dir = path.dirname(resolve_block.resolve('silk-wasm'));
const result = await build({
  metafile: true,
  absWorkingDir: root,
  entryPoints: ['../../scripts/city/Host.mjs'],
  outfile: 'bin/local/process/Host.mjs',
  platform: 'node', format: 'esm', target: 'node24', bundle: true,
  // 直接构建实现源码，避免首次构建依赖尚未生成的 Blocks/Sandbox bin。
  alias: {
    'silk-wasm': path.join(silk_dir, 'index.mjs'),
    '@downcity/blocks': '../implementations/blocks/src',
    '@downcity/sandbox-native': '../implementations/sandboxes/native/src/index.ts',
  },
  banner: { js: 'import { createRequire as host_require } from "node:module"; const require = host_require(import.meta.url);' },
  external: ['@downcity/city', ...Object.keys(manifest.dependencies)],
});
// 独立入口不得通过相对路径重新引入 CLI 源码。
if (Object.keys(result.metafile.inputs).some(file => /(?:^|\/)cli\/src\//.test(file))) {
  throw new Error('City host must build independently of CLI sources');
}
await cp(new URL('../../implementations/blocks/readmes/', import.meta.url), new URL('../bin/readmes/', import.meta.url), { recursive: true });

await cp(path.join(silk_dir, 'silk.wasm'), new URL('../bin/local/process/silk.wasm', import.meta.url));

// 只对可执行产物计算指纹；排除生成模块自身，文件顺序、时间戳和 Git 状态不参与。
const bin = path.join(root, 'bin');
const identity = 'city/rpc/Build.js';
const digest = createHash('sha256');
const entries = (await readdir(bin, { recursive: true })).map(name => name.split(path.sep).join('/')).sort();
for (const name of entries) {
  if (name === identity || !/\.(?:m?js|cjs|wasm|json)$/.test(name)) continue;
  const bytes = await readFile(path.join(bin, name));
  digest.update(JSON.stringify([name, bytes.length])).update(bytes);
}
await writeFile(path.join(bin, identity), `/** Build identity captured at module load. */
export const version = ${JSON.stringify(manifest.version)};
export const build_id = '${digest.digest('hex')}';
`);
