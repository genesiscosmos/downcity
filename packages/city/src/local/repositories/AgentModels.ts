/** Agent 定义只保存 execution.models；管理接口的对话字段作为编辑视图。 */
import { format_model_source, is_model_reference, parse_model_source, read_model_set, type JsonObject, type ModelSetConfig } from '@downcity/type';

/** 将编辑视图的对话选择与其他用途合并。 */
export function agent_models(execution?: JsonObject): ModelSetConfig {
  const models = read_model_set(execution?.models ?? {});
  if (is_model_reference(execution?.model)) {
    const { model, binding_id, reasoning_effort } = execution;
    if (models.chat) throw new Error('duplicate_chat_selection');
    models.chat = {
      source: format_model_source(model),
      ...(typeof binding_id === 'string' && binding_id ? { binding_id } : {}),
      ...(typeof reasoning_effort === 'string' && reasoning_effort ? { params: { reasoning_effort } } : {}),
    };
  }
  return models;
}

/** 保留其他执行策略，分离宿主直接管理的聊天字段。 */
export function project_models(execution: JsonObject, models: ModelSetConfig): JsonObject {
  const result = { ...execution };
  const { chat, ...others } = models;
  // 未指定聊天模型时，其他用途的编辑不得擦除扩展定义自有的 model 字段。
  if (chat || result.model === undefined || is_model_reference(result.model)) {
    delete result.model;
    delete result.binding_id;
    delete result.reasoning_effort;
  }
  delete result.models;
  if (chat) {
    result.model = { ...parse_model_source(chat.source) };
    if (chat.binding_id) result.binding_id = chat.binding_id;
    if (chat.params?.reasoning_effort) result.reasoning_effort = chat.params.reasoning_effort;
  }
  if (Object.keys(others).length || chat === null) result.models = { ...others, ...(chat === null ? { chat: null } : {}) } as JsonObject;
  return result;
}

/** 按用途保存，不重复写入对话地址和授权。 */
export function store_models(execution: JsonObject): JsonObject {
  const result = structuredClone(execution);
  const models = agent_models(result);
  // 扩展定义可带私有 model 字段；只有完整模型引用可迁入聊天用途。
  if (!is_model_reference(result.model)) return result;
  delete result.model;
  delete result.binding_id;
  delete result.reasoning_effort;
  if (Object.keys(models).length) result.models = models as JsonObject;
  else delete result.models;
  return result;
}
