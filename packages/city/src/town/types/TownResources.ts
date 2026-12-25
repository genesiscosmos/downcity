/** Town 目录与调用共享的数据契约，不依赖连接管理、身份适配器或具体宿主。 */
import type { ServiceCatalogSummary, ServiceRequestOptions } from "@downcity/downtown/contracts";

/** 对宿主和界面公开的非秘密连接投影。 */
export interface TownSource {
  /** 稳定连接标识，不含冒号，改名不改变此值。 */
  downtown_id: string;
  /** 可读名称。 */
  name: string;
  /** 当前目标地址；变更地址必须替换身份 scope。 */
  endpoint_url: string;
  /** 已核验主体与目标地址的非秘密授权来源。 */
  auth_scope_id: string;
  /** 当前注册代次；重新注册后旧句柄失效。 */
  revision: number;
  /** 宿主是否能持久恢复这个来源。 */
  durable: boolean;
}

/** 每个目录独立报告的可用性，错误码不包含上游正文或凭据。 */
export interface TownSourceStatus extends TownSource {
  /** 本次来源目录读取是否成功。 */
  status: "available" | "unavailable";
  /** 不可用时的稳定错误码，界面可据此提示登录或重试。 */
  error_code?: string;
}

/** 模型或后台工作恢复时传入的执行约束。 */
export interface TownExecutionOptions {
  /** 已确认的非秘密身份绑定；不匹配时拒绝而不自动接受当前账户。 */
  binding_id?: string;
  /** 取消请求及结果消费。 */
  signal?: AbortSignal;
}

/** Service 目录项保留所属连接与原始 Service ID。 */
export interface TownServiceEntry extends ServiceCatalogSummary {
  /** 目录来源连接。 */
  downtown_id: string;
  /** 该连接可读名称。 */
  source_name: string;
  /** 当前调用所需身份绑定。 */
  binding_id: string;
}

/** Service 聚合结果；单个来源失败不会抹掉其他来源。 */
export interface TownServiceList {
  /** 成功读取的 Service 项，不合并同名 ID。 */
  items: TownServiceEntry[];
  /** 每个连接的成功/失败状态。 */
  sources: Array<TownSource & { /** 本次目录读取结果。 */ status: "available" | "unavailable"; /** 有界错误码。 */ error_code?: string }>;
}

/** 由目标连接明确执行 Service Action；不会根据当前连接重路由。 */
export interface TownServiceCallInput {
  /** 目标连接。 */
  downtown_id: string;
  /** 目标连接内的原始 Service ID。 */
  service_id: string;
  /** Service 内原始 Action ID。 */
  action_id: string;
  /** JSON/raw 请求契约；method 与 body 由调用者按 Service 说明提供。 */
  request?: ServiceRequestOptions;
  /** 恢复后台工作时的身份绑定。 */
  binding_id?: string;
}
