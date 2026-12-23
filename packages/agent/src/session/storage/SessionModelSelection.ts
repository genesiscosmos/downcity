/** Session 本层选模记录的读写边界。聊天沿用能表达 @agent 参数覆盖的配置，其他用途独立继承。 */
import { read_context_window, read_model_config, read_model_set } from "@downcity/type";
import type { StoredSessionModel } from "@/types/store/AgentSessionConfiguration.js";

/** 拒绝绕过聊天绑定流程的第二份选择，保留显式关闭的用途。 */
export function read_session_models(input: unknown): NonNullable<StoredSessionModel["models"]> {
  const { chat, ...models } = read_model_set(input);
  if (chat !== undefined) throw new Error("session_chat_requires_model");
  return models;
}

/** 宿主写入、数据库恢复、只读浏览共用相同的校验，不解析客户端。 */
export function read_session_selection(input: StoredSessionModel): StoredSessionModel {
  const config = read_model_config(input.config, true);
  const binding_id = input.binding_id;
  if (binding_id !== null && (typeof binding_id !== "string" || !binding_id.trim() || config.source === "@agent")) {
    throw new Error("session_model_binding_invalid");
  }
  const models = input.models === undefined ? undefined : read_session_models(input.models);
  const context_window = read_context_window(input.context_window);
  return { config, binding_id, context_window, ...(models && Object.keys(models).length ? { models } : {}) };
}

/** Fork 与数据库清理使用同一条件，避免只选其他用途的会话丢失设置。 */
export function has_session_selection(selection: StoredSessionModel): boolean {
  return selection.config.source !== "@agent" || !!selection.config.params || selection.context_window !== undefined
    || Object.keys(selection.models ?? {}).length > 0;
}
