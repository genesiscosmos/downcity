/**
 * 将与产品直接注册相同的服务端代码导出为 City 原生工程 JSON。
 * 只跟随入口可达的相对导入，保留原始文件内容。依赖版本取自本地安装，
 * 不复制 node_modules、不执行模块；安装方仍须预览、审查并批准实际快照。
 */
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const entries = new Map([
  ['email', ['Block', 'EmailBlock', ['@types/mailparser', '@types/nodemailer']]],
  ['messenger', ['MessengerBlock', 'MessengerBlock', ['@types/ws', '@types/fs-extra']]],
]);
const name = process.argv[2];
if (!entries.has(name)) throw new Error('Usage: node scripts/export-native.mjs email|messenger');
const [entry, class_name, typings] = entries.get(name);
const base = fileURLToPath(new URL('../', import.meta.url));
const root = await realpath(path.join(base, 'src', name));
const files = { 'index.ts': `export { ${class_name} as default } from './src/${entry}.js'` };
const packages = new Set(typings);

/** 仓库别名和越界相对路径必须在导出时暴露，不能靠宿主的 tsconfig 补齐。 */
async function collect(filename) {
  const source = await realpath(filename);
  if (!source.startsWith(root + path.sep)) throw new Error(`Not part of ${name}: ${filename}`);
  const key = 'src/' + path.relative(root, source).split(path.sep).join('/');
  if (Object.hasOwn(files, key)) return;
  const text = await readFile(source, 'utf8');
  files[key] = text;
  for (const { fileName: spec } of ts.preProcessFile(text, true, true).importedFiles) {
    if (spec.startsWith('.')) {
      await collect(path.resolve(path.dirname(source), spec.replace(/\.js$/, '.ts')));
    } else if (!spec.startsWith('node:') && !spec.startsWith('@downcity/city/')) {
      if (!/^(?:@[\w.-]+\/)?[\w-][\w.-]*(?:\/|$)/u.test(spec)) throw new Error(`Unsupported import: ${spec}`);
      packages.add(spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/'));
    }
  }
}
await collect(path.join(root, `${entry}.ts`));
const dependencies = {};
for (const id of [...packages].sort()) {
  const pkg = JSON.parse(await readFile(path.join(base, 'node_modules', id, 'package.json'), 'utf8'));
  if (pkg.name !== id || !pkg.version) throw new Error(`Missing package version: ${id}`);
  dependencies[id] = pkg.version;
}
files['package.json'] = JSON.stringify({ dependencies });
process.stdout.write(JSON.stringify({ name, execution: 'native', files }) + '\n');
