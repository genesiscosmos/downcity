/** 本地 City 独立进程。发现和停止都经过同一管理通道，禁止按 PID 发送信号。 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { read_city_host_state } from '../../city/host/CityHostRegistry.js';
import type { CityStatus } from '../../city/types/CityOptions.js';
import { LocalHostClient } from '../resources/LocalHostClient.js';
import { ResourceError } from '../resources/ResourceError.js';
import { resolve_resource_root, RootLease } from '../resources/RootLease.js';

/** 只在写租约空闲时确认离线，避免将正在启动的目标误报成离线。 */
export async function local_status(root_path: string): Promise<CityStatus> {
  let client: LocalHostClient | null;
  try { client = await LocalHostClient.inspect({ root_path }); }
  catch (error) {
    if (error instanceof ResourceError && error.code === 'runtime_closing') return { state: 'stopping' };
    throw error;
  }
  if (client) {
    const { pid, instance_id } = client.state;
    await client.close();
    return { state: 'ready', pid, instance_id, runtime: client.runtime, owner: client.state.owner, started_at: client.state.started_at };
  }
  try { RootLease.acquire_read(resolve_resource_root(root_path)).release(); }
  catch (error) {
    if (error instanceof ResourceError && error.code === 'host_unreachable') return { state: 'starting' };
    if (!(error instanceof ResourceError && error.code === 'coordination_required')) throw error;
  }
  return { state: 'offline' };
}

/** 同进程并发连接只拉起一个候选宿主，每个调用方独立握手、独立关闭。 */
const starting = new Map<string, Promise<void>>();

export async function connect_local_city(root_path: string, launch_local = launch): Promise<LocalHostClient> {
  const current = await LocalHostClient.connect({ root_path });
  if (current) return current;
  const root = resolve_resource_root(root_path);
  let startup = starting.get(root);
  if (!startup) {
    startup = ensure_running(root, launch_local).finally(() => starting.delete(root));
    starting.set(root, startup);
  }
  await startup;
  const client = await LocalHostClient.connect({ root_path: root });
  if (!client) throw new ResourceError('host_unreachable', 'City exited during startup', 5, true);
  return client;
}

/** 其他进程已持有目录时等待其就绪，避免在启动窗口内重复装配。 */
async function ensure_running(root: string, launch_local: typeof launch): Promise<void> {
  const deadline = Date.now() + 30000;
  let failed: { /** 保留启动异常，竞争者退出时不重复拉起。 */ cause: unknown } | undefined;
  while (true) {
    const status = await local_status(root);
    if (status.state === 'ready') return;
    if (status.state === 'offline') {
      if (failed) throw failed.cause;
      try { return await launch_local(root); }
      catch (cause) {
        // 两个进程可能同时观察到离线。重新核实租约，等待先获得写权限的宿主完成握手。
        failed = { cause };
        continue;
      }
    }
    if (Date.now() >= deadline) throw new ResourceError('host_unreachable', 'Timed out waiting for City startup', 5, true);
    await delay(100);
  }
}

/** 子进程只借助启动管道报告失败，完成发现后不保留父进程依赖。 */
async function launch(root_path: string): Promise<void> {
  const entry = fileURLToPath(new URL('./Host.mjs', import.meta.url));
  const env: NodeJS.ProcessEnv = { ...process.env, DC_PLATFORM_ROOT: root_path };
  // Electron 的可执行文件默认打开 GUI，独立 City 只需要 Node 环境。
  if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';
  // 新启动的实例不能继承调用进程的 daemon 身份。
  Reflect.deleteProperty(env, 'DOWNCITY_DAEMON_INSTANCE_ID');
  const child = spawn(process.execPath, [entry], {
    env,
    detached: true, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  let failure: Error | undefined;
  child.once('error', error => { failure = error; });
  child.once('message', message => {
    if (typeof message === 'string') failure = new Error(message);
  });
  child.once('exit', code => {
    if (code !== 0) failure ??= new Error(`City host failed to start (${code})`);
  });
  try {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      if (await read_city_host_state(root_path)) return;
      if (failure) throw failure;
      await delay(50);
    }
    throw new Error('Timed out waiting for City host');
  } finally {
    if (child.connected) child.disconnect();
    child.unref();
  }
}

/** 已打开的连接不能将停止请求转交给同目录的后继实例。 */
export async function stop_local_city(root_path: string, existing?: LocalHostClient, expected_instance?: string): Promise<void> {
  const client = existing ?? await LocalHostClient.inspect({ root_path });
  if (!client && !expected_instance) return;
  try {
    if (!client || (expected_instance !== undefined && expected_instance !== client.state.instance_id)) {
      throw new ResourceError('host_identity_mismatch', 'City changed before shutdown. Check city status.', 5);
    }
    const reply = await client.call('city.stop');
    if (!reply || typeof reply !== 'object' || !('accepted' in reply) || reply.accepted !== true) {
      throw new ResourceError('host_unreachable', 'City did not confirm shutdown', 5);
    }
    const deadline = Date.now() + 15000;
    while ((await read_city_host_state(root_path))?.instance_id === client.state.instance_id) {
      if (Date.now() >= deadline) throw new ResourceError('operation_timeout', 'Timed out waiting for City shutdown', 7);
      await delay(50);
    }
  } finally { if (!existing) await client?.close(); }
}

/** 显式本机管理入口；普通 CityClient 永远不调用启动器。 */
export async function ensure_local_city(root_path: string, launcher?: (root_path: string) => Promise<void>) {
  const connection = await connect_local_city(root_path, launcher);
  await connection.close();
}

/** 只停止调用者已核对的实例，防止停止同一根目录下的后继宿主。 */
export async function shutdown_local_city(root_path: string, expected_instance: string) {
  if (!expected_instance) throw new Error('Expected City instance identity');
  await stop_local_city(root_path, undefined, expected_instance);
}
