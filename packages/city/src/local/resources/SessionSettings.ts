/** 会话配置只公开模型引用及有效窗口；模型客户端和账号凭据留在宿主。 */
import type { Agent, AgentSession, AgentSessionSettings } from '@downcity/agent';
import { change_model, format_model_source, parse_model_source, read_model_config, supports_model_purpose } from '@downcity/type';
import type { ResourceDependencies } from './types.js';
import { require_resource_value, ResourceError } from './ResourceError.js';

/** 仅从现有选择生成快照，读取不访问远端目录。 */
export function session_settings(agent: Agent, session: AgentSession) {
  const config = session.get('model_config');
  const owner = agent.models.resolve('chat');
  const model = session.get('model');
  const inherited = config.source === '@agent';
  const effort = config.params?.reasoning_effort ?? (inherited ? owner?.params?.reasoning_effort : undefined);
  return { config, effective_model: model?.model_reference ?? null,
    binding_id: model?.binding_id ?? (inherited ? agent.model?.binding_id : undefined),
    agent_model: owner ? parse_model_source(owner.source) : undefined,
    context_windows: { ...agent.context_windows, session: session.get('context_window') },
    model_context_window: session.get('model_context_window'),
    ...(typeof effort === 'string' && effort ? { reasoning_effort: effort } : {}) };
}

/** 先核对账号、用途和推理档位，再交给 Session 原子应用。 */
export async function apply_session_settings(host: NonNullable<ResourceDependencies['host']>, agent: Agent,
  session: AgentSession, settings: AgentSessionSettings) {
  const { model, model_change } = settings;
  require_resource_value(!(model !== undefined && model_change !== undefined), 'Conflicting model selections');
  if (model_change !== undefined) {
    const patch = change_model({}, model_change);
    const value = patch[model_change.purpose];
    if (value) {
      const entry = await host.city.town.models.resolve(parse_model_source(value.source), { binding_id: value.binding_id });
      if (entry.binding_id !== value.binding_id) throw new ResourceError('dependency_conflict', 'Model account changed', 4);
      require_resource_value(supports_model_purpose(model_change.purpose, entry.modalities), 'Model unavailable');
      const effort = patch.chat?.params?.reasoning_effort;
      require_resource_value(!effort || entry.reasoning?.efforts.some(item => item.id === effort), 'model_reasoning_effort_invalid');
    }
  }
  if (model !== undefined) {
    const config = read_model_config(model, true);
    if (config.source !== '@agent' || config.params) {
      const reference = config.source === '@agent' ? agent.model?.model_reference : parse_model_source(config.source);
      require_resource_value(reference, 'Model missing');
      const current = session.models.get('chat');
      const binding_id = config.source === '@agent' ? agent.model?.binding_id
        : current?.source === format_model_source(reference) ? current.binding_id : undefined;
      const entry = await host.city.town.models.resolve(reference, { binding_id });
      if (binding_id !== undefined && entry.binding_id !== binding_id) throw new ResourceError('dependency_conflict', 'Model account changed', 4);
      require_resource_value(supports_model_purpose('chat', entry.modalities), 'Model unavailable');
      const effort = config.params?.reasoning_effort;
      require_resource_value(!effort || entry.reasoning?.efforts.some(item => item.id === effort), 'model_reasoning_effort_invalid');
    }
  }
  await session.set(settings);
}
