/** 本机模型请求。客户端只提交文本与模型引用，服务商配置和账号凭据留在 City。 */
import { is_model_reference, supports_model_purpose, type ModelReference } from '@downcity/type';
import type { AIDecisionRequest, AIDecisionResult } from '@downcity/downtown/contracts';
import type { ResourceHost } from './types.js';
import { require_resource_value } from './ResourceError.js';

/** 仅保留客户端可处理的固定错误标识，服务商异常可能包含请求内容。 */
async function model_operation<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); }
  catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (/^town_(?:model_(?:required|not_found|source_unavailable|capability_unavailable|identity_confirmation_required)|connection_(?:not_found|changed)|source_unavailable)$/.test(code)) throw new Error(code);
    throw new Error(error instanceof Error && error.name === 'TimeoutError' ? 'town_model_timeout' : 'town_model_request_failed');
  }
}

export class ModelRequests {
  constructor(private readonly models: ResourceHost['city']['downtown']['models']) {}

  async resolve(model: ModelReference, binding_id?: string) {
    require_resource_value(is_model_reference(model), 'town_model_required');
    require_resource_value(binding_id === undefined || typeof binding_id === 'string' && binding_id.trim(), 'session_model_binding_changed');
    const entry = await model_operation(() => this.models.resolve(model, { binding_id }));
    require_resource_value(binding_id === undefined || entry.binding_id === binding_id, 'session_model_binding_changed');
    return entry;
  }

  async text(input: {
    /** 文本模型的结构化身份。 */ model: ModelReference;
    /** 指定时要求当前账号与选择时一致。 */ binding_id?: string;
    /** 当前任务的系统要求。 */ system: string;
    /** 用户提交的文本。 */ prompt: string;
    /** 仅在该模型明确支持时应用。 */ reasoning_effort?: string;
  }) {
    require_resource_value(typeof input?.system === 'string' && typeof input.prompt === 'string', 'Expected text input');
    const entry = await this.resolve(input.model, input.binding_id);
    require_resource_value(supports_model_purpose('chat', entry.modalities), 'town_model_capability_unavailable');
    return model_operation(async () => {
      const client = this.models.client(entry.model, { binding_id: entry.binding_id });
      const effort = input.reasoning_effort?.trim();
      const stream = await client.stream({
        messages: [
          { role: 'system', content: [{ type: 'text', text: input.system }] },
          { role: 'user', content: [{ type: 'text', text: input.prompt }] },
        ],
        ...(effort && entry.reasoning?.efforts.some(item => item.id === effort) ? { reasoning: { enabled: true, effort } } : {}),
      }, AbortSignal.timeout(120_000));
      let text = '';
      for await (const event of stream) {
        if (event.type === 'model_error') throw new Error('town_model_request_failed');
        if (event.type === 'text_delta') text += event.delta;
      }
      return text;
    });
  }

  async decision(model: ModelReference, input: AIDecisionRequest): Promise<AIDecisionResult> {
    require_resource_value(is_model_reference(model), 'town_model_required');
    require_resource_value(input?.state && Array.isArray(input.questions), 'Invalid decision request');
    return model_operation(async () => {
      const { binding_id } = this.models.client(model);
      return this.models.decision({ model, binding_id, input: { state: input.state, questions: input.questions }, signal: AbortSignal.timeout(60_000) });
    });
  }
}
