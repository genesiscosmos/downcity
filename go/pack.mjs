/** 构建按 OS/CPU 安装的本地 npm 包。仅操作暂存副本，不修改正式发布清单。 */
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { binary_name, platforms, cpus } from './targets.mjs';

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
    const launcher = os === 'win32' ? 'bin/downtown-cli.exe' : 'bin/downtown-cli';
    manifest.bin.town = manifest.bin.downtown = launcher;
    manifest.files.push(launcher, executable);
    manifest.os = [os];
    manifest.cpu = [cpu];
    manifest.private = true;
    delete manifest.scripts;
    delete manifest.publishConfig;
    delete manifest.devDependencies;
    writeFileSync(join(stage, 'package.json'), JSON.stringify(manifest, null, 2));
    for (const item of ['bin', 'README.md']) cpSync(join(cli, item), join(stage, item), { recursive: true });
    build_downtown_launcher(join(stage, launcher), target);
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
    for (const path of [executable, launcher, 'bin/city/process/daemon/Host.js', 'bin/city/NativeOperations.js', 'bin/city/NativeResources.js', 'bin/city/NativeTownStream.js', 'bin/shared/OperationPipe.js', 'bin/shared/LaunchNative.js', 'bin/downtown/index.js', 'bin/downtown/tui/NativeTerminal.js', 'bin/downtown.js']) {
      if (!paths.has(path)) throw Error(`Missing package file: ${path}`);
    }
    if (paths.has('bin/city/index.js') || [...paths].some(path => /^bin\/(?:city\/(?:command|(?:agent\/)?tui)|shared\/tui)\//u.test(path))) {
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

/** 单平台包已知目标系统。Unix 直接替换进程，Windows 用独立入口透传参数与控制台。 */
function build_downtown_launcher(output, target) {
  const [os, cpu] = target.split('-');
  if (os === 'win32') {
    execFileSync('go', ['build', '-trimpath', '-ldflags', '-s -w', '-o', output, './cmd/downtown'], {
      cwd: import.meta.dirname, stdio: 'inherit',
      env: { ...process.env, GOARCH: cpus.get(cpu), GOOS: 'windows', CGO_ENABLED: '0' },
    });
    return;
  }
  const script = readFileSync(join(import.meta.dirname, 'cmd/downtown/launch.sh'), 'utf8');
  writeFileSync(output, script.replace('@binary@', binary_name(target)), { mode: 0o755 });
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
  const run = (name, args, environment = env) => execFileSync(`node_modules/.bin/${name}`, args, {
    cwd, env: environment, shell, timeout: 20000, encoding: 'utf8',
  }).trim();
  // 帮助必须由正确的程序提供；仅比对相同的版本号无法发现两个命令组被混接。
  const no_node = { ...env, PATH: shell ? join(env.SystemRoot, 'System32') : join(cwd, 'empty-path') };
  for (const name of ['city', 'downcity', 'town', 'downtown']) {
    if (run(name, ['--version'], no_node) !== version) throw Error(`Incorrect ${name} version`);
    const help = run(name, ['--lang', 'en', '--help'], no_node);
    const server = name === 'town' || name === 'downtown';
    if (server ? !help.includes('Usage: downtown ') : !help.includes('agent list')) throw Error(`Wrong entry for ${name}`);
  }
  if (!run('city', ['downtown', 'services', '--help'], no_node).includes('downtown services')) {
    throw Error('City Downtown command routed to the server manager');
  }
  // 只检查非零退出会把缺少运行时模块误判成正确拒绝非交互输入。
  const prompt = spawnSync('node_modules/.bin/town', ['server', 'add'], {
    cwd, env, shell, timeout: 20000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (prompt.error) throw prompt.error;
  if (prompt.status !== 1 || prompt.stdout || prompt.stderr.trim() !== 'Interactive input requires a terminal') {
    throw Error(`Unexpected non-interactive Downtown response (exit ${prompt.status}): ${prompt.stderr.trim()}`);
  }
  // 首次创建项目不能因读取语言偏好提前生成缺少协调记录的 City 数据库。
  run('downtown', ['create', 'demo', '--target', 'local', '--name', 'demo']);
  if (existsSync(join(env.DC_PLATFORM_ROOT, 'downcity.db'))) throw Error('Project creation initialized a City database');
  const directory = JSON.parse(run('city', ['workspace', 'list', '--json']));
  if (!directory.success || directory.data?.total !== 0) throw Error('Unexpected initial workspace directory');
  const config = JSON.parse(run('downcity', ['remote', 'show', '--json']));
  if (!Object.hasOwn(config, 'public_url')) throw Error('Invalid local configuration response');
}
