/** 本机模型设置。宿主核对模型身份和用途，各层只保存自身覆盖值。 */
import { change_model, change_model_override, parse_model_source, supports_model_purpose, type ModelChange } from '@downcity/type';
import { agent_models } from '../repositories/AgentModels.js';
import type { AgentResources } from './AgentResources.js';
import { require_agent_id, require_resource_value, ResourceError } from './ResourceError.js';
import type { ResourceDependencies, ResourceHost } from './types.js';

/** 重置、停用无需访问目录；指定来源必须核对实际账号和模型能力。 */
export async function validate_model_change(host: ResourceHost, model_change: ModelChange) {
  const patch = change_model({}, model_change);
  const value = patch[model_change.purpose];
  if (value) {
    const entry = await host.city.downtown.models.resolve(parse_model_source(value.source), { binding_id: value.binding_id });
    if (value.binding_id !== undefined && entry.binding_id !== value.binding_id) throw new ResourceError('dependency_conflict', 'Model account changed', 4);
    require_resource_value(supports_model_purpose(model_change.purpose, entry.modalities), 'Model unavailable');
    const effort = patch.chat?.params?.reasoning_effort;
    require_resource_value(!effort || entry.reasoning?.efforts.some(item => item.id === effort), 'model_reasoning_effort_invalid');
  }
}

/** 显式 null 表示 City；缺失或错误的 Agent ID 不得回退成全局写入。 */
export class ModelSettings {
  constructor(private readonly host: ResourceHost, private readonly dependencies: ResourceDependencies,
    private readonly agents: AgentResources) {}

  async get_model_set(agent_id: string | null) {
    if (agent_id === null) return this.host.settings.models;
    require_agent_id(agent_id);
    this.dependencies.coordinator.assert_available(agent_id);
    const config = this.dependencies.agents.get(agent_id);
    if (!config || config.data_missing) throw new ResourceError('resource_not_found', 'agent_unavailable', 3);
    return agent_models(config.execution);
  }

  async change_model(change: ModelChange, agent_id: string | null) {
    if (agent_id !== null) require_agent_id(agent_id);
    await validate_model_change(this.host, change);
    if (agent_id !== null) return this.agents.change_model(agent_id, change);
    return this.dependencies.coordinator.mutate(async () => {
      const models = change_model_override(this.host.settings.models, change);
      this.host.settings.models = models;
      this.host.city.set_models(models);
      this.host.invalidate({ kind: 'settings', id: 'models', operation: 'updated' });
      return models;
    });
  }
}
