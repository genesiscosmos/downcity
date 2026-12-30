/** 仅供 Manager 创建的后台 City 使用。实例身份、数据根与日志由父进程指定。 */
import { run_city_foreground } from '../../agent/Run.js';
import { daemon_endpoint } from './CliArgs.js';

if (process.env.DOWNCITY_DAEMON !== '1' || !process.env.DOWNCITY_DAEMON_INSTANCE_ID?.trim() ||
    !process.env.DC_PLATFORM_ROOT?.trim() || process.argv.length !== 3) {
  throw new Error('Missing City daemon launch context');
}
const input = JSON.parse(process.argv[2]!);
if (typeof input?.host !== 'string' || !input.host.trim() ||
    !Number.isInteger(input.http_port) || !Number.isInteger(input.rpc_port)) {
  throw new Error('Invalid City daemon endpoint');
}
await run_city_foreground(daemon_endpoint(input));
