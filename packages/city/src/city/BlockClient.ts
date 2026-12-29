/** Block 项目、交互与页面的 SDK 绑定。页面确认回调始终留在客户端。 */
import type { ResourceAccess } from './ResourceAccess.js';
import { source_blocks, builtin_blocks } from '../local/resources/DirectoryQueries.js';
import { source_client } from '../local/blocks/BlockSourceService.js';
import { project_methods, type ProjectManagement } from '../block/projects/ProjectManagement.js';
import { interaction_client, type InteractionClient } from './InteractionClient.js';
import type { BlockSnapshot } from '../block/types/BlockRuntime.js';
import type { CityCore } from './runtime/CityCore.js';
import { method_proxy } from './transport/MethodBinding.js';
import { ResourceError } from '../local/resources/ResourceError.js';

/** 绑定身份而非实例；窗口上下文随实际请求交给管理通道。 */
function block_actions(access: ResourceAccess, call: ResourceAccess['request']) {
  const actions = builtin_blocks.proxy(call);
  return {
    ...actions,
    ref(id: string) {
      if (!id.trim()) throw new ResourceError('validation_error', 'Block ID is required', 2);
      return Object.freeze({
        id, invoke: actions.invoke.bind(null, id), invoke_config: actions.invoke_config.bind(null, id),
        read: (agent: string, workspace: string, action: string, payload: import('./rpc/Resources.js').RpcJson = {}) =>
          access.project(workspace).read_action(agent, id, action, payload),
      });
    },
  };
}

export function block_client(access: ResourceAccess): ProjectManagement & ReturnType<typeof block_actions> & ReturnType<typeof source_blocks.proxy> & {
    /** 为本机内置页面调用指定交互窗口，回调不会序列化给宿主。 */
    with_view(view: import('../local/resources/NativeView.js').NativeView): ReturnType<typeof block_actions>;
    /** Local source management uses the same operations as CLI. */
    readonly sources: ReturnType<typeof source_client>;
    /** 本机客户端只读的已激活页面。 */
    page_catalog(): Promise<ReturnType<CityCore['projects']['page_catalog']>>;
    /** 确认回调留在客户端，宿主提供实际变更并在提交前重验。 */
    page_call(id: string, request: unknown, confirm: Parameters<CityCore['projects']['page_call']>[2]['confirm']): ReturnType<CityCore['projects']['page_call']>;
    /** 查询所有实际注册的 Block。 */
    list(): Promise<BlockSnapshot[]>;
    /** 受信客户端共享的交互入口。 */
    readonly interaction: InteractionClient & {
      /** 当前窗口看到的会话。失焦时取消 signal，异常断线也会自动撤销。 */
      observe_view(target: NonNullable<Parameters<CityCore['interaction']['definition']['observe_view']>[1]>, signal: AbortSignal, on_close: (error: Error) => void): Promise<void>;
    };
  } {
  return {
    ...block_actions(access, access.request),
    with_view: view => block_actions(access, (method, input) => access.management().call(method, input, { timeout_ms: 130000, view })),
    ...source_blocks.proxy(access.request),
    sources: source_client(access.request),
    page_catalog: async () => await access.request('page.catalog', {}) as ReturnType<CityCore['projects']['page_catalog']>,
    page_call: async (id, request, confirm) => await access.management().call('page.call', { id, request },
      { confirm, timeout_ms: 150000 }) as Awaited<ReturnType<CityCore['projects']['page_call']>>,
    interaction: {
      observe_view: async (target, signal, on_close) => {
        await access.management().watch({ visible_target: target }, { changes: () => {}, on_close }, signal);
      },
      ...interaction_client(access),
    },
    ...method_proxy<ProjectManagement>()(project_methods, async (method, [payload]) => {
      const input = payload as Record<string, unknown>;
      return access.resolve({
        direct: host => host.manage_project(method, input),
        managed: () => access.request(`city.blocks.${method}`, input),
      });
    }),
    list: () => access.resolve<BlockSnapshot[]>({
      direct: host => host.blocks.snapshots(),
      managed: client => client.call('city.blocks') as Promise<BlockSnapshot[]>,
      published: async () => {
        const blocks = await access.directory().list_blocks();
        if (!blocks) throw new ResourceError('capability_missing', 'Block directory unavailable', 5);
        return blocks;
      },
    }),
  };
}
