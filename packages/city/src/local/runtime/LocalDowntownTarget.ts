/**
 * 持有数据根租约的宿主在打开凭据和运行库之前确定唯一目标。
 * 已有内置实例优先由调用方恢复；此处只处理尚未配置内置实例的宿主。
 * 未选中的历史来源保持原样，不能因其他来源失效而自动改选。
 */
import { randomUUID } from 'node:crypto';
import { ResourceError } from '../resources/ResourceError.js';
import type { LocalCityData } from '../types/LocalHost.js';
import { read_local_config } from './local_downtown_config.js';

export function select_local_target(
  data: Pick<LocalCityData, 'settings' | 'town_connections' | 'database'>,
  environment_id: string | undefined,
  requested_id: string | undefined,
) {
  const { settings, town_connections } = data;
  const local = read_local_config(settings.get('desktop.local_downtowns') ?? []);
  if (local.rejected.length) throw new ResourceError('dependency_conflict', 'Invalid local Downtown configuration', 4);
  const saved = town_connections.list({ include_removed: true });
  const candidates = new Map<string, boolean>();
  function include(id: string, enabled: boolean) {
    if (candidates.has(id)) throw new ResourceError('dependency_conflict', 'Duplicate Downtown identity', 4);
    candidates.set(id, enabled);
  }
  for (const item of local.configs) include(item.downtown_id, item.enabled);
  for (const item of saved) include(item.downtown_id, item.status === 'active');
  if (environment_id) include(environment_id, true);

  const requested = requested_id?.trim();
  if (requested_id !== undefined || candidates.size > 0) {
    if (!requested && candidates.size !== 1) {
      const available = [...candidates].filter(([, enabled]) => enabled).map(([id]) => id);
      if (!available.length) throw new ResourceError('dependency_conflict', 'No active Downtown is available', 4);
      throw new ResourceError('dependency_conflict', `Select one Downtown with DOWNCITY_DOWNTOWN_ID: ${available.join(', ')}`, 4);
    }
    const id = requested_id === undefined ? candidates.keys().next().value : requested;
    if (!id || !candidates.get(id)) throw new ResourceError('dependency_conflict', 'Selected Downtown is unavailable', 4);
    return { kind: 'direct', id } as const;
  }

  // 没有历史候选的本机根使用内置部署；配置和身份一起提交，不能覆盖残留的导入数据。
  if (settings.get('desktop.channel_groups') != null) throw new ResourceError('dependency_conflict', 'Missing Downtown deployment identity', 4);
  const id = `local:${randomUUID()}`;
  data.database.transaction(() => {
    settings.set('desktop.channel_groups', []);
    settings.set('desktop.model_deployment', { version: 1, downtown_id: id });
  });
  return { kind: 'embedded', id } as const;
}
