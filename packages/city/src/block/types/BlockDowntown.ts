/** Block 在单次调用与后台生命周期中共享的 Downtown 端口，只依赖公开数据协议。 */
import type { ModelReference } from "@downcity/type";
import type {
  FetchResponseLike, ServiceCatalogDetail, UserDecisionResult, UserImageJobResult, UserTtsResult, UserAsrResult,
} from "@downcity/downtown/contracts";
import type {
  TownModelClient, TownModelList, TownModelListOptions, TownModelRequest,
  TownDecisionInput, TownImageInput, TownTtsInput, TownAsrInput,
} from "../../town/types/TownModels.js";
import type {
  TownExecutionOptions, TownServiceCallInput, TownServiceEntry, TownServiceList,
} from "../../town/types/TownResources.js";

/** 只提供资源读取与调用，不包含连接管理或身份配置。 */
export interface BlockDowntown {
  /** 执行当前实例的模型请求，保留宿主的身份绑定与取消约束。 */
  readonly ai: {
    /** 聚合可用模型及各来源状态。 */
    list(options?: TownModelListOptions): Promise<TownModelList>;
    /** 为指定模型创建绑定当前身份的客户端。 */
    client(model: ModelReference, options?: TownExecutionOptions): TownModelClient;
    /** 执行结构化决策。 */
    decision(request: TownModelRequest<TownDecisionInput>): Promise<UserDecisionResult>;
    /** 创建图片任务，返回宿主可解析的任务标识。 */
    image_create(request: TownModelRequest<TownImageInput>): Promise<UserImageJobResult>;
    /** 从原始任务来源查询图片。 */
    image_result(input: {
      /** 创建时返回的本地任务标识。 */
      job_id: string;
      /** 取消本次查询。 */
      signal?: AbortSignal;
    }): Promise<UserImageJobResult>;
    /** 合成指定模型的语音消息。 */
    tts(request: TownModelRequest<TownTtsInput>): Promise<UserTtsResult>;
    /** 返回语音识别结果。 */
    asr(request: TownModelRequest<TownAsrInput>): Promise<UserAsrResult>;
  };
  /** 普通服务目录与显式来源调用。 */
  readonly services: {
    /** 读取当前服务目录，允许取消本次读取。 */
    list(options?: { /** 目录读取取消信号。 */ signal?: AbortSignal }): Promise<TownServiceList>;
    /** 查询指定来源的服务详情。 */
    describe(downtown_id: string, service_id: string, signal?: AbortSignal): Promise<TownServiceEntry & { detail: ServiceCatalogDetail }>;
    /** 按原始服务和动作标识提交请求。 */
    call(input: TownServiceCallInput): Promise<FetchResponseLike>;
  };
}
