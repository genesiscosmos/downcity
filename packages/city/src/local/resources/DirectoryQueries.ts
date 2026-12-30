/** 本机目录公开查询。客户端、握手能力与宿主分派共用声明，调用前仍经过资源预检。 */
import { type AsyncKey, named_methods } from '../../city/transport/MethodBinding.js';
import type { TownAccountViews } from './TownAccountViews.js';
import type { BuiltinBlocks } from './BuiltinBlocks.js';
import type { AgentResources } from './AgentResources.js';
import { validate_resource_input } from './ResourceInput.js';

/** 本机查询的字段个数必须匹配资源方法的参数个数。 */
export type ArgumentNames<F> = F extends (...args: infer A) => unknown ? readonly string[] & { /** 由原生方法约束的位置参数个数。 */ length: A['length'] } : never;
export type Call = (path: string, input: Record<string, unknown>) => Promise<unknown>;

/** 管理通道只接受完整的已注册操作名，不能按客户端传来的属性路径遍历服务。 */
export function directory<T>() {
  return <K extends AsyncKey<T>>(
    prefix: string, definitions: { [P in K]: ArgumentNames<T[P]> },
    codec?: {
      /** 将 SDK 的嵌套参数转换为 CLI 和 IPC 共用的扁平请求。 */
      encode(name: K, fields: Record<string, unknown>): Record<string, unknown>;
      /** 只从预检后的字段恢复业务参数，不信任请求内的嵌套对象。 */
      decode(name: K, input: Record<string, unknown>): Record<string, unknown>;
    },
  ) => {
    const methods = named_methods<T>()(definitions);
    const path = (name: string) => `${prefix}.${name}`;
    return {
      proxy: (call: Call) => methods.proxy((name, fields) => {
        const input = codec ? codec.encode(name, fields) : fields;
        validate_resource_input(path(name), input);
        return call(path(name), input);
      }),
      bind: (target: T) => methods.names.map(name => [path(name),
        (input: Record<string, unknown>) => methods.invoke(target, name, codec ? codec.decode(name, input) : input)] as const),
    };
  };
}

export const agent_queries = directory<AgentResources>()('agent', {
  catalog: [], exists: ['id'], definition: ['id'], import_candidates: [], import_existing: ['agent_ids'],
});
/** 预检已验证 Agent ID。列表保留完整筛选参数，删除状态仅查询持久化结果。 */
export function bind_agents(agents: AgentResources): import('./ResourceRegistry.js').Binding[] {
  return [
    ...agent_queries.bind(agents),
    ['agent.list', async input => agents.list(input)],
    ['agent.get', input => agents.get(String(input.id), input.include_instruction === true)],
    ['agent.deletion.inspect', input => agents.deletion.inspect(String(input.id))],
    ['agent.deletion.result', input => agents.deletion.operation_result(String(input.id), String(input.operation_id ?? ''))],
  ];
}

/** 与模型配置分开，只允许查询已成功使用的模型引用。 */
export const model_queries = directory<Pick<import('../repositories/LocalSettingRepository.js').LocalSettingRepository, 'recent_models'>>()('model', { recent_models: [] });

/** 读写共用声明；实际变更仍由宿主的写队列串行执行。 */
export const model_settings = directory<import('./ModelSettings.js').ModelSettings>()('model', {
  get_model_set: ['agent_id'], change_model: ['change', 'agent_id'],
});

/** 仅本机管理通道公开，和第三方工程管理方法互不重叠。 */
export const source_blocks = directory<import('../blocks/LocalBlockPlatform.js').LocalBlockPlatform>()('source', {
  source_catalog: [], source_readme: ['id'], source_resource: ['id', 'generation', 'resource', 'protocol'],
  invoke_renderer: ['block_id', 'protocol_id', 'generation', 'surface', 'action', 'input'],
});

/** Built-in actions have a separate, registration-only dispatch target. */
export const builtin_blocks = directory<BuiltinBlocks>()('builtin', {
  builtin_catalog: [], invoke: ['id', 'action', 'input'], invoke_config: ['id', 'action', 'input'],
});

/** 账户投影只绑定到本机管理通道。 */
export const account_views = directory<TownAccountViews>()('account', { current: ['id'], providers: ['id'], resources: ['downtown_id', 'resource'] });

/** Interactive login is restricted to the local authenticated channel. */
export const login_operations = directory<import('../runtime/TownLogins.js').TownLogins>()('account', {
  login: ['id', 'provider', 'owner'], login_result: ['id'], continue_login: ['id', 'input'],
  cancel_login: ['id'], cancel_logins: ['owner'],
});

/** 本机连接的配置操作，不对远程 RPC 开放。 */
export const local_downtowns = directory<import('../runtime/LocalDowntowns.js').LocalDowntowns>()('downtown', {
  list: [], usage: ['days'], reload: [], gateway_models: ['input'], save: ['input'], remove: ['id', 'revision'],
});

/** 监听配置只在本机管理通道绑定，不能经公开 HTTP 反向配置自身。 */
export const remote_settings = directory<import('../runtime/LocalRemote.js').LocalRemote>()('remote', {
  get: [], configure: ['config'], set_remote_url: ['url'],
});

/** 仅本机管理连接可读，查询范围由完整会话身份限定。 */
export const shell_queries = directory<import('./SessionShells.js').SessionShells>()('shell', {
  session_shells: ['owner'], session_shell_output: ['address'],
});

/** 短模型调用与会话执行共用当前宿主的目录。 */
export const model_requests = directory<import('./ModelRequests.js').ModelRequests>()('model', {
  resolve: ['model', 'binding_id'], text: ['input'], decision: ['model', 'input'],
});

/** 设置迁移只提供两个明确的偏好值。 */
export const desktop_preferences = directory<Pick<import('../repositories/LocalSettingRepository.js').LocalSettingRepository, 'desktop_seed'>>()('desktop', { desktop_seed: [] });

/** 只接受单次窗口请求的回复。 */
export const desktop_events = directory<import('./DesktopEvents.js').DesktopEvents>()('desktop', { reply: ['request_id', 'value'] });
