/**
 * Town 的连接、身份、宿主登录与持久任务契约。
 * City 不持有账户数据库或秘密；宿主核验身份后以稳定 scope 提交连接。
 */
import type { Downtown, DowntownUser, DowntownAccountProvider } from "@downcity/downtown";
import type { TownImageJobStore, TownImageJobOrigin } from "./TownImageJobs.js";

import type { TownSource } from "./TownResources.js";
export type { TownSource, TownSourceStatus, TownExecutionOptions } from "./TownResources.js";

/** 注册关系的非秘密身份事实。 */
export interface TownRegistrationOptions {
  /** 可改的展示名；不参与路由，缺省使用客户端名称。 */
  name?: string;
  /** 宿主核验并持久分配的授权来源；省略时创建仅在本进程有效的来源。 */
  auth_scope_id?: string;
  /** 来源能否跨进程恢复；只有宿主持久托管的凭据与 scope 才能设为 true。 */
  durable?: boolean;
}

/** 初始注册项与换号时提交的完整注册事实。 */
export interface TownRegistration extends TownRegistrationOptions {
  /** 由宿主创建并最终释放的独立客户端；resolver 只能续期同一主体。 */
  client: Downtown;
}

/** 受控用户视图，不提供本地凭据修改或管理员能力。 */
export type TownUser = Pick<DowntownUser, "ai" | "payment" | "relay" | "current" | "service" | "list_services" | "describe_service" | "openapi"> & {
  /** 只公开登录方式发现；交互、设备会话与凭据提交由宿主适配器处理。 */
  readonly account: Pick<DowntownUser["account"], "providers">;
};

/** 持有旧视图不延长身份有效期；每个请求都经过连接级门禁。 */
export interface TownConnection extends TownSource {
  /** 带 City 来源标签的受控普通用户能力。 */
  readonly user: TownUser;
}

/** 宿主可在身份提交门禁内持久化，以拒绝晚到回调。 */
export interface TownAuthContext {
  /** 发起交互时的连接与代次快照。 */
  connection: TownSource;
  /** 核验同一事务后提交完整身份；persist 在目标连接封闭期间执行，失败不发布新身份。 */
  commit(registration: TownRegistration, persist?: () => Promise<void>): Promise<TownConnection>;
}

/** 交互输入由宿主解释，不假定浏览器、PKCE 回调或输入组件存在。 */
export interface TownLoginInput {
  /** Downtown 发布的 Provider ID。 */
  provider: string;
  /** 宿主支持的交互参数；不保存到 City 目录。 */
  input?: Record<string, unknown>;
  /** 用户取消本次交互的信号。 */
  signal?: AbortSignal;
}

/** 登录状态不包含凭据；done 必须已在 context.commit 成功提交。 */
export interface TownLoginResult {
  /** 本次宿主交互的结果。 */
  status: "done" | "pending" | "cancelled";
  /** 宿主本地事务标识；不得用跨服务可能重名的远端 login_id 替代。 */
  transaction_id?: string;
}

/** 按连接编排登录，不创建 City 账户体系。 */
export interface TownAuthAdapter {
  /** 可选宿主自定义发现；省略时直接读取目标 Accounts Service 的公开 providers。 */
  login_providers?(connection: TownSource): Promise<DowntownAccountProvider[]>;
  /** 完成交互与主体核验，并通过 context.commit 原子提交凭据与注册。 */
  login(context: TownAuthContext, input: TownLoginInput): Promise<TownLoginResult>;
  /** 撤销目标设备会话，并通过 context.commit 提交新的 guest/已退出身份。 */
  logout(context: TownAuthContext): Promise<void>;
}

/** Town 实例配置；所有宿主能力都是显式注入。 */
export interface TownOptions {
  /** 列出模型时每个来源的最长等待毫秒数。超时只影响该来源，未设时仅听从调用方取消。 */
  catalog_timeout_ms?: number;
  /** 模型流正常读完且报告成功后通知宿主，绑定身份取自本次执行。 */
  on_model_success?: (model: import("@downcity/type").ModelReference, binding_id: string) => void;
  /** 初始连接集合，键为宿主持久化的 downtown_id。 */
  connections?: Readonly<Record<string, TownRegistration>>;
  /** 交互登录与凭据持久化适配器；无适配器时拒绝交互登录和退出。 */
  auth?: TownAuthAdapter;
  /** 图片任务来源仓储；缺省仅在当前 Town 内存中有效。 */
  image_jobs?: TownImageJobStore;
  /** 已迁往独立上游管理的任务由原执行域查询；未接管时返回 undefined，仍使用当前连接。 */
  read_external_image_job?: (origin: Readonly<TownImageJobOrigin>, signal?: AbortSignal) => Promise<import('@downcity/downtown').AIImageResult> | undefined;
  /** 恢复原任务授权，仅用于查询；宿主必须核验 endpoint 与原 scope，不得激活历史身份。 */
  resolve_image_user?: (origin: TownImageJobOrigin, signal?: AbortSignal) => Promise<{
    /** 只允许查询原任务，不提供历史账户的新建或其他计费能力。 */
    ai: Pick<DowntownUser["ai"], "image_result">;
  }>;
}

/** City 的执行绑定固定一个稳定 ID；仅宿主导入目录允许维护多个上游身份。 */
export type SourceScope = 'imports' | {
  /** 该运行期唯一允许登记的服务身份，不随登录、改名或目录刷新改变。 */
  readonly downtown_id: string;
};
