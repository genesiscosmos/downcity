/** 构建按 OS/CPU 安装的本地 npm 包。仅操作暂存副本，不修改正式发布清单。 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { binary_name, platforms } from './platforms.mjs';

const output = join(import.meta.dirname, 'dist');
const cli = join(import.meta.dirname, '../packages/cli');
const targets = process.argv.slice(2);
if (!targets.length) targets.push(`${process.platform}-${process.arch}`);
mkdirSync(output, { recursive: true });

for (const target of new Set(targets)) {
  const [os, cpu] = target.split('-');
  if (!platforms.includes(target)) throw Error(`Unsupported target: ${target}`);
  const stage = mkdtempSync(join(output, 'pack-'));
  try {
    const manifest = JSON.parse(readFileSync(join(cli, 'package.json'), 'utf8'));
    const executable = `bin/${binary_name(target)}`;
    manifest.bin.city = manifest.bin.downcity = executable;
    manifest.os = [os];
    manifest.cpu = [cpu];
    manifest.private = true;
    delete manifest.scripts;
    delete manifest.publishConfig;
    delete manifest.devDependencies;
    writeFileSync(join(stage, 'package.json'), JSON.stringify(manifest, null, 2));
    for (const item of ['bin', 'README.md']) cpSync(join(cli, item), join(stage, item), { recursive: true });
    execFileSync(process.execPath, [join(import.meta.dirname, '../scripts/rewrite-workspace-dependencies.mjs'), 'prepare', './package.json'], { cwd: stage });
    for (const platform of platforms) {
      const source = join(stage, 'bin', binary_name(platform));
      if (platform !== target) rmSync(source);
    }
    // Windows 的 npm.cmd 需要命令解释器；该调用的所有参数均为固定字面量。
    const result = execFileSync('npm', ['pack', '--ignore-scripts', '--json'], {
      cwd: stage, encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 8 << 20,
    });
    const [archive] = JSON.parse(result);
    const paths = new Set(archive.files.map(file => file.path));
    for (const path of [executable, 'bin/city/process/daemon/Host.js', 'bin/city/NativeOperations.js', 'bin/city/NativeResources.js', 'bin/city/NativeTownStream.js', 'bin/shared/OperationPipe.js', 'bin/shared/LaunchNative.js', 'bin/downtown/index.js', 'bin/downtown/tui/NativeTerminal.js', 'bin/downtown.js']) {
      if (!paths.has(path)) throw Error(`Missing package file: ${path}`);
    }
    if (paths.has('bin/city/index.js') || [...paths].some(path => path.startsWith('bin/city/command/'))) {
      throw Error('Unexpected CLI command runtime');
    }
    if (os === process.platform && cpu === process.arch) {
      verify_local_package(stage, archive.filename, manifest.version);
    }
    const destination = join(output, `downcity-${manifest.version}-${target}.tgz`);
    renameSync(join(stage, archive.filename), destination);
    console.log(destination);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

/** 按 npm 的真实链接布局验收当前平台包；依赖复用工作区，数据根仅在暂存区。 */
function verify_local_package(stage, filename, version) {
  const cwd = join(stage, 'verify');
  const installed = join(cwd, 'node_modules/downcity');
  mkdirSync(installed, { recursive: true });
  writeFileSync(join(cwd, 'package.json'), '{"private":true}');
  execFileSync('tar', ['-xzf', join(stage, filename), '--strip-components=1', '-C', installed]);
  const env = {
    PATH: process.env.PATH, HOME: cwd, USERPROFILE: cwd, DC_PLATFORM_ROOT: join(cwd, 'data'),
    npm_config_cache: join(cwd, 'cache'), SystemRoot: process.env.SystemRoot,
  };
  const shell = process.platform === 'win32';
  execFileSync('npm', ['rebuild', 'downcity', '--offline', '--ignore-scripts'], { cwd, env, shell });
  symlinkSync(join(cli, 'node_modules'), join(installed, 'node_modules'), 'junction');
  const run = (name, args) => execFileSync(`node_modules/.bin/${name}`, args, {
    cwd, env, shell, timeout: 20000, encoding: 'utf8',
  }).trim();
  for (const name of ['city', 'downcity', 'town', 'downtown']) {
    if (run(name, ['--version']) !== version) throw Error(`Incorrect ${name} version`);
  }
  const config = JSON.parse(run('downcity', ['remote', 'show', '--json']));
  if (!Object.hasOwn(config, 'public_url')) throw Error('Invalid local configuration response');
}
