/** 本机离线用例：在同一份根租约内复查宿主、装配仓库和释放资源。不会启动 City。 */
import { is_model_reference } from '@downcity/type';
import { read_city_host_state } from '../../city/host/CityHostRegistry.js';
import { Town } from '../../town/Town.js';
import { LocalSettingRepository } from '../repositories/LocalSettingRepository.js';
import { TownConnectionRepository } from '../repositories/TownConnectionRepository.js';
import { resolve_local_agent_model } from '../runtime/AgentAssembly.js';
import { LocalTownHost } from '../runtime/LocalTownHost.js';
import { ResourceCoordinator } from './ResourceCoordinator.js';
import { ResourceError } from './ResourceError.js';
import { validate_resource_input } from './ResourceInput.js';
import { ResourceService } from './ResourceService.js';
import { ResourceStore } from './ResourceStore.js';
import { RootLease, resolve_resource_root } from './RootLease.js';

/** 由应用提供实际安装的 Block 集合，避免 City 反向依赖该集合。 */
interface OfflineBlocks {
  /** 写配置前解析引用的 Agent，供资源服务验证归属。 */
  read_block_configuration_agent_ids(root: string, id: string, config: Record<string, unknown>): readonly string[];
  /** 查找阻止删除该 Agent 的引用；只读查询禁止迁移数据。 */
  read_block_agent_references(root: string, agent: string, readonly: boolean): Promise<readonly Record<string, unknown>[]>;
}

/** 调用方仅在握手明确返回离线时进入。状态冲突直接终止，不重放操作。 */
export async function dispatch_offline_resource(root: string, method: string, input: Record<string, unknown>, load_blocks: () => Promise<OfflineBlocks>): Promise<unknown> {
  validate_resource_input(method, input);
  const root_path = resolve_resource_root(root);
  const readonly = ["agent.list", "agent.get", "agent.deletion.inspect", "agent.deletion.result", "group.list", "workspace.list", "workspace.get", "session.list", "session.get", "session.history", "session.receipt", "config.token.list", "config.token.get", "config.block.get", "config.env.get"].includes(method);
  if (method.startsWith("session.") && !readonly) throw new ResourceError("host_offline", "Session execution requires a running City", 5);
  // 配置写入的同步校验必须先准备好；纯列表查询不加载 Block 运行时。
  const block_config = method === "config.block.set" ? await load_blocks() : undefined;
  const lease = readonly ? RootLease.acquire_read(root_path) : RootLease.acquire_write(root_path);
  let store: ResourceStore | undefined;
  let service: ResourceService | undefined;
  let town_host: LocalTownHost | undefined;
  let town: Town | undefined;
  try {
    // 租约内重查，避免离线判断与宿主启动之间的竞争。
    if (await read_city_host_state(root_path)) throw new ResourceError("host_unreachable", "City became active; retry against its management channel", 5, true);
    store = new ResourceStore(root_path, !readonly, readonly);
    const current_store = store;
    if (is_model_reference(input.model) && method.startsWith("agent.") && store.database) {
      const town_connections = new TownConnectionRepository(store.database);
      town_connections.migrate();
      town_host = new LocalTownHost({ database: store.database, town_connections, root_path: root_path, settings: new LocalSettingRepository(store.database) });
      town = new Town("cli_model_selection", town_host.options);
      town_host.attach(town);
      await town_host.local?.restore();
    }
    const selection_town = town;
    service = new ResourceService({ root_path: root_path, agents: store.agents, groups: store.groups, workspaces: store.workspaces, coordinator: new ResourceCoordinator(), immutable: readonly,
      resolve_model: selection_town ? async (model_id) => {
        return resolve_local_agent_model(model_id, selection_town);
      } : undefined,
      block_configuration_agent_ids: block_config
        ? (block_id, config) => block_config.read_block_configuration_agent_ids(root_path, block_id, config)
        : undefined,
      agent_references: async (agent_id) => {
        const { read_block_agent_references } = await load_blocks();
        return [...current_store.agent_references(agent_id), ...await read_block_agent_references(root_path, agent_id, readonly)];
      },
    });
    await service.agents.deletion.restore_admission();
    return await service.dispatch(method, input);
  } finally {
    try { await service?.dispose(); }
    finally {
      try { await town?.close(); }
      finally {
        try { await town_host?.dispose(); }
        finally { try { store?.close(); } finally { lease.release(); } }
      }
    }
  }
}
