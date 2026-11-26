/**
 * Power 模型配置的执行边界读取。
 * 未配置时继承 Agent；显式配置必须同时包含完整引用和授权绑定，避免损坏配置被静默忽略。
 */
import { is_model_reference } from "@downcity/type";
import type { PowerModelBinding } from "./types/PowerModelConfig.js";

/** 为一次执行复制配置；调用者随后通过可信模型端口校验可用性。 */
export function read_power_model_configuration(config: Readonly<Record<string, unknown>>): PowerModelBinding | undefined {
  if (config.model === undefined && config.binding_id === undefined) return undefined;
  if (!is_model_reference(config.model) || typeof config.binding_id !== "string" || !config.binding_id.trim()) {
    throw new Error("power_model_configuration_required: select a model and its authorization binding");
  }
  return { model: { ...config.model }, binding_id: config.binding_id };
}
