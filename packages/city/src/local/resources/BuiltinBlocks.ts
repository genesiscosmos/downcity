/** 本机内置 Block 管理。只接受发行方装配的注册，不能借宿主动作调用第三方工程。 */
import type { BlockJsonValue } from '../../block/index.js';
import type { LocalBlockRegistration } from '../types/LocalBlock.js';
import type { LocalBlockStartup } from '../runtime/LocalBlockStartup.js';
import type { ResourceCoordinator } from './ResourceCoordinator.js';
import type { ResourceHost } from './types.js';
import { require_resource_value, ResourceError } from './ResourceError.js';

/** 注册清单由宿主启动时注入，初始化失败的条目仍可展示和重试。 */
export class BuiltinBlocks {
  constructor(
    private readonly city: ResourceHost['city'],
    private readonly coordinator: ResourceCoordinator,
    private readonly registrations: readonly LocalBlockRegistration[],
    private readonly background?: LocalBlockStartup,
  ) {}

  /** 同一次读取返回登记信息和生命周期，避免给每个 Block 发一次查询。 */
  async builtin_catalog() {
    return builtin_catalog(this.city, this.registrations, this.background);
  }

  private async provide(id: string, action: string) {
    require_resource_value(typeof id === 'string' && !!id && typeof action === 'string' && !!action, 'Expected Block and action IDs');
    if (id === 'interaction') return;
    const registration = this.registrations.find(item => item.block.name === id);
    if (!registration) throw new ResourceError('resource_not_found', 'Unknown builtin Block', 3);
    await this.city.blocks.add(registration);
  }

  /** 只调用指定注册的宿主管理动作；Agent 工具仍使用各自的作用域。 */
  async invoke(id: string, action: string, input?: BlockJsonValue) {
    await this.provide(id, action);
    return this.city.blocks.invoke(id, action, input);
  }

  /** 和资源移除共用写队列，初始化期间不持有写锁。 */
  async invoke_config(id: string, action: string, input?: BlockJsonValue) {
    await this.provide(id, action);
    return this.coordinator.mutate(() => this.city.blocks.invoke_config(id, action, input));
  }
}

/** 启动期间与连接就绪后共用同一只读投影。 */
export function builtin_catalog(city: ResourceHost['city'], registrations: readonly LocalBlockRegistration[], background?: LocalBlockStartup) {
  const states = new Map(background?.snapshots().map(item => [item.name, item]));
  for (const state of city.blocks.snapshots()) states.set(state.name, state);
  const loading = background?.is_loading() ?? false;
  const entries = [{ block: city.interaction.definition, has_mainview: true, has_config: false, readme: undefined }, ...registrations];
  return entries.map(({ block, readme, has_mainview, has_config }) => {
    const { name, title, title_locales, description } = block;
    const state = states.get(name);
    return { block: { name, title, title_locales, description }, readme, has_mainview, has_config,
      status: state?.status ?? (loading ? 'initializing' : 'error'), error: state?.cleanup_error || state?.last_error };
  });
}
