/**
 * 用离线 npm 压缩包验证第三方 Block，避免仓库路径别名和 skipLibCheck 掩盖声明错误。
 * npm pack 不运行生命周期，防止 prepack 再次进入构建。依赖使用当前工作区安装的版本。
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import ts from 'typescript';

const city = dirname(import.meta.dirname);
const require = createRequire(import.meta.url);
const npm_cli = join(dirname(require.resolve('npm/package.json')), 'bin/npm-cli.js');
const root = mkdtempSync(join(tmpdir(), 'city-block-consumer-'));
const modules = join(root, 'node_modules');

/** 只连接示例直接使用的依赖及 SDK 自己的依赖目录。 */
function link_dependency(name, destination = join(modules, name)) {
  mkdirSync(dirname(destination), { recursive: true });
  symlinkSync(join(city, 'node_modules', name), destination, 'junction');
}

try {
  const archive = execFileSync(process.execPath, [npm_cli, 'pack', '.', '--offline', '--silent',
    '--ignore-scripts', '--pack-destination', root, '--cache', join(root, 'cache')],
  { cwd: city, encoding: 'utf8' }).trim();
  const sdk = join(modules, '@downcity/city');
  mkdirSync(sdk, { recursive: true });
  execFileSync('tar', ['-xzf', join(root, archive), '-C', sdk, '--strip-components=1']);
  link_dependency('.', join(sdk, 'node_modules'));
  link_dependency('zod');
  const entry = join(root, 'index.mts');
  writeFileSync(entry, `
    import { Block, action, Event, event, type BlockContext } from '@downcity/city/block';
    import { z } from 'zod';
    const input = z.strictObject({ code: z.string() });
    export class Parcel extends Block {
      constructor() { super({ name: 'parcel', title: 'Parcel', description: 'Local parcels' }); }
      @action({ access: 'read', description: 'Check arrival', input_schema: input })
      status({ code }: z.infer<typeof input>, context: BlockContext) {
        return { code, agent: context.agent.id };
      }
    }
    export default class Quotes extends Block {
      @event() readonly changed = new Event<{ cents: number }>();
      @action({ access: 'read' }) quote(symbol: string, count?: number) { return { symbol, count: count ?? 1 }; }
      async receive(cents: number) { await this.changed.emit({ cents }); }
    }
    class InvalidParcel extends Block {
      // @ts-expect-error 显式 Zod 输入不能回退到简写装饰器。
      @action({ access: 'read', description: 'Check arrival', input_schema: input })
      status(value: { code: number }) { return value.code; }
    }
  `);
  const program = ts.createProgram([entry], {
    strict: true, skipLibCheck: false, noEmit: true, target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext, types: [],
  });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  if (diagnostics.length) throw new Error(ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: name => name, getCurrentDirectory: () => root, getNewLine: () => '\n',
  }));
  for (const file of program.getSourceFiles()) {
    // 即使某个依赖显式加载 Node 类型，也不能让它掩盖 SDK 对环境全局的引用。
    const path = file.fileName.replaceAll('\\', '/');
    if (path.includes('/@types/node/')) throw new Error(`Block declarations load Node types: ${path}`);
    if (path.includes('/drizzle-orm/') || path.includes('/bin/session/storage/')) {
      throw new Error(`Block declarations depend on server storage: ${path}`);
    }
    if (path.includes('/bin/') && file.text.includes('node:sqlite') &&
        ts.preProcessFile(file.text).importedFiles.some(entry => entry.fileName === 'node:sqlite')) {
      throw new Error(`Block declarations import node:sqlite: ${path}`);
    }
  }
  console.log('[city-sdk] verified packed Block declarations (strict, types=[], skipLibCheck=false)');
} finally {
  rmSync(root, { recursive: true, force: true });
}
