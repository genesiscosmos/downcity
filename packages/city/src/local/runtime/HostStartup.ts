/** 本地宿主共用的实体装配与管理通道。启动失败由进程释放栈逆序清理。 */
import path from 'node:path';
import { initialize_local_blocks } from './BlockInitialization.js';
import type { LocalHostOptions } from '../types/LocalHost.js';
import type { CityHost } from '../../index.js';
import type { LocalCityData } from '../types/LocalHost.js';
import type { LocalBlockRegistration } from '../types/LocalBlock.js';
import { ManagementChannel } from '../resources/ManagementChannel.js';
import type { ResourceService } from '../resources/ResourceService.js';

/** 先确认内置交互可用，再装配可能产生通知的实体和目录扩展。 */
async function assemble_local_host(input: {
  /** 本轮实际持有的执行实例。 */ city: CityHost;
  /** 当前数据根与已绑定的扩展目录。 */ data: Pick<LocalCityData, 'root_path' | 'block_sources' | 'settings'>;
  /** 尚未受客户端就绪门禁限制的内部服务。 */ resources: ResourceService;
  /** 发行方提供的内置注册。 */ blocks: readonly LocalBlockRegistration[];
}) {
  const { city, resources, data, blocks } = input;
  await city.blocks.settled();
  if (!city.blocks.get('interaction')) throw Error('Interaction Block required');
  // 通知历史在首次修改前仍由该数据域提供，不能由扩展占用。
  data.block_sources.reserve_block_ids(['interaction', 'notification', ...blocks.map(item => item.block.name)]);
  const agents = await resources.agents.load_registered();
  await resources.groups.sync();
  try { await city.blocks.load_directory(path.join(data.root_path, 'blocks')); }
  catch (error) {
    if (!(error instanceof AggregateError)) throw error;
    console.error('Block directory loading failed', error);
  }
  return agents;
}

/** 握手和目录订阅不等待就绪，避免启动期间自锁；业务请求保留宿主门禁。 */
function publish_local_host(root: string, binding: Parameters<typeof ManagementChannel.publish>[1], input: {
  /** 原始事件源。 */ resources: ResourceService;
  /** 包装了业务操作存续期的服务。 */ guarded?: ResourceService;
  /** 未完成初始化时同步拒绝业务请求。 */ assert_ready?: () => void;
  /** 只有独立进程提供停止能力。 */ shutdown?: () => void;
}) {
  const { resources, guarded = resources, assert_ready, shutdown } = input;
  return ManagementChannel.publish(root, binding, {
    get available_methods() {
      const methods = guarded.available_methods;
      return shutdown ? [...methods, 'city.stop'] : methods;
    },
    watch_changes: resources.observe_changes,
    watch_group: (args, receive) => { assert_ready?.(); return resources.watch_group(args, receive); },
    watch: (args, receive) => { assert_ready?.(); return guarded.watch(args, receive); },
    dispatch: async (method, args, signal, confirm) => {
      assert_ready?.();
      if (method !== 'city.stop' || !shutdown) return guarded.dispatch(method, args, signal, confirm);
      setImmediate(shutdown);
      return { accepted: true };
    },
  });
}

/** 只有持有写租约的独立 City 才能装配并发布管理通道。 */
export async function activate_local_host(input: Parameters<typeof assemble_local_host>[0] & {
  /** 进程的稳定身份。 */ instance_id: string;
  /** CLI 可选监听配置。 */ network: LocalHostOptions['network'];
  /** 经管理通道显式请求停止。 */ shutdown: () => void;
}) {
  const { city, resources, data, blocks, instance_id, network, shutdown } = input;
  const root = data.root_path;
  resources.bind_builtins(blocks);
  await resources.agents.deletion.restore_admission();
  const agents = await assemble_local_host(input);
  await initialize_local_blocks({
    registrations: blocks,
    add: registration => city.blocks.add(registration),
    report_failure: (id, error) => console.error(`Block initialization failed: ${id}`, error),
  });
  await city.blocks.settled();
  await resources.resume_agents(agents);
  if (network) await city.listen({
    rpc: { host: '127.0.0.1', port: network.rpc_port },
    http: { host: network.host, port: network.http_port },
  });
  else await resources.bind_remote(data);
  return publish_local_host(root, {
    owner: network ? 'cli' : 'city', instance_id,
    ...(network && { http_host: network.host, http_port: network.http_port, rpc_host: '127.0.0.1', rpc_port: network.rpc_port }),
  }, { resources, shutdown });
}
