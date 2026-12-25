/** Town 统一模型目录、直接客户端和多模态执行契约。 */
import type { CityModelDescriptor, ModelReference, ModelClient } from "@downcity/type";
import type { UserDecisionInput, UserImageInput, UserTtsInput, UserAsrInput } from "@downcity/downtown/contracts";
import type { TownExecutionOptions, TownSourceStatus } from "./TownResources.js";

/** City 的可读目录项；model 是可持久化的结构化引用。 */
export interface TownModelEntry extends CityModelDescriptor {
  /** 不需要解析的来源与模型原始 ID。 */
  model: ModelReference;
  /** 远端服务或扩展直接模型。 */
  source_kind: "downtown" | "client";
  /** Downtown downtown_id 或直接模型稳定 source_id。 */
  source_id: string;
  /** 来源可读名称，不影响路由。 */
  source_name: string;
  /** 当前身份的非秘密绑定，恢复执行时必须传回。 */
  binding_id: string;
  /** 是否有宿主持久托管的来源。 */
  durable: boolean;
}

/** 一次聚合读取保留每个失败来源。 */
export interface TownModelList {
  /** 所有成功来源的模型条目；不合并同名模型。 */
  items: TownModelEntry[];
  /** 各 Downtown 的读取状态。直接模型是本地条目，不产生网络状态。 */
  sources: TownSourceStatus[];
}

/** 目录读取选项；显式刷新与普通读取共用同一来源的在途请求。 */
export interface TownModelListOptions {
  /** 只返回声明此能力的模型；不改变缓存的完整来源目录。 */
  modality?: string;
  /** 仅取消本次等待；最后一个等待者取消时中止来源目录请求。 */
  signal?: AbortSignal;
  /** 跳过未过期的目录快照，重新读取来源；并发刷新仍合并请求。 */
  refresh?: boolean;
}

/** 精确解析一个模型；不访问其他来源，也不自动替换授权身份。 */
export interface TownModelResolveOptions extends TownExecutionOptions {
  /** 要求模型声明此能力；缺失时返回明确的能力错误。 */
  modality?: string;
  /** 跳过此来源未过期的目录快照；并发刷新仍合并请求。 */
  refresh?: boolean;
}

/** 扩展直接 ModelClient 登记参数；只声明实际支持的文本能力。 */
export interface TownDirectModelRegistration {
  /** 扩展/宿主的稳定条目标识，重复登记必须失败。 */
  source_id: string;
  /** 底层客户端，id 不会被 Town 改写。 */
  client: ModelClient;
  /** 可选来源名称，用于模型选择器。 */
  name?: string;
  /** 来源可在重启后恢复时显式声明；宿主仍负责保存注册。 */
  durable?: boolean;
}

/** 多模态调用固定模型路由，input 中不能再提供 model 或 model_id。 */
export interface TownModelRequest<T> extends TownExecutionOptions {
  /** 结构化的 Downtown 与原始模型 ID。 */
  model: ModelReference;
  /** 原模态请求的业务字段；model 由 Town 唯一注入。 */
  input: T;
}

/** 删除路由字段，并恢复 TS 索引签名会掩盖的必要语义由运行时再次检查。 */
export type TownDecisionInput = Omit<UserDecisionInput, "model">;
/** 图片业务输入，目标模型来自外层 model。 */
export type TownImageInput = Omit<UserImageInput, "model">;
/** 语音合成业务输入。 */
export type TownTtsInput = Omit<UserTtsInput, "model">;
/** 语音识别业务输入。 */
export type TownAsrInput = Omit<UserAsrInput, "model">;

/** 包装器向 Agent 暴露身份快照，但不让 Agent 理解 Downtown。 */
export interface TownModelClient extends ModelClient {
  /** 此客户端所属 Downtown 与服务端模型的结构化引用。 */
  readonly model_reference: ModelReference;
  /** 宿主可持久化的不透明身份绑定；恢复时必须传回 resolver。 */
  readonly binding_id: string;
}
