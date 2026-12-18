/** 官方独立进程只注入具体实现，使用本机管理通道。 */
import { start_local_host } from '@downcity/city/local/host';
import { create_builtin_power_registrations, read_power_agent_references, read_power_configuration_agent_ids } from '@downcity/powers';
import { NativeSandboxProvider } from '@downcity/sandbox-native';

try {
  const runtime = await start_local_host({
    create_builtin_power_registrations, read_power_agent_references, read_power_configuration_agent_ids,
    create_sandbox_provider: ssh => new NativeSandboxProvider({ ssh }),
    shutdown: () => process.emit('SIGTERM'),
  });
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    try { await runtime.stop(); process.exit(0); }
    catch { process.exit(1); }
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
} catch (error) {
  // 竞争失败的候选进程正常退出，由客户端等待持有者完成握手。
  if (error.code === 'host_unreachable' || error.message === 'A City host already owns this root') process.exitCode = 0;
  else {
    process.exitCode = 1;
    if (process.connected) process.send(error.message);
  }
  if (process.connected) process.disconnect();
}
