/** npm 入口按当前平台执行 Go，不解释用户输入。 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { accessSync, constants, readFileSync } from 'node:fs';

export function launch_native(args: string[]): void {
  const platform = `${process.platform}-${process.arch}`;
  const binary = `downcity-${platform}${process.platform === 'win32' ? '.exe' : ''}`;
  const bin = join(import.meta.dirname, '..');
  const package_name = `@downcity/cli-${platform}`;
  let executable: string;
  const env = { ...process.env };
  delete env.DOWNCITY_CLI_RUNTIME_BIN;
  try {
    const manifest = JSON.parse(readFileSync(join(bin, '../package.json'), 'utf8'));
    if (manifest.optionalDependencies?.[package_name]) {
      // 只通过主包的依赖树查找；npm 可提升依赖，pnpm 可通过符号链接安装。
      const resolve = createRequire(import.meta.url).resolve;
      const metadata = resolve(`${package_name}/package.json`);
      const installed = JSON.parse(readFileSync(metadata, 'utf8'));
      if (installed.name !== package_name || installed.version !== manifest.version) throw Error('CLI version mismatch');
      executable = join(dirname(metadata), 'bin', binary);
      env.DOWNCITY_CLI_RUNTIME_BIN = bin;
    } else {
      // 源码构建与独立本地安装包的程序在 bin 内。
      executable = join(bin, binary);
    }
    accessSync(executable, constants.X_OK);
  } catch {
    console.error(`Downcity executable unavailable for ${platform}. Reinstall downcity with optional dependencies enabled.`);
    process.exitCode = 1;
    return;
  }
  try {
    // Unix 直接替换启动进程，保持终端、信号和 PID。Windows 与子进程共享控制台。
    if (process.platform !== 'win32' && process.execve) {
      process.execve(executable, [executable, ...args], env);
    } else {
      const child = spawn(executable, args, { stdio: 'inherit', env });
      const interrupt = () => { /* 终端已将 Ctrl+C 投递到同一个进程组。 */ };
      process.on('SIGINT', interrupt);
      child.once('error', () => { process.exitCode = 1; console.error(`Cannot start Downcity for ${platform}`); });
      child.once('close', (code, signal) => {
        process.off('SIGINT', interrupt);
        process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1);
      });
    }
  } catch {
    console.error(`Cannot start Downcity for ${platform}`);
    process.exitCode = 1;
  }
}
