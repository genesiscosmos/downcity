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

/** 单次只修改一个用途；必须显式给出 selection，避免缺字段被误解为重置。 */
export type ModelChange = {
  [P in ModelPurpose]: {
    /** 本次修改的用途，同时限定可写入的参数。 */
    purpose: P;
    /** 具体选择覆盖本层，undefined 恢复继承，null 关闭该用途。 */
    selection: ModelSetConfig[P];
  }
}[ModelPurpose];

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

function assert_purpose(value: unknown): asserts value is ModelPurpose {
  if (!model_purposes.some(purpose => purpose === value)) throw new Error('model_purpose_invalid');
}

/** City、Agent 和 Group 按用途保存选择。省略时读取上层，City 省略表示未配置。 */
export type ModelOverrides = { [P in ModelPurpose]?: PurposeModel<P> };

/** 读取已保存的模型配置，清除不再支持的关闭标记。 */
export function read_model_overrides(input: unknown): ModelOverrides {
  const models = read_model_set(input);
  for (const purpose of model_purposes) if (models[purpose] === null) delete models[purpose];
  return models as ModelOverrides;
}

/** City、Agent 和 Group 的单项写入只能指定模型或清除覆盖。 */
export function change_model_override(current: ModelOverrides, change: ModelChange): ModelOverrides {
  if (change.selection === null) throw new Error('model_selection_invalid');
  return read_model_overrides(change_model(current, change));
}

/** 同步复制并验证单用途输入，异步写入时无需再依赖调用方持有的对象。 */
function read_change(input: unknown): ModelChange {
  if (!record(input) || !Object.hasOwn(input, 'purpose') || !Object.hasOwn(input, 'selection')
    || Object.keys(input).some(key => key !== 'purpose' && key !== 'selection')) throw new Error('model_change_invalid');
  const { purpose, selection } = input;
  assert_purpose(purpose);
  const checked = read_model_set({ [purpose]: selection });
  return { purpose, selection: checked[purpose] } as ModelChange;
}

/** 只合并本层配置，不将上级的选择展开或写入本层。 */
export function change_model(current: ModelSetConfig, change: ModelChange): ModelSetConfig {
  const { purpose, selection } = read_change(change);
  const next = read_model_set(current);
  if (selection === undefined) delete next[purpose];
  else Object.assign(next, { [purpose]: selection });
  return next;
}

/** 动态读取父层。宿主提供单用途写入口；独立配置由实例自身维护。 */
export class ModelSet<Writable extends ModelPurpose = ModelPurpose, Disablable extends Writable = Writable> {
  constructor(
    private local: ModelSetConfig | (() => ModelSetConfig) = {},
    private readonly parent?: ModelSet | (() => ModelSet | undefined),
    private readonly write?: (change: ModelChange) => void | Promise<void>,
  ) {
    if (typeof local !== 'function') this.local = read_model_set(local);
  }

  /** 读取本层覆盖；用于区分继承与恰好选中了上级同款模型。 */
  own<P extends ModelPurpose>(purpose: P): ModelSetConfig[P] {
    assert_purpose(purpose);
    const value = (typeof this.local === 'function' ? this.local() : this.local)[purpose];
    return value == null ? value : structuredClone(value);
  }

  /** 返回当前生效的选择，包含从上级继承的值。 */
  get<P extends ModelPurpose>(purpose: P): ModelSetConfig[P] { return this.resolve(purpose); }

  /** 指定完整选择；关闭与恢复继承必须显式调用对应方法。 */
  async set<P extends Writable>(purpose: P, selection: PurposeModel<NoInfer<P>>): Promise<void> {
    if (selection == null) throw new Error('model_selection_invalid');
    await this.apply(read_change({ purpose, selection }));
  }

  /** 删除本层覆盖，恢复动态继承。 */
  async reset(purpose: Writable): Promise<void> { await this.apply(read_change({ purpose, selection: undefined })); }

  /** 明确阻止从父层继承。 */
  async disable(purpose: Disablable): Promise<void> { await this.apply(read_change({ purpose, selection: null })); }

  private async apply(change: ModelChange): Promise<void> {
    if (this.write) return this.write(change);
    if (typeof this.local === 'function') throw new Error('model_set_readonly');
    this.local = change_model(this.local, change);
  }

  /** 只有省略时才查询上级，明确禁用立即停止解析。 */
  resolve<P extends ModelPurpose>(purpose: P): ModelSetConfig[P] {
    const value = this.own(purpose);
    if (value !== undefined) return value;
    return (typeof this.parent === 'function' ? this.parent() : this.parent)?.resolve(purpose);
  }
}
