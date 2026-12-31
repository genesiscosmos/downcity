/** 在 prepare 阶段离线安装真实归档。只使用工作区现有 SDK；发布阶段不执行任何归档代码。 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { platform_package, platforms } from '../../go/targets.mjs';
import { workspace_root } from './plan.mjs';

/** 以 file: 替代 registry 地址，保留主包原始依赖和版本，让 npm 负责选择系统和架构。 */
export function verify_cli(packages, output_dir) {
  const main = packages.find(item => item.name === 'downcity');
  const target = `${process.platform}-${process.arch}`;
  const native = platform_package(target);
  const root = mkdtempSync(join(tmpdir(), 'downcity install '));
  const modules = join(root, 'node_modules');
  const env = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: root, USERPROFILE: root,
    DC_PLATFORM_ROOT: join(root, 'data'), npm_config_cache: join(root, 'cache'),
  };
  function run(name, args, expected = 0) {
    const result = spawnSync(name, args, {
      cwd: root, env, shell: process.platform === 'win32', encoding: 'utf8',
      timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.error) throw result.error;
    assert.equal(result.status, expected, `${name}: ${result.stderr}`);
    return result;
  }
  try {
    const dependencies = { downcity: `file:${join(output_dir, main.tarball)}` };
    for (const name of Object.keys(main.manifest.dependencies)) {
      dependencies[name] = `file:${realpathSync(join(workspace_root, main.path, 'node_modules', name))}`;
    }
    const optional = {};
    for (const name of Object.keys(main.manifest.optionalDependencies)) {
      const item = packages.find(entry => entry.name === name);
      optional[name] = `file:${join(output_dir, item.tarball)}`;
    }
    writeFileSync(join(root, 'package.json'), JSON.stringify({ private: true, dependencies, optionalDependencies: optional }));
    run('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--include=optional']);
    for (const name of platforms.map(platform_package)) {
      assert.equal(existsSync(join(modules, name)), name === native, `Unexpected npm selection: ${name}`);
    }
    for (const alias of ['city', 'downcity', 'town', 'downtown']) {
      const command = `node_modules/.bin/${alias}`;
      assert.equal(run(command, ['--version']).stdout.trim(), main.version);
      const help = run(command, ['--lang', 'en', '--help']).stdout;
      assert.match(help, alias === 'town' || alias === 'downtown' ? /Usage: downtown / : /agent list/);
    }
    // 离线目录读取必须能从二进制子包回到主包的 SDK。
    const page = JSON.parse(run('node_modules/.bin/city', ['workspace', 'list', '--json']).stdout);
    assert.equal(page.data.total, 0);
    const prompt = run('node_modules/.bin/town', ['server', 'add'], 1);
    assert.equal(prompt.stdout, '');
    assert.equal(prompt.stderr.trim(), 'Interactive input requires a terminal');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
