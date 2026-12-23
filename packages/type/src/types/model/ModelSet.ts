/** 按用途解析模型。每层只保存显式覆盖，不缓存客户端或凭据。 */
import { parse_model_source, type ModelParams } from './ModelConfig.js';

/** 用途和目录类别相互独立，区分图像理解与生成、语音输入与输出。 */
export const model_purposes = ['chat', 'decision', 'vision', 'image', 'video', 'asr', 'tts', 'embedding', 'rerank'] as const;
export type ModelPurpose = typeof model_purposes[number];

/** 允许随模型保存的默认参数。 */
interface PurposeParams {
  /** 对话默认推理强度。 */
  chat: ModelParams;
  /** 生图默认规格。 */
  image: {
    /** 服务支持的输出尺寸。 */
    size?: string;
    /** 模型的质量档位。 */
    quality?: string;
  };
  /** 语音合成选项。 */
  tts: {
    /** 合成音色。 */
    voice?: string;
    /** 正数语速倍率。 */
    speed?: number;
  };
}

/** 每项选择完整覆盖父级的地址、授权绑定和参数。 */
export interface PurposeModel<P extends ModelPurpose> {
  /** 具体模型地址，不接受递归继承标识。 */
  source: string;
  /** 宿主确认的非秘密授权身份，直接客户端可缺省。 */
  binding_id?: string;
  /** 仅允许当前用途支持的参数。 */
  params?: P extends keyof PurposeParams ? PurposeParams[P] : never;
}

/** 按用途记录当前层的模型选择。缺省继承，null 明确关闭。 */
export type ModelSetConfig = { [P in ModelPurpose]?: PurposeModel<P> | null };

/** 校验模型目录公布的能力；不依据名称或展示分类推断。 */
export function supports_model_purpose(purpose: ModelPurpose, modalities: readonly string[]): boolean {
  return purpose === 'chat' ? modalities.some(item => ['stream', 'text', 'openai'].includes(item)) : modalities.includes(purpose);
}

const parameters: Partial<Record<ModelPurpose, readonly string[]>> = {
  chat: ['reasoning_effort'], image: ['size', 'quality'], tts: ['voice', 'speed'],
};
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function text(value: unknown): value is string {
  return typeof value === 'string' && !!value && value.trim() === value;
}

/** 在写入和恢复边界拒绝拼写错误、跨用途参数及无效地址。 */
export function read_model_set(input: unknown): ModelSetConfig {
  if (!record(input)) throw new Error('model_set_invalid');
  const result: ModelSetConfig = {};
  for (const [key, value] of Object.entries(input)) {
    const purpose = model_purposes.find(item => item === key);
    if (!purpose) throw new Error('model_purpose_invalid');
    if (value === undefined) continue;
    if (value === null) { result[purpose] = null; continue; }
    if (!record(value) || Object.keys(value).some(field => !['source', 'binding_id', 'params'].includes(field))
      || !text(value.source) || (value.binding_id !== undefined && !text(value.binding_id))) throw new Error('model_selection_invalid');
    parse_model_source(value.source);
    const params = value.params;
    if (params !== undefined) {
      const allowed = parameters[purpose];
      if (!allowed || !record(params) || Object.entries(params).some(([name, item]) => !allowed.includes(name)
        || (name === 'speed' ? typeof item !== 'number' || !Number.isFinite(item) || item <= 0 : !text(item)))) throw new Error('model_params_invalid');
    }
    Object.assign(result, { [purpose]: { source: value.source, ...(value.binding_id ? { binding_id: value.binding_id } : {}), ...(params ? { params: { ...params } } : {}) } });
  }
  return result;
}

/** 延迟读取父级，修改默认值无需改写子级。函数来源由宿主在配置变更时校验。 */
export class ModelSet {
  constructor(private readonly local: ModelSetConfig | (() => ModelSetConfig) = {}, private readonly parent?: ModelSet | (() => ModelSet | undefined)) {
    if (typeof local !== 'function') this.local = read_model_set(local);
  }

  /** 读取本层覆盖；用于区分继承与恰好选中了上级同款模型。 */
  own<P extends ModelPurpose>(purpose: P): ModelSetConfig[P] {
    const value = (typeof this.local === 'function' ? this.local() : this.local)[purpose];
    return value == null ? value : structuredClone(value);
  }

  /** 只有省略时才查询上级，明确禁用立即停止解析。 */
  resolve<P extends ModelPurpose>(purpose: P): ModelSetConfig[P] {
    const value = this.own(purpose);
    if (value !== undefined) return value;
    return (typeof this.parent === 'function' ? this.parent() : this.parent)?.resolve(purpose);
  }
}
