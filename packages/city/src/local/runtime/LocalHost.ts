/** 本机独立宿主。先占用根租约，再装配 City，完成恢复后才发布管理端点。 */
import path from 'node:path';
import { City } from '../../city/City.js';
import type { CityCore } from '../../city/runtime/CityCore.js';
import { create_city_host_instance_id, read_city_host_state, register_city_host, unregister_city_host } from '../../city/host/CityHostRegistry.js';
import { get_root_identity, resolve_resource_root, RootLease } from '../resources/RootLease.js';
import { ManagementChannel, MANAGEMENT_VERSION } from '../resources/ManagementChannel.js';
import { ResourceCoordinator } from '../resources/ResourceCoordinator.js';
import { assert_session_storage_ready } from '../resources/SessionStorageReadiness.js';
import type { LocalHostOptions } from '../types/LocalHost.js';
import { local } from './LocalCityEnvironment.js';
import { resolve_local_city_id } from './LocalCityIdentity.js';
import { create_local_data } from './LocalData.js';
import { LocalTownHost } from './LocalTownHost.js';
import { AgentMainWorkspaces, get_agent_main_workspace_id } from './AgentMainWorkspace.js';
import { create_local_resources, sync_local_groups, local_agent_profiles } from './LocalResources.js';
import { assemble_agent, create_local_workspace, reload_workspace_env } from './AgentAssembly.js';

/** 进程入口仅持有启动摘要和关闭权。失败回滚与正常退出使用同一条逆序释放路径。 */
export async function start_local_host(options: LocalHostOptions) {
  const { network } = options;
  if (network && network.http_port === network.rpc_port) throw new Error('City HTTP and RPC ports must be different');
  const root_path = resolve_resource_root();
  if (await read_city_host_state(root_path)) throw new Error('A City host already owns this root');
  const instance_id = network?.instance_id || create_city_host_instance_id();
  const lease = RootLease.acquire_write(root_path);
  const cleanup = new AsyncDisposableStack();
  cleanup.defer(() => lease.release());
  try {
    let registered = false;
    cleanup.defer(async () => { if (registered) await unregister_city_host(instance_id, root_path); });
    const data = create_local_data(root_path);
    cleanup.defer(() => data.database.close());
    await assert_session_storage_ready(root_path, data.agents.registered_ids());
    data.agents.recover_pending_commits();
    const coordinator = new ResourceCoordinator();
    const town = new LocalTownHost(data);
    cleanup.defer(() => town.dispose());
    const get_city = (): CityCore => city;
    const blocks = options.create_builtin_block_registrations({ platform_root_path: root_path, get_city });
    const owner: City = new City({
      name: 'default', city_id: resolve_local_city_id(root_path), models: data.settings.models, context_window: data.settings.context_window,
      ...local(root_path), town: town.options, blocks,
      block_host: {
        directory: data.block_sources,
        config: block_id => ({
          path: data.blocks.config_path(block_id),
          get: () => structuredClone(data.blocks.get_config(block_id)),
          set: async config => {
            await resources.config.call('config.block.set', { block_id, config: structuredClone(config) });
          },
        }),
      },
      runtime: {
        application_objects: [local_agent_profiles(() => resources, get_city, coordinator)],
        assert_resource_access: (agent_id, workspace_id) => coordinator.assert_available(agent_id, workspace_id),
        create_agent: async input => {
          const { agent } = await resources.agents.create({ ...input });
          return city.agents.get(agent.agent_id)!;
        },
        resolve_workspace: async (agent, workspace_id) => {
          coordinator.assert_available(agent.id, workspace_id);
          if (workspace_id === get_agent_main_workspace_id(agent.id)) return main.require(agent.id);
          const config = data.workspaces.get(workspace_id);
          if (!config) throw new Error(`Workspace not found: ${workspace_id}`);
          return create_local_workspace(config, root_path, options.create_sandbox_provider);
        },
        http: network?.http(data, get_city),
        rpc: {
          instance_id, shutdown: options.shutdown,
          reload_workspace_env: async ({ workspace }) => {
            const env = reload_workspace_env(workspace.path, root_path);
            workspace.set_env(env);
            return env;
          },
        },
      },
    });
    cleanup.defer(() => owner.close());
    cleanup.defer(() => data.block_sources.dispose());
    const city: CityCore = owner.host;
    town.attach(city.town);
    cleanup.defer(() => town.close_responses());
    data.block_sources.attach(city, () => {});
    const main = new AgentMainWorkspaces(city, root_path, config => create_local_workspace(config, root_path, options.create_sandbox_provider));
    const resources = create_local_resources(data, city, coordinator, town, main, options);
    cleanup.defer(() => resources.dispose());
    await resources.agents.deletion.restore_admission();
    await owner.start();
    data.block_sources.reserve_block_ids(blocks.map(registration => registration.block.name));
    try { await city.blocks.load_directory(path.join(root_path, 'blocks')); }
    catch (error) { if (!(error instanceof AggregateError)) throw error; console.error('Block directory loading failed', error); }
    for (const config of data.agents.list()) {
      if (config.data_missing || coordinator.blocked_agents.has(config.agent_id)) continue;
      city.agents.add(assemble_agent(config, data.block_sources, city.town));
    }
    await sync_local_groups(data.groups, city);
    await Promise.all(city.agents.list().map(agent => agent.resume_work()));
    if (network) await city.listen({
      rpc: { host: '127.0.0.1', port: network.rpc_port },
      http: { host: network.host, port: network.http_port },
    });
    const state = {
      owner: network ? 'cli' as const : 'city' as const,
      pid: process.pid, instance_id, started_at: new Date().toISOString(),
      ...(network && { http_host: network.host, http_port: network.http_port, rpc_host: '127.0.0.1', rpc_port: network.rpc_port }),
      management_version: MANAGEMENT_VERSION, root_identity: get_root_identity(root_path), state: 'ready' as const,
      capabilities: [...resources.capabilities, 'city.stop'],
    };
    const management = await ManagementChannel.listen(root_path, state, {
      capabilities: state.capabilities, watch: resources.watch,
      dispatch: async (method, input) => {
        if (method !== 'city.stop') return resources.dispatch(method, input);
        setImmediate(options.shutdown);
        return { accepted: true };
      },
    });
    cleanup.defer(() => management.close());
    await register_city_host({ ...state, management_endpoint: management.endpoint }, root_path);
    registered = true;
    let stopping: Promise<void> | undefined;
    return { agent_count: city.agents.list().length, stop: () => stopping ??= cleanup.disposeAsync() };
  } catch (error) {
    try { await cleanup.disposeAsync(); }
    catch (failure) { throw new AggregateError([error, failure], 'City startup rollback failed'); }
    throw error;
  }
}
