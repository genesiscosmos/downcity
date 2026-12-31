/**
 * Go 客户端的一次性本机操作入口。独立管道接收固定操作和结构化参数，
 * stdin 留给授权、交互与文件输入；命令解析由 Go 负责。
 */
import { local_status, resolve_resource_root, ResourceError } from '@downcity/city/local';
import { createInterface } from 'node:readline';
import { read_request } from '../shared/OperationPipe.js';
import { ensure_gateway, restart_gateway } from './agent/CityLifecycle.js';
import { login_town_connection } from './shared/TownLogin.js';
import { setCliVerbosity } from '../shared/CliReporter.js';
import { setCliLocale } from '../shared/CliLocale.js';

async function execute_operation() {
  const { operation, args, options, locale, verbosity } = JSON.parse(await read_request());
  if (locale === 'zh' || locale === 'en') setCliLocale(locale);
  if (verbosity === 'quiet' || verbosity === 'verbose') setCliVerbosity(verbosity);
  if (!Array.isArray(args) || !args.every(value => typeof value === 'string') || !options || typeof options !== 'object') throw Error('Invalid request');
  const [first] = args;
  switch (operation) {
    case 'confirm_offline': {
      const status = await local_status(resolve_resource_root());
      if (status.state !== 'offline') {
        console.error('City is starting or changed during discovery. Check city status.');
        process.exitCode = 5;
        return;
      }
      process.stdout.write(JSON.stringify({ offline: true }));
      return;
    }
    case 'on': case 'restart': {
      try {
        const status = await (operation === 'on' ? ensure_gateway(options) : restart_gateway(options));
        if (status) process.stdout.write(JSON.stringify(status));
      } catch (error) {
        // 仅传递稳定类别，终端不展示宿主异常正文、路径或请求数据。
        if (error instanceof ResourceError && !options.foreground) process.stdout.write(JSON.stringify({ error: error.code }));
        throw error;
      }
      return;
    }
    case 'imports login': {
      const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
      const replies = lines[Symbol.asyncIterator]();
      const frame = (data: object) => process.stdout.write(JSON.stringify(data) + '\n');
      async function ask(data: object): Promise<string> {
        frame(data);
        const line = await replies.next();
        if (line.done) throw Error('Sign-in cancelled');
        const answer: unknown = JSON.parse(line.value);
        if (typeof answer !== 'string') throw Error('Invalid terminal response');
        return answer;
      }
      try {
        const result = await login_town_connection(first, undefined, {
          async choose(choices) {
            const index = Number(await ask({ field: 'method', options: choices.map(option => option.title) }));
            return choices[index]?.value ?? null;
          },
          read: field => ask({ field }),
          browser: () => { frame({ field: 'browser' }); },
        });
        frame({ field: 'result', result });
      } finally { lines.close(); }
      return;
    }
    default: throw Error('Unknown City operation');
  }
}
try { await execute_operation(); } catch (error) {
  const code = error && typeof error === 'object' && 'exit_code' in error ? Number(error.exit_code) : 1;
  process.exitCode = Number.isInteger(code) && code > 0 && code < 126 ? code : 1;
  if (process.stdout.isTTY) console.error('City operation failed');
}
