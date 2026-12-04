/**
 * AI 模型注册表模块。
 *
 * 负责模型注册校验、环境可用性判断和公开模型目录投影。
 * AIService 保留请求编排职责，不直接维护模型 Map 和目录序列化细节。
 */

import type {
  AIModelEnvRequirement,
  AIModelDefinition,
} from "../../types/AI.js";
import type { CityModelDescriptor, CityModelType } from "@downcity/type";
import type { ModelPricing } from "@downcity/type";
import { validate_model_context_window } from "./model-context-window.js";
import { validate_model_reasoning } from "./reasoning.js";

/** 模型环境变量读取函数。 */
type EnvReader = (key: string) => string | undefined;

/** 公开模型目录查询选项。 */
interface ModelCatalogOptions {
  /** 当前请求可读取的环境变量。 */
  env: EnvReader;
  /** 当前请求身份，决定是否返回管理字段。 */
  identity: "guest" | "user" | "admin";
  /** 根据运行时 action 计算模型公开模态。 */
  get_modalities: (model: AIModelDefinition) => string[];
  /** 根据运行时能力计算模型类别。 */
  get_model_type: (model: AIModelDefinition) => CityModelType;
}

/** AIService 使用的模型注册表。 */
export class AIModelRegistry {
  /** 按模型 ID 保存运行时配置。 */
  private readonly model_map = new Map<string, AIModelDefinition>();

  /** 注册一个或多个模型配置。 */
  register(...inputs: (AIModelDefinition | AIModelDefinition[])[]): void {
    const configs = inputs.flatMap((input) => Array.isArray(input) ? input : [input]);
    const prepared = new Map(this.model_map);
    for (const input of configs) {
      if (!input || typeof input !== "object" || typeof input.id !== "string" || !input.runtime || !input.runtime.actions) throw new TypeError("Invalid model definition");
      const config = copy_model_definition(input);
      if (prepared.has(config.id)) {
        throw new Error(`Duplicate model: ${config.id}`);
      }
      validate_model_context_window(config);
      validate_model_reasoning(config);
      validate_model_pricing(config.pricing);
      if (typeof config.name !== "string" || !config.name.trim()
        || (config.channel_id !== undefined && (typeof config.channel_id !== "string" || !config.channel_id.trim()))
        || (config.upstream_model !== undefined && (typeof config.upstream_model !== "string" || !config.upstream_model.trim()))) throw new TypeError("Model name, channel_id and upstream_model are required");
      const fields = ["id", "name", "description", "context_window", "tags", "pricing", "meta", "reasoning", "fallback", "bill", "channel_id", "upstream_model", "env", "runtime"];
      if (Object.keys(config).some((key) => !fields.includes(key))) throw new TypeError("Unknown model definition field");
      if (Object.keys(config.runtime).some((key) => !["actions", "stream", "prepare_stream"].includes(key))
        || (config.runtime.stream !== undefined && typeof config.runtime.stream !== "function")
        || (config.runtime.prepare_stream !== undefined && typeof config.runtime.prepare_stream !== "function")
        || Object.values(config.runtime.actions).some((action) => action !== undefined && typeof action !== "function")) throw new TypeError("Invalid model runtime");

      // 能力校验放在最后：它约束的是推导出的整体形状，先让作者声明的字段错误
      // 优先暴露，否则任何配置错误都会被「模型没有可执行能力」掩盖。
      validate_model_capability(config);
      prepared.set(config.id, config);
    }
    for (const [id, model] of prepared) this.model_map.set(id, model);
  }

  /** 完整全集提交前检查 fallback 引用；启动 use 可分批声明，ready 时统一检查。 */
  validate_references(): void {
    for (const model of this.list()) {
      for (const rule of model.fallback ?? []) {
        if (typeof rule.match !== "function" || !this.get(rule.model_id)?.runtime.stream) {
          throw new TypeError(`Invalid fallback reference: ${model.id} -> ${rule.model_id}`);
        }
      }
    }
  }

  /** 判断注册表是否包含模型。 */
  get size(): number {
    return this.model_map.size;
  }

  /** 按 ID 读取运行时模型配置。 */
  get(model_id: string): AIModelDefinition | undefined {
    return this.model_map.get(model_id);
  }

  /** 返回全部运行时模型配置。 */
  list(): AIModelDefinition[] {
    return [...this.model_map.values()];
  }

  /** 返回模型缺失的必填环境变量 key。 */
  get_missing_env(model: AIModelDefinition, env: EnvReader): string[] {
    return this.get_env_requirements(model)
      .filter((item) => item.required && !env(item.key))
      .map((item) => item.key);
  }

  /** 按身份和环境可用性生成公开模型目录。 */
  list_public(options: ModelCatalogOptions): CityModelDescriptor[] {
    const include_admin_fields = options.identity === "admin";
    const configs = include_admin_fields
      ? this.list()
      : this.list().filter((model) => this.get_missing_env(model, options.env).length === 0);

    return configs.map((model) => ({
      id: model.id,
      model_type: options.get_model_type(model),
      name: model.name,
      description: model.description ?? "",
      ...(model.context_window !== undefined
        ? { context_window: model.context_window }
        : {}),
      modalities: options.get_modalities(model),
      tags: [...(model.tags ?? [])],
      ...(model.pricing ? { pricing: clone_pricing(model.pricing) } : {}),
      meta: model.meta ? structuredClone(model.meta) : {},
      ...(model.reasoning ? { reasoning: structuredClone(model.reasoning) } : {}),
      ...(include_admin_fields
        ? { env_requirements: this.get_env_requirements(model) }
        : {}),
    }));
  }

  /** 将模型环境配置转换为公开需求列表。 */
  private get_env_requirements(model: AIModelDefinition): AIModelEnvRequirement[] {
    const requirements = model.env ? Object.entries(model.env) : [];

    return requirements.map(([key, description]) => ({
      key,
      description,
      required: true,
    }));
  }
}

/** 只复制模型声明的数据，函数沿用该代引用；不会遍历或冻结 Channel/Service。 */
export function copy_model_definition(model: AIModelDefinition): AIModelDefinition {
  return Object.freeze({
    ...model,
    ...(model.env ? { env: Object.freeze({ ...model.env }) } : {}),
    ...(model.meta ? { meta: structuredClone(model.meta) } : {}),
    ...(model.tags ? { tags: [...model.tags] } : {}),
    ...(model.reasoning ? { reasoning: structuredClone(model.reasoning) } : {}),
    ...(model.pricing ? { pricing: clone_pricing(model.pricing) } : {}),
    ...(model.fallback ? { fallback: model.fallback.map((rule) => Object.freeze({ ...rule })) } : {}),
    runtime: Object.freeze({ ...model.runtime, actions: Object.freeze({ ...model.runtime.actions }) }),
  });
}

/**
 * 校验模型至少具有一个可执行能力。
 *
 * 关键点（中文）
 * - 目录里的 `modalities`、`model_type` 都从 runtime 能力推导，空 runtime 无法推导
 *   出任何类别，属于注册错误。
 * - 如果留到请求阶段才暴露，部署者只能看到一个「模型什么也不支持」的运行时失败。
 */
function validate_model_capability(model: AIModelDefinition): void {
  const has_action = Object.values(model.runtime.actions).some(
    (action) => action !== undefined,
  );
  if (!model.runtime.stream && !has_action) {
    throw new Error(`Model ${model.id} has no executable capability`);
  }
}

/** 校验结构化价格，尽早拒绝无法用于目录或计费的配置。 */
function validate_model_pricing(pricing: AIModelDefinition["pricing"]): void {
  if (!pricing) return;
  const values: ModelPricing[] = pricing ? (Array.isArray(pricing) ? pricing : [pricing]) : [];
  for (const item of values) {
    if (!item.currency.trim() || !item.unit.trim()) throw new Error("Model pricing currency and unit are required");
    if (item.scale !== undefined && (!Number.isFinite(item.scale) || item.scale <= 0)) throw new Error("Model pricing scale must be positive");
    for (const [key, value] of Object.entries(item.rates)) {
      if (!key.trim() || !Number.isFinite(value) || value < 0) throw new Error("Model pricing rates must be non-negative finite numbers");
    }
    if (item.dimensions && Object.values(item.dimensions).some((value) => typeof value !== "string")) throw new Error("Model pricing dimensions must be strings");
  }
}

/** 复制公开价格，避免目录调用方修改注册表中的事实源。 */
function clone_pricing(pricing: AIModelDefinition["pricing"]): ModelPricing[] {
  const values: ModelPricing[] = pricing ? (Array.isArray(pricing) ? pricing : [pricing]) : [];
  return values.map((item) => ({
    ...item,
    rates: { ...item.rates },
    ...(item.dimensions ? { dimensions: { ...item.dimensions } } : {}),
  }));
}
