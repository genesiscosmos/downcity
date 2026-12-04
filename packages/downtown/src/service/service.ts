/**
 * Service — SDK 核心单元。
 *
 * 每个 Service = 一组 Action + 数据库表 + hook。
 * Action 是 Service 的一等能力单元，可独立被 client 调用。
 * Service 需要的基础设施（DB、Auth、Env）由 City 直接设为属性。
 */

import type { AnySQLiteTable } from "drizzle-orm/sqlite-core";
import type { AnyPgTable } from "drizzle-orm/pg-core";
import { Hook } from "./hook.js";
import { Action, type ActionFn } from "./action.js";
import type { CityTableApi } from "../store/table-api.js";
import type { RuntimeUser } from "../downtown/auth/types.js";
import type { Authenticator } from "../downtown/auth/authenticator.js";
import type { EnvProvider } from "../downtown/runtime.js";
import type { InstructionActionDefinition, InstructionCapable, InstructionDefinition } from "./instruction.js";
import type { RuntimeMetering } from "../types/Metering.js";
import type { DowntownQueue } from "../downtown/queue.js";
import type { DowntownStorage } from "../downtown/storage.js";
import type { DowntownRequestTransport } from "../downtown/types.js";
import type { ServiceDatabaseContext } from "../types/database/Database.js";
import type { ServiceDatabaseSchemas } from "./installable-service.js";
import type { ApiDocumentation, ServiceDiscoveryOptions } from "../types/ServiceDiscovery.js";

/**
 * 框架内部初始化入口。
 *
 * 使用模块私有 Symbol，避免 Service 子类覆盖 Downtown 掌握的生命周期入口。
 * 业务 Service 只能通过 `on_init()` 扩展自己的初始化逻辑。
 */
const SERVICE_INITIALIZE = Symbol("downcity.service.initialize");
const SERVICE_PREPARE_DATABASE = Symbol("downcity.service.prepare_database");
const SERVICE_MAINTENANCE = Symbol("downcity.service.maintenance");
const SERVICE_BEGIN_INITIALIZATION = Symbol("downcity.service.begin_initialization");
const SERVICE_FINISH_INITIALIZATION = Symbol("downcity.service.finish_initialization");

// ===========================================================================
// 鉴权级别
// ===========================================================================

/** 当前请求最终解析出的身份。 */
export type RouteIdentity = "guest" | "user" | "admin";
/** Action 可声明的可访问身份。空数组表示免登录。 */
export type RouteAuth = Array<Exclude<RouteIdentity, "guest">>;

// ===========================================================================
// Context — Action 的唯一上下文
// ===========================================================================

export interface Context {
  /** 请求参数（来自 client 的 input） */
  input: Record<string, unknown>;
  /** 本次请求在 hook / action 之间共享的临时上下文 */
  locals: Record<string, unknown>;
  /** 同一次 HTTP 请求共享的关联标识，用于串联路由、hook、Action 与错误响应。 */
  request_id?: string;
  /** 调用方自报的可选 City 来源，仅用于记录，绝不作为身份或授权条件。 */
  city_id?: string;
  /** 原始 HTTP Request，服务 webhook 等需要读取 header 时使用 */
  request?: Request;
  /** AI 等执行层组合的取消与期限信号；未提供时使用原始请求信号。 */
  abort_signal?: AbortSignal;
  /** 原始请求 body 文本，服务 webhook 等需要验签时使用 */
  raw_body?: string;
  /** 当前请求来源 transport。 */
  transport?: DowntownRequestTransport;
  /** Action 执行结果（after 阶段可用） */
  output?: unknown;
  /** 当前用户（user_token 解析成功时可用） */
  user?: RuntimeUser;
  /** 当前请求身份 */
  identity?: { kind: RouteIdentity };
  /** 当前解析的 variant（如 AI model、翻译语言对等）。由 Service 自行注入 */
  variant?: {
    /** variant 唯一 ID。 */
    id: string;
    /** variant 展示名称。 */
    name: string;
    /** AI 模型对应的真实上游模型 ID。 */
    upstream_model?: string;
    /** AI 模型所属 Channel ID。 */
    channel_id?: string;
    /** variant 可公开扩展信息。 */
    meta?: Record<string, unknown>;
  };
  /** 当前调用的标准化计量信息。由 Service 或 AIChannel 自行注入 */
  metering?: RuntimeMetering;
  /** Action 开始时间（框架自动填充） */
  started_at?: Date;
  /** Action 结束时间（框架自动填充） */
  ended_at?: Date;
  /** 异常对象（onError hook 可用，框架自动填充） */
  error?: Error;
  /** 当前 Service */
  service?: { id: string; name: string };
  /** 当前 Action */
  action?: { id: string };
  /** 数据表（框架注入） */
  db: Record<string, CityTableApi>;
  /** 读环境变量（框架注入） */
  env(key: string): string | undefined;
  /**
   * 延长请求外后台任务生命周期（Worker 等运行时注入）。
   *
   * 关键说明（中文）
   * - 长耗时任务不能阻塞前台 HTTP 请求
   * - 支持 waitUntil 的运行时会继续执行这里传入的 Promise
   */
  waitUntil?(promise: Promise<unknown>): void;
  /** Downtown 级异步队列能力（框架注入） */
  queue?: DowntownQueue;
  /** Downtown 默认存储能力（框架注入） */
  storage?: DowntownStorage;
}

// ===========================================================================
// EnvRequirement
// ===========================================================================

export interface EnvRequirement {
  key: string;
  description: string;
  required: boolean;
}

// ===========================================================================
// Action 注册选项
// ===========================================================================

export interface ActionOptions {
  /** HTTP 方法，默认 POST */
  method?: "GET" | "POST";
  /**
   * HTTP 请求体解析模式，默认 `json`。
   * `json` 将空请求体解析为 `{}`，无效 JSON 或非对象输入返回 400；
   * `raw` 保留原始文本供 webhook 验签等协议处理，不预先解析 JSON。
   */
  body?: "json" | "raw";
  /** 允许访问该 action 的身份集合；默认 `["user"]`，传 `[]` 表示免登录 */
  auth?: RouteAuth;
  /** 由发现接口和 OpenAPI 共用的公开文档及本地就绪检查。 */
  documentation?: ApiDocumentation;
}

/** 已注册 Action 及其供 Downtown 路由消费的 HTTP 元数据。 */
export interface ServiceActionDefinition {
  /** 已注册的 Action 实例，包含业务处理器及 Action hook。 */
  action: Action;
  /** Action 接受的 HTTP 方法，注册时默认归一化为 POST。 */
  method: "GET" | "POST";
  /**
   * HTTP 请求体解析模式；未指定时按 `json` 处理，注册时默认归一化为 `json`。
   * `json` 只接受 JSON 对象（空体为 `{}`），`raw` 保留原始请求体供业务自行处理。
   */
  body?: "json" | "raw";
  /** 已归一化的允许访问身份集合；空数组表示公开访问。 */
  auth: RouteAuth;
  /** 注册时声明的公开 API 文档。 */
  documentation?: ApiDocumentation;
}

/** Service route 支持的 HTTP 方法。 */
export type ServiceRouteMethod = "GET" | "POST" | "OPTIONS" | "ALL";

/**
 * 原生 HTTP route 处理器。
 *
 * 关键说明（中文）
 * - 处理器拿到完整 `Request`，并直接返回 `Response`
 * - 适用于 OAuth callback、第三方 webhook、better-auth 等外部协议入口
 */
export type ServiceNativeRouteHandler = (request: Request) => Promise<Response> | Response;

/**
 * Service 拥有的原生 HTTP route 定义。
 */
export interface ServiceNativeRouteDefinition {
  /** HTTP 方法，`ALL` 表示匹配所有方法。 */
  method: ServiceRouteMethod;
  /** Service namespace 内的路径，例如 `/auth/*`。 */
  path: string;
  /** 允许访问该 route 的身份集合；空数组表示公开。 */
  auth: RouteAuth;
  /** 原生 HTTP route 处理器。 */
  handler: ServiceNativeRouteHandler;
  /** 原生协议的公开说明、schema 和本地就绪检查。 */
  documentation?: ApiDocumentation;
}

/**
 * 归一化 action 鉴权配置。
 *
 * 关键说明（中文）
 * - 默认值仍然是 `["user"]`
 * - `[]` 表示 guest / user / admin 都可访问
 * - 返回值会去重，方便 City 在路由层统一处理
 */
export function normalizeRouteAuth(auth?: RouteAuth): RouteAuth {
  if (auth === undefined) return ["user"];
  return [...new Set(auth)];
}

// ===========================================================================
// Service
// ===========================================================================

export class Service<TNext = never> {
  /** 同一实例的更新和短准备操作按调用顺序提交；失败不阻断后项。 */
  private update_tail: Promise<unknown> = Promise.resolve();
  /** 每个操作仅绑定一次，包括直接 Action.run 调用。 */
  private readonly operation_bindings = new WeakMap<Context, Promise<void>>();
  /** 子类配置快照；借用函数与资源引用，不冻结宿主对象。 */
  private readonly operation_configs = new WeakMap<object, unknown>();

  /** 从框架开始装配到全部 Service 完成初始化之间不接受运行更新。 */
  private initialization_state: "new" | "starting" | "ready" = "new";

  /** 完整替换可更新配置；调用时隔离提交意图，FIFO 只负责后续准备和发布。 */
  renew(next_config: TNext): Promise<void> {
    let captured: TNext;
    try {
      if (this.initialization_state === "starting") throw new Error(`Service ${this.id} initialization is in progress`);
      captured = this.copy_renew_config(next_config) as TNext;
    } catch (error) { return Promise.reject(error); }
    return this.serialize_update(async () => {
      if (this.initialization_state === "starting") throw new Error(`Service ${this.id} initialization is in progress`);
      const publish = await this.on_renew(captured);
      publish();
    });
  }

  /** 默认隔离配置外层；子类按其配置类型复制嵌套数据，函数和资源保持借用引用。
   * 内部返回值擦除类型，避免不同更新类型影响 Service 容器的可赋值性；公开 renew 仍由 TNext 限定。
   */
  protected copy_renew_config(next_config: TNext): unknown {
    if (!next_config || typeof next_config !== "object" || Array.isArray(next_config)) throw new TypeError("renew requires a configuration object");
    return { ...next_config };
  }

  /** 仅在宿主开始初始化前允许声明启动配置。 */
  protected require_registration_open(): void {
    if (this.initialization_state !== "new") throw new Error(`Service ${this.id} startup-only registration is closed; use renew after ready`);
  }

  /** 需要运行资源的服务可明确拒绝启动前 renew。 */
  protected require_initialized(): void {
    if (this.initialization_state !== "ready") throw new Error(`Service ${this.id} renew requires Downtown.ready() to complete`);
  }

  [SERVICE_BEGIN_INITIALIZATION](): void { this.initialization_state = "starting"; }
  [SERVICE_FINISH_INITIALIZATION](): void { this.initialization_state = "ready"; }

  /** 子类先校验并准备全部状态，返回不含 await 的发布函数。默认不支持更新。 */
  protected on_renew(_next_config: TNext): Promise<() => void> | (() => void) {
    throw new Error(`Service ${this.id} does not support renew`);
  }

  /** 与本实例配置提交共用 FIFO，供有联合持久化提交的子类协调使用。 */
  protected serialize_update<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.update_tail.then(operation);
    this.update_tail = result.catch(() => {});
    return result;
  }

  /** 在操作进入异步 hook 前捕获配置；native 与直接业务入口须明确使用自己的边界。 */
  protected on_bind_operation(_ctx: Context): Promise<void> | void {}

  /** 按操作对象捕获一次不可变配置；长期 Reader 等资源仍保留原对象引用。 */
  protected operation_config<T>(ctx: object, current: T): T {
    if (!this.operation_configs.has(ctx)) this.operation_configs.set(ctx, current);
    return this.operation_configs.get(ctx) as T;
  }

  /** 框架内部入口，重复进入同一操作不会重新绑定。 */
  _bind_operation(ctx: Context): Promise<void> {
    let binding = this.operation_bindings.get(ctx);
    if (!binding) {
      try { binding = Promise.resolve(this.on_bind_operation(ctx)); }
      catch (error) { binding = Promise.reject(error); }
      this.operation_bindings.set(ctx, binding);
    }
    return binding;
  }

  readonly id: string;
  readonly name: string;
  /** Service 级 hook，该 Service 下所有 Action 共享 */
  readonly hook = new Hook();
  tables?: Record<string, AnySQLiteTable | AnyPgTable>;
  /** 按数据库方言声明表与部署 DDL；初始化时先选择，再注入运行能力。 */
  readonly database_schemas?: ServiceDatabaseSchemas;
  readonly env?: EnvRequirement[];
  /** 当前模块可选的说明文档。 */
  instruction?: InstructionDefinition;
  /** 服务级公开说明及本地条件检查。 */
  readonly discovery: ServiceDiscoveryOptions;

  /** Action 注册表 */
  private actionMap = new Map<string, ServiceActionDefinition>();
  /** 原生 HTTP route 注册表 */
  private nativeRouteMap = new Map<string, ServiceNativeRouteDefinition>();

  // ========== Downtown 注入 ==========

  _authenticator?: Authenticator;
  _env?: EnvProvider;

  /** 服务公网 URL */
  _baseURL?: string;

  /** Downtown 级异步队列能力 */
  _queue?: DowntownQueue;

  /** Downtown 默认存储能力 */
  _storage?: DowntownStorage;

  /** 当前 Service 可使用的受限数据库能力；仅由 Downtown 初始化阶段注入。 */
  _database?: ServiceDatabaseContext;

  /** 当前 Service 声明的数据表；仅由 Downtown 初始化阶段注入。 */
  _tables?: Record<string, CityTableApi>;

  constructor(options: ServiceDiscoveryOptions & {
    /** 服务唯一 ID，也是 HTTP namespace。 */
    id: string;
    /** 服务展示名称，默认使用 ID。 */
    name?: string;
    /** 服务拥有的数据表。 */
    tables?: Record<string, AnySQLiteTable | AnyPgTable>;
    /** 可公开的环境变量声明，禁止包含实际值。 */
    env?: EnvRequirement[];
  }) {
    this.id = options.id;
    this.name = options.name ?? options.id;
    this.tables = options.tables;
    this.env = options.env;
    this.discovery = {
      description: options.description,
      requirements: options.requirements,
      availability: options.availability,
    };
  }

  // ========== 生命周期 ==========

  /**
   * 执行框架内部初始化流程。
   *
   * 该入口由 `initialize_service()` 通过模块私有 Symbol 调用，子类无法覆盖。
   */
  async [SERVICE_INITIALIZE](): Promise<void> {
    await this.on_init();
  }

  /**
   * Service 自定义初始化扩展点。
   *
   * 子类只应覆盖该方法处理自身状态，框架级安装流程由 Downtown 独立保证。
   */
  protected async on_init(): Promise<void> {}

  /** 部署阶段执行幂等数据库准备；不得依赖 on_init 已完成。 */
  protected async on_prepare_database(): Promise<void> {}

  /** 周期执行有界的数据维护，不能替代请求时的有效期校验。 */
  protected async on_maintenance(): Promise<void> {}

  /** 框架内部数据库准备入口。 */
  async [SERVICE_PREPARE_DATABASE](): Promise<void> {
    await this.on_prepare_database();
  }

  /** 框架内部周期维护入口。 */
  async [SERVICE_MAINTENANCE](): Promise<void> {
    await this.on_maintenance();
  }

  /**
   * 读取当前 Service 的受限数据库能力。
   *
   * 关键说明（中文）
   * - Service 只能访问 Downtown 投影给自己的数据库能力
   * - 该入口用于 Repository 等跨请求长期对象，Action 内仍优先使用 ctx.db
   */
  protected require_service_database(): ServiceDatabaseContext {
    if (!this._database) throw new Error(`Service database is not initialized: ${this.id}`);
    return this._database;
  }

  /** 读取当前 Service 自己声明的数据表。 */
  protected require_service_table<TRow extends Record<string, unknown>>(name: string): CityTableApi<TRow> {
    const table = this._tables?.[name];
    if (!table) throw new Error(`Service table is not initialized: ${this.id}.${name}`);
    return table as CityTableApi<TRow>;
  }

  // ========== Action 注册 ==========

  /**
   * 注册一个 Action（默认 POST、JSON 对象请求体，auth=["user"]）。
   */
  action(id: string, fn: ActionFn, opts?: ActionOptions): Action {
    if (this.actionMap.has(id)) {
      throw new Error(`Duplicate action: ${this.id}.${id}`);
    }
    const action = new Action(id, async (ctx) => {
      ctx.action ??= { id };
      await this._bind_operation(ctx);
      return fn(ctx);
    }, opts?.documentation);
    this.actionMap.set(id, {
      action,
      method: opts?.method ?? "POST",
      body: opts?.body ?? "json",
      auth: normalizeRouteAuth(opts?.auth),
      documentation: opts?.documentation,
    });
    return action;
  }

  /** 获取已注册的 Action */
  get(id: string): Action | undefined {
    return this.actionMap.get(id)?.action;
  }

  /** 列出所有已注册的 Action */
  list(): Action[] {
    return [...this.actionMap.values()].map((e) => e.action);
  }

  /** 列出 Action 及其元数据（Downtown 内部使用） */
  _listActionDefs(): ServiceActionDefinition[] {
    return [...this.actionMap.values()];
  }

  /**
   * 注册原生 HTTP route（Downtown 内部使用）。
   */
  _registerNativeRoute(definition: {
    /** 接受的方法；ALL 匹配所有方法。 */
    method: ServiceRouteMethod;
    /** namespace 内的原生路径，可包含 wildcard。 */
    path: string;
    /** 可访问身份，默认 user。 */
    auth?: RouteAuth;
    /** 直接处理原始 Request 的回调。 */
    handler: ServiceNativeRouteHandler;
    /** 原生协议的公开文档。 */
    documentation?: ApiDocumentation;
  }): void {
    const path = normalizeNativeRoutePath(definition.path);
    const method = definition.method;
    const key = `${method} ${path}`;
    if (this.nativeRouteMap.has(key)) {
      throw new Error(`Duplicate native route: ${this.id}.${method} ${path}`);
    }
    this.nativeRouteMap.set(key, {
      method,
      path,
      auth: normalizeRouteAuth(definition.auth),
      handler: definition.handler,
      documentation: definition.documentation,
    });
  }

  /** 列出原生 HTTP route 及其元数据（Downtown 内部使用）。 */
  _listNativeRouteDefs(): ServiceNativeRouteDefinition[] {
    return [...this.nativeRouteMap.values()];
  }

  /**
   * 返回 instruction 聚合时使用的动作定义。
   */
  _listInstructionActions(): InstructionActionDefinition[] {
    return this._listActionDefs().map((item) => ({
      id: item.action.id,
      method: item.method,
      auth: item.auth,
      documentation: item.documentation,
    }));
  }
}

/** 在首次异步数据库准备前关闭启动注册；仅供 Downtown 内部使用。 */
export function begin_service_initialization(service: Service): void { service[SERVICE_BEGIN_INITIALIZATION](); }

/** 全部服务初始化成功后开放运行更新；失败保持关闭，不恢复可修改的启动状态。 */
export function finish_service_initialization(service: Service): void { service[SERVICE_FINISH_INITIALIZATION](); }

/** 执行 Service 自定义初始化；仅供 Downtown 内部生命周期编排使用，不从公共入口导出。 */
export async function initialize_service(service: Service): Promise<void> {
  await service[SERVICE_INITIALIZE]();
}

/** 执行 Service 部署阶段的幂等数据库准备。 */
export async function prepare_service_database(service: Service): Promise<void> {
  await service[SERVICE_PREPARE_DATABASE]();
}

/** 执行 Service 周期维护。 */
export async function maintain_service(service: Service): Promise<void> {
  await service[SERVICE_MAINTENANCE]();
}

export type InstructionService = Service & InstructionCapable;

/**
 * 归一化 Service namespace 内的原生 route 路径。
 */
function normalizeNativeRoutePath(path: string): string {
  const normalized = `/${path.replace(/^\/+/, "")}`;
  return normalized === "/" ? "" : normalized;
}
