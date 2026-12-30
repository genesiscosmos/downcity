/** npm 入口按当前平台执行 Go，不解释用户输入。 */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { accessSync, constants } from 'node:fs';

export function launch_native(args: string[]): void {
  const platform = `${process.platform}-${process.arch}`;
  const binary = `downcity-${platform}${process.platform === 'win32' ? '.exe' : ''}`;
  const executable = join(import.meta.dirname, '..', binary);
  try {
    accessSync(executable, constants.X_OK);
    // Unix 直接替换启动进程，保持终端、信号和 PID。Windows 与子进程共享控制台。
    if (process.platform !== 'win32' && process.execve) {
      process.execve(executable, [executable, ...args], process.env);
    } else {
      const child = spawn(executable, args, { stdio: 'inherit' });
      const interrupt = () => { /* 终端已将 Ctrl+C 投递到同一个进程组。 */ };
      process.on('SIGINT', interrupt);
      child.once('error', () => { process.exitCode = 1; console.error(`Cannot start Downcity for ${platform}`); });
      child.once('close', (code, signal) => {
        process.off('SIGINT', interrupt);
        process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1);
      });
    }
  } catch {
    console.error(`Downcity executable unavailable for ${platform}`);
    process.exitCode = 1;
  }
}
