/** 本机 SDK 传输。单次请求通过独占管道交换数据，终端输入、确认和展示由 Go 处理。 */
import { readFileSync } from 'node:fs';
import { create_downtown_id } from '@downcity/city';
import { callServer } from './process/daemon/Client.js';
import { stop_daemon_process } from './process/daemon/Manager.js';
import { reset_city_database } from './runtime/CityReset.js';
import type { WorkspaceListData } from './resources/ResourceResults.js';
import { BlockSourceFailure, assert_current_data_layout, get_local_database_path, as_resource_error, type BlockSourceManager } from '@downcity/city/local';
import { ResourceClient } from './resources/ResourceClient.js';
import { read_host_status } from './resources/HostCommands.js';
import { call_cli_town } from './resources/TownClient.js';
import { BlockManagement, code_block_view } from './process/block/BlockManagement.js';
import { resolve_platform_model_selection } from './runtime/city-model/ExecutionModelBinding.js';
import { normalize_remote_url, read_city_remote_config, update_city_remote_config } from './shared/CityRemoteConfig.js';

const controller = new AbortController();
process.once('SIGINT', () => controller.abort());
let client: ResourceClient | undefined;
async function request() {
  const { method, input, timeout_ms } = JSON.parse(readFileSync(0, 'utf8'));
  const abort_signal = controller.signal;
  if(method === 'layout.check') {
    assert_current_data_layout(process.env.DC_PLATFORM_ROOT!);
    return {data: null};
  }
  client = new ResourceClient({ abort_signal, timeout_ms });
  const root = client.root_path;
  switch (method) {
    case 'remote.read': return { data: read_city_remote_config(root) };
    case 'remote.update': return { data: update_city_remote_config(root, input) };
    case 'remote.url': return { data: normalize_remote_url(input.url) };
    case 'database.path': return { data: get_local_database_path(root) };
    case 'database.reset': {
      if (input.confirmed_path !== get_local_database_path(root)) throw Error('Database target changed');
      const daemon = await stop_daemon_process();
      const files = await reset_city_database(root);
      return { data: { stopped: daemon.stopped, files: files.length } };
    }
    case 'status': return read_host_status(root, abort_signal);
    case 'agent.create': case 'agent.update':
      if (typeof input.model === 'string') input.model = await resolve_platform_model_selection(input.model, root);
      return client.call(method, input);
    case 'agent.get': case 'agent.list': case 'group.list': case 'agent.delete':
    case 'agent.deletion.inspect': case 'agent.deletion.result':
    case 'workspace.get': case 'workspace.list': case 'workspace.initialize':
    case 'workspace.update': case 'workspace.register': case 'workspace.remove':
    case 'session.get': case 'session.list': case 'session.history': case 'session.create':
    case 'session.archive': case 'session.stop': case 'session.send': case 'session.receipt':
    case 'config.env.set': case 'config.env.delete':
    case 'config.token.list': case 'config.token.get': case 'config.token.create':
    case 'config.token.update': case 'config.token.remove':
      return client.call(method, input);
    case 'downtown.openapi': case 'downtown.service':
    case 'model_imports.connections.list': case 'model_imports.connections.add': case 'model_imports.connections.rename':
    case 'model_imports.connections.remove': case 'model_imports.connections.restore': case 'model_imports.connections.accounts':
    case 'model_imports.connections.whoami': case 'model_imports.connections.logout': case 'downtown.models': case 'downtown.services':
      if (input.address) {
        input.downtown_id = create_downtown_id(input.address);
        delete input.address;
      }
      return { data: await call_cli_town(method, input, root) };
  }
  const blocks = new BlockManagement(root);
  const { block_id, operation_id } = input;
  switch (method) {
    case 'block.action': {
      const entry_id = await blocks.action_target(block_id, input.entry);
      if (!input.agent_id?.trim()) throw Error('Agent ID required');
      // 管道只接受已选择的 ID。重新核对登记状态，不启动 TUI 或按路径改选其他工作区。
      const { agent_id, workspace_id } = input;
      if (typeof workspace_id !== 'string' || !workspace_id.trim()) throw Error('Workspace ID required');
      await client.call('agent.get', { id: agent_id });
      const directory = (await client.call('workspace.list')).data as WorkspaceListData;
      if (!directory.items.some(item => item.workspace_id === workspace_id && item.registered && item.workspace_path)) {
        throw Error('Workspace not registered');
      }
      const response = await callServer<Record<string, unknown>>({
        agent_id, workspace_id, path: '/api/blocks/action', method: 'POST', timeoutMs: 120000,
        host: input.host, port: input.port, authToken: input.token,
        body: { block_name: entry_id, action_name: input.action_name, payload: input.payload },
      });
      return { data: { agent_id, workspace_id, entry_id, result: response.data, ok: response.success } };
    }
    case 'block.list': return { data: { blocks: await blocks.list() } };
    case 'block.inspect': return { data: { block: await blocks.inspect(block_id), inspected: true } };
    case 'block.install': return { data: { block: await blocks.install(input.source, input.ref, operation_id) } };
    case 'block.update': case 'block.reload':
      return { data: { block: await blocks.refresh(block_id, operation_id, method === 'block.update') } };
    case 'block.uninstall': return { data: { block: await blocks.uninstall(block_id, operation_id) } };
    case 'block.operation': {
      const row = await blocks.code.call(method, { operation_id }) as ReturnType<BlockSourceManager['operation']>;
      return { data: row ? { operation_id, block_id: row.block_id, block: row.result ? code_block_view(row.result) : null } : { operation_id, found: false } };
    }
    case 'block.configuration': return { data: await blocks.configuration(block_id) };
    case 'block.configure': {
      const saved = await blocks.configure(block_id, input.configuration, input.secrets, operation_id);
      return { data: saved && typeof saved === 'object' && 'kind' in saved ? { block: saved } : saved };
    }
    default: throw Error('Unknown local resource');
  }
}
try {
  const result = await request();
  process.stdout.write(JSON.stringify({ ...result, data: result.data ?? null }));
} catch (error) {
  const failure = error instanceof BlockSourceFailure ? error : as_resource_error(error);
  process.stdout.write(JSON.stringify({ error: { code: failure.code, exit_code: failure.exit_code, retryable: "retryable" in failure && failure.retryable }, meta: client?.get_meta() }));
}
