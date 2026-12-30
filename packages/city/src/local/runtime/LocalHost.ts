/** 本机独立宿主。先占用根租约，再装配 City，完成恢复后才发布管理端点。 */
import { resolve_media_path } from '../resources/MediaCommand.js';
import { DesktopEvents } from '../resources/DesktopEvents.js';
import { native_view_host } from '../resources/NativeView.js';
import { activate_local_host } from './HostStartup.js';
import type { CityCore } from '../../city/runtime/CityCore.js';
import { create_city_host_instance_id, read_city_host_state } from '../../city/host/CityHostRegistry.js';
import { resolve_resource_root } from '../resources/RootLease.js';
import { ManagementChannel } from '../resources/ManagementChannel.js';
import { ResourceCoordinator } from '../resources/ResourceCoordinator.js';
import type { LocalHostOptions } from '../types/LocalHost.js';
import { create_local_owner } from './LocalOwner.js';
import { open_runtime_data } from './LocalData.js';
import { migrate_desktop_deployment } from './DesktopDeployment.js';
import { LocalTownHost } from './LocalTownHost.js';
import { AgentMainWorkspaces, get_agent_main_workspace_id } from './AgentMainWorkspace.js';
import { create_local_resources } from './LocalResources.js';
import { create_local_workspace, reload_workspace_env } from './AgentAssembly.js';

/** 进程入口仅持有启动摘要和关闭权。失败回滚与正常退出使用同一条逆序释放路径。 */
export async function start_local_host(options: LocalHostOptions) {
  const { network } = options;
  if (network && network.http_port === network.rpc_port) throw new Error('City HTTP and RPC ports must be different');
  const root_path = resolve_resource_root();
  if (await read_city_host_state(root_path)) throw new Error('A City host already owns this root');
  const instance_id = network?.instance_id || create_city_host_instance_id();
  const cleanup = new AsyncDisposableStack();
  const data = await open_runtime_data(root_path);
  cleanup.defer(data.close);
  try {
    let management: ManagementChannel | undefined;
    cleanup.defer(async () => { await management?.unpublish(); });
    const coordinator = new ResourceCoordinator();
    await migrate_desktop_deployment(data);
    const town = new LocalTownHost(data);
    cleanup.defer(() => town.dispose());
    const get_city = (): CityCore => city;
    // 合并同一轮写入，只传失效标记，不把 Block 数据广播给客户端。
    const pending = new Set<string>();
    let flush: NodeJS.Immediate | undefined;
    let closed = false;
    const changed = (id: string) => {
      if (closed) return;
      pending.add(id);
      flush ??= setImmediate(() => {
        flush = undefined;
        const ids = [...pending];
        pending.clear();
        for (const id of ids) resources.invalidate({ kind: 'block', id, operation: 'updated' });
      });
    };
    const desktop = new DesktopEvents();
    const channel_instances = new WeakSet<object>();
    const blocks = options.create_builtin_block_registrations({ platform_root_path: root_path, get_city,
      grant_channel(block) { channel_instances.add(block); },
      media_channel: async (command, context) => {
        const authorized = 'path' in command
          ? { ...command, path: await resolve_media_path(data, command.path, context) } : command;
        return desktop.media(authorized, context.call.abort_signal);
      },
      task_notification_channel: { send: notice => resources.desktop.notify(notice) },
      on_memory_changed: () => changed('memory'), on_task_changed: () => changed('task'),
    });
    const downtown = await town.open(model => {
      try { data.settings.record_model_success(model); }
      finally {
        if ('downtown' in model) resources.invalidate({ kind: 'town', id: model.downtown, operation: 'updated' });
      }
    });
    // 构造失败时仍由宿主释放借用；成功后交由 City 按正常顺序关闭。
    let owner: CityCore | undefined;
    cleanup.defer(() => owner ? owner.close() : downtown.close());
    const city: CityCore = create_local_owner({
      data, coordinator, downtown, block_host: { ...native_view_host, channel_instances }, resources: () => resources,
      runtime: {
        application_objects: [desktop.application()],
        resolve_workspace: async (agent, workspace_id) => {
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
    owner = city;
    cleanup.defer(() => data.block_sources.dispose());
    cleanup.defer(() => town.close_responses());
    const main = new AgentMainWorkspaces(city, root_path, config => create_local_workspace(config, root_path, options.create_sandbox_provider));
    const resources = create_local_resources(data, city, coordinator, town, main, options, desktop);
    cleanup.defer(() => resources.dispose());
    const stop_interaction = city.interaction.subscribe(() => changed('interaction'));
    const stop_pages = city.projects.on_page_changed(changed);
    cleanup.defer(() => {
      closed = true;
      clearImmediate(flush);
      stop_interaction();
      stop_pages();
    });
    data.block_sources.attach(city, resources.invalidate);
    await city.blocks.settled();
    management = await activate_local_host({
      city, data, resources, blocks, instance_id,
      network, shutdown: options.shutdown,
    });
    cleanup.defer(() => management?.close());
    let stopping: Promise<void> | undefined;
    return { agent_count: city.agents.list().length, stop: () => stopping ??= cleanup.disposeAsync() };
  } catch (error) {
    try { await cleanup.disposeAsync(); }
    catch (failure) { throw new AggregateError([error, failure], 'City startup rollback failed'); }
    throw error;
  }
}
