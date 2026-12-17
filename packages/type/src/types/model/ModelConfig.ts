/** Agent 默认模型与 Session 选模共用的可移植配置。授权身份由宿主独立管理。 */
import { is_model_reference, type ModelReference } from "../CityModel.js";

/** 用户可以覆盖的调用参数，省略即沿用所选来源的默认行为。 */
export interface ModelParams {
  /** 模型目录公布的推理档位 ID。 */
  reasoning_effort?: string;
}

/** 模型地址与调用参数；只有 Session 可以使用 @agent 继承地址。 */
export interface ModelConfig {
  /** 模型@Town 来源、模型@client:宿主来源；Session 可用 @agent。 */
  source: string;
  /** 跟随时覆盖 Agent 对应参数，独立选择时仅使用本配置。 */
  params?: ModelParams;
}

/** 编码模型 ID 与来源 ID，允许字段本身包含 @、% 及路径分隔符。 */
export function format_model_source(reference: ModelReference): string {
  if (!is_model_reference(reference)) throw new Error("model_reference_invalid");
  const origin = "client" in reference ? `client:${encodeURIComponent(reference.client)}` : encodeURIComponent(reference.downtown);
  return `${encodeURIComponent(reference.id)}@${origin}`;
}

/** 仅解析具体地址，继承由持有 Agent 上下文的 Session 负责。 */
export function parse_model_source(source: string): ModelReference {
  if (typeof source !== "string") throw new Error("model_source_invalid");
  const [model, origin, extra] = source.split("@");
  if (!model || !origin || extra !== undefined) throw new Error("model_source_invalid");
  const id = decodeURIComponent(model);
  const reference = origin.startsWith("client:")
    ? { id, client: decodeURIComponent(origin.slice(7)) }
    : { id, downtown: decodeURIComponent(origin) };
  if (!is_model_reference(reference)) throw new Error("model_source_invalid");
  return reference;
}

/** 在宿主输入和持久化恢复边界验证并复制配置，拒绝未知字段和递归继承。 */
export function read_model_config(input: ModelConfig, allow_agent = false): ModelConfig {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => key !== "source" && key !== "params")) {
    throw new Error("model_config_invalid");
  }
  const source = allow_agent && input.source === "@agent" ? "@agent" : format_model_source(parse_model_source(input.source));
  const params = input.params;
  if (params === undefined) return { source };
  if (!params || typeof params !== "object" || Array.isArray(params) || Object.keys(params).some(key => key !== "reasoning_effort")) {
    throw new Error("model_params_invalid");
  }
  const effort = params.reasoning_effort;
  if (effort === undefined) return { source };
  if (typeof effort !== "string" || !effort || effort.trim() !== effort) throw new Error("model_reasoning_effort_invalid");
  return { source, params: { reasoning_effort: effort } };
}
