/** 本机目录公开查询。客户端、握手能力与宿主分派共用声明，调用前仍经过资源预检。 */
import { type AsyncKey, named_methods } from '../../city/transport/MethodBinding.js';
import type { AgentResources } from './AgentResources.js';
import type { GroupResources } from './GroupResources.js';
import type { WorkspaceResources } from './WorkspaceResources.js';
import { validate_resource_input } from './ResourceInput.js';

/** 本机查询的字段个数必须匹配资源方法的参数个数。 */
type ArgumentNames<F> = F extends (...args: infer A) => unknown ? readonly string[] & { /** 由原生方法约束的位置参数个数。 */ length: A['length'] } : never;
type Call = (path: string, input: Record<string, unknown>) => Promise<unknown>;

/** 管理通道只接受完整的已注册操作名，不能按客户端传来的属性路径遍历服务。 */
function directory<T>() {
  return <K extends AsyncKey<T>>(
    prefix: string, definitions: { [P in K]: ArgumentNames<T[P]> },
  ) => {
    const methods = named_methods<T>()(definitions);
    const path = (name: string) => `${prefix}.${name}`;
    return {
      proxy: (call: Call) => methods.proxy((name, input) => {
        validate_resource_input(path(name), input);
        return call(path(name), input);
      }),
      bind: (target: T) => methods.names.map(name => [path(name),
        (input: Record<string, unknown>) => methods.invoke(target, name, input)] as const),
    };
  };
}

export const agent_queries = directory<AgentResources>()('agent', { catalog: [], definition: ['id'] });
export const group_queries = directory<GroupResources>()('group', { catalog: [], get: ['id'] });
export const workspace_queries = directory<WorkspaceResources>()('workspace', { catalog: [] });
