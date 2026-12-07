/**
 * AI Service 模块。
 *
 * AIService 处理所有 AI 通路（SDK 通路 + OpenAI 兼容通路）。
 * 通过 action() 注册 modality action，通过 resolve() 匹配模型和 action。
 *
 * 鉴权由 City 在路由入口统一强制执行。
 *
 * 路由（City 自动生成）：
 * - POST /v1/ai/stream           — Downcity Model Protocol 模型流
 * - POST /v1/ai/video            — 视频生成
 * - POST /v1/ai/image/create     — 创建图片生成任务
 * - POST /v1/ai/image/result     — 查询图片生成任务
 * - POST /v1/ai/chat/completions — OpenAI 兼容端点
 * - GET  /v1/ai/models           — 模型列表
 */

import { Service, type Context } from "../service.js";
import type { ServiceAvailability } from "../../types/ServiceDiscovery.js";
import { ai_api_documentation, ai_service_instruction } from "./documentation.js";
import { httpError } from "../../utils/helpers.js";
import type { ActionFn } from "../action.js";
import { pgAsyncJobs, sqliteAsyncJobs } from "../async-job/schema.js";
import type { ServiceDatabaseSchemas } from "../installable-service.js";
import { MODEL_PROTOCOL_VERSION, read_model_error } from "@downcity/type";
import type { CityModelDescriptor, CityModelType, ModelCall, ModelError } from "@downcity/type";
import type {
  AIChannelStreamResult,
  AIDecisionRequest,
  AIModelActions,
  AIModelDefinition,
  AIResolvedAction,
  AIResolvedRoutingPlan,
  AIRoutingFallbackReason,
  AIServiceOptions,
  AIModelStreamPolicy,
} from "../../types/AI.js";
import type {
  OpenAIChatCompletionRequest,
} from "../../types/AITransport.js";
import {
  attach_resolved_reasoning,
  resolve_model_reasoning,
} from "./reasoning.js";
import { AIModelRegistry, copy_model_definition } from "./model-registry.js";
import { prepare_operation_models, read_operation_routing } from "./operation-models.js";
import type { AIServiceRenew } from "../../types/ServiceRenew.js";
import {
  project_model_call_for_execution,
  resolve_text_routing_plan,
} from "./model-routing.js";
import { ai_settlement_jobs, ai_usage_records } from "./ai-usage-schema.js";
import { pg_ai_settlement_jobs, pg_ai_usage_records } from "./ai-usage-schema.pg.js";
import type {
  AdminAIUsageResult,
  AdminUsageQuery,
  AIDailyUsageResult,
  AIRecentUsageResult,
  AIUsageRecord,
  UserDailyUsageQuery,
  UserRecentAIUsageQuery,
} from "../../types/AIUsage.js";
import type { AISettlementJobRecord } from "../../types/AISettlementRuntime.js";
import {
  create_city_language_model_stream,
  decode_city_language_model_request,
  prepare_city_language_model_call,
  ModelStreamExecutionError,
} from "./language-model-stream.js";
import {
  create_openai_chat_completion_response,
  openai_chat_request_to_language_model_call,
} from "./OpenAIChatCompletionsAdapter.js";
import {
  isResponse,
  readOptionalString,
} from "./ai-service-values.js";
import {
  AIImageJobRuntime,
  IMAGE_ACTION_MODES,
  IMAGE_FETCH_ACTION,
} from "./AIImageJobRuntime.js";
import { AISettlementRuntime } from "./AISettlementRuntime.js";
import { validate_ai_decision_request, validate_ai_decision_result } from "./decision-validation.js";
import { RelayRuntime } from "../relay/runtime.js";
import { execute_model_stream, resolve_model_stream_policy } from "./model-stream-policy.js";
import { build_error_response } from "../../downtown/http/error-response.js";
import type { RelayCatalogRecord } from "../../types/Relay.js";
import { relay_tables } from "../relay/schema.js";
import { pg_relay_tables } from "../relay/schema.pg.js";

/** AIService 直接暴露的 action 模态列表。模型流与图片任务使用独立 handler。 */
const MODALITIES = ["video", "tts", "asr", "decision"] as const;
/** 用户侧默认以 text 模态排序模型 */
const DEFAULT_MODEL_MODE = "text";
/** Downcity Model Protocol 原生运行模式。 */
const LANGUAGE_MODEL_MODE = "language_model";
type Modality = (typeof MODALITIES)[number];
type EnvReader = (key: string) => string | undefined;

/** 判断 AIChannel runtime 是否返回了标准模型流结果。 */
function is_language_model_stream_result(value: unknown): value is AIChannelStreamResult {
  if (!value || typeof value !== "object") return false;
  const stream = (value as { stream?: unknown }).stream;
  return Boolean(stream && typeof stream === "object" && "getReader" in stream &&
    typeof (stream as { getReader?: unknown }).getReader === "function");
}


export class AIService extends Service<AIServiceRenew> {
  /** 按 Downtown 数据库方言声明持久化表，由核心在初始化前选择。 */
  override readonly database_schemas: ServiceDatabaseSchemas;
  /** 模型注册表 */
  private models = new AIModelRegistry();
  private readonly operation_models = new WeakMap<Context, AIModelRegistry>();
  private readonly operation_policies = new WeakMap<Context, AIModelStreamPolicy>();

  /** AI 计量与可靠结算运行时。 */
  private readonly settlement_runtime: AISettlementRuntime;
  /** AI 图片异步任务运行时。 */
  private readonly image_runtime: AIImageJobRuntime;
  /** 所有语言模型入口共享的事件层期限。 */
  private model_stream_policy: AIModelStreamPolicy;
  /** 仅在最终响应边界调用，路由和重试不读取展示策略。 */
  private readonly customize_error_message: AIServiceOptions["customize_error_message"];
  /** 可选模型中转控制与执行层。 */
  readonly relay?: RelayRuntime;

  constructor(options: AIServiceOptions = {}) {
    super({
      id: "ai",
      name: "AI",
      description: "提供模型目录、文本模型流、OpenAI兼容对话、图片任务及语音、视频和决策能力。",
      requirements: ["注册模型及Channel并配置模型要求的环境变量。", "AI用量与结算持久化存储；图片任务创建需要Downtown Queue。"],
    });
    this.instruction = ai_service_instruction;
    this.model_stream_policy = resolve_model_stream_policy(options.model_stream);
    this.customize_error_message = options.customize_error_message;
    this.database_schemas = {
      sqlite: {
        tables: {
          async_jobs: sqliteAsyncJobs,
          usage_records: ai_usage_records,
          settlement_jobs: ai_settlement_jobs,
          ...(options.relay ? relay_tables : {}),
        },
      },
      postgresql: {
        tables: {
          async_jobs: pgAsyncJobs,
          usage_records: pg_ai_usage_records,
          settlement_jobs: pg_ai_settlement_jobs,
          ...(options.relay ? pg_relay_tables : {}),
        },
      },
    };
    if (options.relay) this.relay = new RelayRuntime(this, (operation) => this.serialize_update(operation));
    this.settlement_runtime = new AISettlementRuntime({ credits: options.credits });
    this.image_runtime = new AIImageJobRuntime({
      image_max_pending_duration_ms: options.image_max_pending_duration_ms,
      resolve_action: (query, env, ctx) => this.resolve_bound(query, env, ctx),
      resolve_model: (model_id, ctx) => this.models_for(ctx).get(model_id),
      attach_resolved_model: (ctx, model, mode) => this.attachResolvedModel(ctx, model, mode),
    }, this.settlement_runtime);

    // 为每个 modality 注册 routing action
    for (const modality of MODALITIES) {
      this.action(modality, async (ctx) => this.handleModality(modality, ctx), {
        auth: ["user", "admin"],
        documentation: this.action_documentation(modality),
      }).before((ctx) => this.settlement_runtime.precheck(ctx));
    }

    // `/stream` 是 CityModel 唯一模型流入口，不经过旧 UIMessage action。
    this.action("stream", async (ctx) => {
      try {
        return await this.handleLanguageModelStream(ctx);
      } catch (error) {
        throw this.finalize_execution_error(error);
      }
    }, {
      auth: ["user", "admin"], documentation: this.action_documentation("stream"),
    }).before(async (ctx) => { await Promise.all([this.settlement_runtime.precheck(ctx), this.relay?.precheck(ctx)]); });

    // 图片生成的任务式端点。SDK 通过 image_create / image_result 显式访问。
    this.action("image/create", async (ctx) => this.image_runtime.create_job(ctx), {
      auth: ["user", "admin"], documentation: this.action_documentation("image/create"),
    }).before((ctx) => this.settlement_runtime.precheck(ctx));
    this.action("image/result", async (ctx) => this.image_runtime.read_job(ctx), {
      auth: ["user", "admin"], documentation: this.action_documentation("image/result"),
    });
    this.action(IMAGE_FETCH_ACTION, async (ctx) => this.image_runtime.fetch_job(ctx), {
      auth: ["admin"], documentation: this.action_documentation(IMAGE_FETCH_ACTION),
    });

    // OpenAI 兼容端点
    this.action("chat/completions", async (ctx) => this.handleChatCompletions(ctx), {
      auth: ["user", "admin"], documentation: this.action_documentation("chat/completions"),
    }).before(async (ctx) => { await Promise.all([this.settlement_runtime.precheck(ctx), this.relay?.precheck(ctx)]); });

    // Queue 只负责唤醒；数据库 Settlement Job 才是可靠结算事实源。
    this.action("settlement/process", async (ctx) => {
      const usage_id = readOptionalString(ctx.input.usage_id);
      if (!usage_id) throw httpError(422, "usage_id is required");
      return await this.settlement_runtime.process_settlement(ctx, usage_id);
    }, { auth: ["admin"], documentation: this.action_documentation("settlement/process") });

    // 模型列表走同一路径，根据身份决定可见范围。
    this.action("models", async (ctx) => {
      const items = this.list_operation_models(ctx, ctx.env, ctx.identity?.kind ?? "guest");
      if (!this.relay) return { items };
      const descriptors = this.list_operation_models(ctx, () => "configured", "user");
      const relay_items = await this.relay.list_models(ctx, descriptors);
      const native_items = ctx.locals.relay_principal ? [] : items.filter((item) => !this.models_for(ctx).get(item.id)?.runtime.stream);
      return { items: [...relay_items, ...native_items] };
    }, { method: "GET", auth: ["user", "admin"], documentation: this.action_documentation("models") });
  }

  /** 给注册文档附加无副作用的本地检查；目录查询不执行模型或上游探测。 */
  private action_documentation(action_id: string) {
    return {
      ...ai_api_documentation[action_id]!,
      availability: () => this.check_action_availability(action_id),
    };
  }

  /** 按入口检查依赖；模型参数和账户范围仍由实际调用校验。 */
  private check_action_availability(action_id: string): ServiceAvailability {
    if (!this._env || !this._database || !this._tables?.usage_records || !this._tables?.settlement_jobs) {
      return { status: "unavailable", reason: "AI运行依赖尚未初始化。" };
    }
    if (action_id === "models") {
      return this.relay
        ? { status: "unknown", reason: "Relay目录需根据调用身份读取持久化可见范围。" }
        : { status: "ready" };
    }
    if (action_id === "settlement/process") return { status: "ready" };
    if (action_id.startsWith("image/")) {
      if (!this._tables?.async_jobs) return { status: "unavailable", reason: "图片任务存储尚未初始化。" };
      if (action_id === "image/result") return { status: "ready" };
      try {
        if (!this._queue) return { status: "unavailable", reason: "图片任务需要后台队列。" };
        this._queue.require_available();
      } catch {
        return { status: "unavailable", reason: "图片任务后台队列不可用。" };
      }
    }
    if (this.relay && ["stream", "chat/completions"].includes(action_id)) {
      return { status: "unknown", reason: "Relay模型路由需根据调用身份与持久化目录确定。" };
    }
    const mode = action_id === "stream" || action_id === "chat/completions"
      ? LANGUAGE_MODEL_MODE
      : action_id.startsWith("image/") ? "image" : action_id;
    const candidates = this.models.list().filter((model) => Boolean(this.getAction(model, mode)));
    if (!candidates.length) return { status: "unavailable", reason: "尚未注册支持此入口的模型。" };
    const configured = candidates.filter((model) => this.models.get_missing_env(model, (key) => this._env!.get(key)).length === 0);
    return configured.length
      ? { status: "ready" }
      : { status: "unavailable", reason: "此入口的模型缺少必要环境配置。" };
  }

  // ========== 模型注册 ==========

  use(...inputs: (AIModelDefinition | AIModelDefinition[])[]): this {
    this.require_registration_open();
    this.models.register(...inputs);
    return this;
  }

  listModels(): AIModelDefinition[] {
    return this.models.list().map(copy_model_definition);
  }

  hasAction(): boolean {
    return this.models.size > 0;
  }

  /** 部署阶段统一准备 AI 与可选 Relay 的查询索引。 */
  protected override async on_prepare_database(): Promise<void> {
    const database = this.require_service_database();
    await this.settlement_runtime.prepare_database(database);
    if (this.relay) {
      await this.relay.prepare_database(
        database,
        this.require_service_table<RelayCatalogRecord>("relay_catalog"),
        this.models.list(),
      );
    }
  }

  /** 绑定 AI 与 Relay 的运行时存储，不执行结构 DDL。 */
  protected override async on_init(): Promise<void> {
    const database = this.require_service_database();
    if (this.relay) {
      await this.relay.initialize({
        database,
        table: <T extends Record<string, unknown>>(name: string) => this.require_service_table<T>(name),
      }, () => this.models.list());
    }
    await this.settlement_runtime.initialize({
      database,
      usage_records: this.require_service_table<AIUsageRecord>("usage_records"),
      settlement_jobs: this.require_service_table<AISettlementJobRecord>("settlement_jobs"),
    });
    this.models.validate_references();
  }

  /** 周期恢复持久化结算任务；不在启动和数据库准备阶段扣费。 */
  protected override async on_maintenance(): Promise<void> {
    await this.settlement_runtime.maintenance();
  }

  /** UsageService 使用的 AI 技术用量只读入口。 */
  async aggregate_user_daily_usage(input: UserDailyUsageQuery): Promise<AIDailyUsageResult> {
    return await this.settlement_runtime.aggregate_user_daily_usage(input);
  }

  /** UsageService 使用的最近 AI Token 用量只读入口。 */
  async list_user_recent_usage(input: UserRecentAIUsageQuery): Promise<AIRecentUsageResult> {
    return await this.settlement_runtime.list_user_recent_usage(input);
  }

  /** 按日期范围聚合 Downtown 全部用户的 AI 技术用量。 */
  async aggregate_admin_usage(input: AdminUsageQuery): Promise<AdminAIUsageResult> {
    return await this.settlement_runtime.aggregate_admin_usage(input);
  }

  /** 在调用时隔离声明数据；函数仍借用该代引用，目录不含运行函数。 */
  protected override copy_renew_config(next: AIServiceRenew): AIServiceRenew {
    this.require_initialized();
    const captured = super.copy_renew_config(next) as AIServiceRenew;
    if (!Array.isArray(captured.models)) throw new TypeError("models must be the complete model array");
    const copied: AIServiceRenew = { ...captured, models: captured.models.map(copy_model_definition) };
    if (copied.model_stream !== undefined) copied.model_stream = structuredClone(copied.model_stream);
    if (copied.catalog !== undefined) copied.catalog = structuredClone(copied.catalog);
    return copied;
  }

  /** 先准备下一代完整全集。Relay CAS 确认与内存发布之间没有 await。 */
  protected override async on_renew(next: AIServiceRenew): Promise<() => void> {
    if (!next || typeof next !== "object" || Object.keys(next).some((key) => !["models", "model_stream", "catalog", "expected_revision"].includes(key))) {
      throw new TypeError("AI renew accepts only models, model_stream, catalog and expected_revision");
    }
    if (!Array.isArray(next.models)) throw new TypeError("models must be the complete model array");
    if ((next.catalog !== undefined) !== (next.expected_revision !== undefined)) throw new TypeError("catalog and expected_revision must be provided together");
    if (next.catalog !== undefined && !this.relay) throw new TypeError("Relay is a startup resource and is not enabled");
    const models = new AIModelRegistry();
    models.register(next.models);
    models.validate_references();
    const policy = resolve_model_stream_policy(next.model_stream);
    const publish = () => { this.models = models; this.model_stream_policy = policy; };
    if (this.relay) {
      await this.relay.renew(models.list(), next.catalog, next.expected_revision, publish);
      return () => {};
    }
    return publish;
  }

  /** FIFO 仅覆盖短准备，之后 hook、上游流、账单不持更新队列。 */
  protected override on_bind_operation(ctx: Context): Promise<void> {
    return this.serialize_update(async () => {
      const models = this.models;
      const policy = this.model_stream_policy;
      const uses_catalog = this.relay && ["stream", "chat/completions", "models", "relay/metadata", "relay/health", "video", "tts", "asr", "decision", "image/create", IMAGE_FETCH_ACTION].includes(ctx.action?.id ?? "");
      const snapshot = uses_catalog ? await this.relay!.read_snapshot() : undefined;
      const bound = await prepare_operation_models(ctx, models, snapshot);
      this.operation_models.set(ctx, bound);
      this.operation_policies.set(ctx, policy);
      if (snapshot) this.relay!.bind_operation(ctx, bound.list(), snapshot);
    });
  }

  private models_for(ctx: Context): AIModelRegistry { return this.operation_models.get(ctx) ?? this.models; }

  // ========== 模型匹配 ==========

  resolve(query: { model?: string; mode?: string }, env?: EnvReader): { model?: AIModelDefinition; action: ActionFn } {
    const initial = this.resolve_bound(query, env);
    return { model: initial.model ? copy_model_definition(initial.model) : undefined, action: async (ctx) => {
      // 长期持有 resolve 结果不能绕过删除、禁用或新配置；新调用使用新的操作对象。
      const execution_ctx: Context = { ...ctx, locals: { ...ctx.locals },
        action: { id: query.mode === LANGUAGE_MODEL_MODE ? "stream" : (query.mode ?? "text") },
        input: query.mode === LANGUAGE_MODEL_MODE ? { protocol_version: MODEL_PROTOCOL_VERSION, model_id: query.model, call: ctx.input.call } : ctx.input,
      };
      await this._bind_operation(execution_ctx);
      const current = this.relay && query.mode === LANGUAGE_MODEL_MODE
        ? await this.resolve_relay_model(execution_ctx, query.model)
        : this.resolve_bound(query, execution_ctx.env, execution_ctx);
      return current.action(execution_ctx);
    } };
  }

  private resolve_bound(query: { model?: string; mode?: string }, env?: EnvReader, ctx?: Context): { model?: AIModelDefinition; action: ActionFn } {
    const { model: modelId, mode } = query;
    const models = ctx ? this.models_for(ctx) : this.models;

    if (!modelId) throw httpError(422, "model is required");

    const model = models.get(modelId);
    if (!model) throw httpError(422, `Unknown model: ${modelId}`);
    if (env && models.get_missing_env(model, env).length > 0) {
      throw httpError(422, `No available model: ${modelId}`);
    }
    const action = this.getAction(model, mode);
    if (!action) throw httpError(422, `Model ${modelId} does not support mode: ${mode ?? "text"}`);
    return { model, action };
  }

  private normalizeModelId(input: unknown): string | undefined {
    const model_id = typeof input === "string" ? input.trim() : "";
    return model_id || undefined;
  }

  private getAction(model: AIModelDefinition, mode?: string): ActionFn | undefined {
    if (mode === LANGUAGE_MODEL_MODE) {
      return model.runtime.stream
        ? (ctx) => model.runtime.stream?.(
            ctx,
            ctx.input.call as unknown as ModelCall,
          )
        : undefined;
    }
    if (mode === "image" || IMAGE_ACTION_MODES.includes(mode as (typeof IMAGE_ACTION_MODES)[number])) {
      const has_image_actions = Boolean(model.runtime.actions.image_create && model.runtime.actions.image_fetch);
      if (!has_image_actions) return undefined;
      return mode === "image"
        ? model.runtime.actions.image_create
        : model.runtime.actions[mode as keyof AIModelActions];
    }
    return model.runtime.actions[(mode ?? "text") as keyof AIModelActions];
  }

  private getModelModalities(model: AIModelDefinition): string[] {
    const modalities = Object.keys(model.runtime.actions)
      .filter((key) => model.runtime.actions[key] !== undefined);
    if (model.runtime.stream && !modalities.includes("stream")) modalities.push("stream");
    if (modalities.includes("image_create") && modalities.includes("image_fetch")) {
      modalities.push("image");
    }
    return modalities.filter((mode) => mode !== "image_create" && mode !== "image_fetch" && mode !== "image_result");
  }

  /**
   * 从 runtime 能力推导模型类别。
   *
   * 关键点（中文）
   * - 与 getModelModalities() 同源，都只读 runtime，避免出现第二个可写事实源。
   * - 一个模型同时具备多种能力时按固定优先级取主类别；stream 优先，因此混合模型
   *   对外仍是 language，与消费端「能否担任对话模型」的判断保持一致。
   * - 注册阶段已校验至少有一个可执行能力，因此这里一定能得到结果。
   */
  private getModelType(model: AIModelDefinition): CityModelType {
    if (model.runtime.stream) return "language";
    if (model.runtime.actions.decision) return "decision";
    if (model.runtime.actions.image_create) return "image";
    if (model.runtime.actions.tts || model.runtime.actions.asr) return "sound";
    return "video";
  }

  /**
   * 各 modality 进入 Channel 前的协议校验。
   *
   * 关键点（中文）
   * - 必须在 ensure_usage_id() 之前调用：被拒绝的请求不应留下用量事实。
   * - 只有闭合且带类型的协议需要校验；tts / asr 之类是厂商形状透传，原样通过。
   * - 返回归一化后的决策请求，供结果校验复用。
   */
  private prepare_modality_input(modality: Modality, ctx: Context): AIDecisionRequest | undefined {
    if (modality !== "decision") return undefined;
    const request = validate_ai_decision_request(ctx.input);
    ctx.input = { ...ctx.input, ...request };
    return request;
  }

  /** 按媒体输入解析最终模型，推理强度必须在该步骤之后解析。 */
  private plan_text_execution(
    resolved: AIResolvedAction,
    ctx: Context,
    call: ModelCall,
    mode: string,
  ): AIResolvedRoutingPlan {
    return read_operation_routing(ctx) ?? resolve_text_routing_plan(resolved, call, mode, {
      resolve_model: (input) => this.models_for(ctx).get(input),
      resolve_action: (model, target_mode) => this.getAction(model, target_mode),
      is_available: (model) => this.models_for(ctx).get_missing_env(model, ctx.env).length === 0,
    });
  }

  // ========== SDK 通路 ==========

  private async handleModality(modality: Modality, ctx: Context): Promise<unknown | Response> {
    const decision_request = this.prepare_modality_input(modality, ctx);
    const resolved = this.resolve_bound({ model: this.normalizeModelId(ctx.input.model), mode: modality }, ctx.env, ctx);
    this.attachResolvedModel(ctx, resolved.model, modality);
    const started_at = Date.now();
    this.settlement_runtime.ensure_usage_id(ctx);

    try {
      const channel_output = await resolved.action(ctx);
      const { output, charge } = this.settlement_runtime.resolve_channel_output(channel_output);
      // 上游异常形状同样属于协议违例，必须在计量前拦住，避免把脏数据写进账单。
      const validated_output = decision_request
        ? validate_ai_decision_result(output, decision_request)
        : output;
      this.settlement_runtime.attach_output_metering(ctx, validated_output, modality, started_at);
      const resolved_charge = charge ?? (resolved.model
        ? resolved.model.bill?.(this.settlement_runtime.build_bill_input(ctx, resolved.model, validated_output))
        : undefined);
      const settlement = this.settlement_runtime.settle_execution({
        ctx,
        output: validated_output,
        outcome: "succeeded",
        started_at,
        charge: resolved_charge,
      });
      if (isResponse(validated_output)) {
        return await this.settlement_runtime.bind_settlement_response(ctx, validated_output, settlement);
      }
      await settlement;
      return validated_output;
    } catch (error) {
      await this.settlement_runtime.settle_execution({
        ctx,
        output: undefined,
        outcome: "failed",
        started_at,
      });
      const message = error instanceof Error ? error.message : String(error);
      const status = (error as { statusCode?: number }).statusCode ?? 500;
      return new Response(JSON.stringify({ error: message }), { status, headers: { "content-type": "application/json" } });
    }
  }

  /**
   * 执行 Downcity Model Protocol 模型流调用。
   *
   * 路由、fallback 和 reasoning 仍由 AIService 统一拥有；AIChannel 负责执行标准
   * 模型流，结算运行时处理计量，transport 模块只编码 SSE。
   */
  private async handleLanguageModelStream(ctx: Context): Promise<Response> {
    const request = decode_city_language_model_request(ctx.input);
    const call = prepare_city_language_model_call(request.call);
    ctx.input = {
      ...ctx.input,
      model: request.model_id,
      call,
    };
    const initial_resolved = this.relay
      ? await this.resolve_relay_model(ctx, request.model_id)
      : this.resolve_bound({ model: request.model_id, mode: LANGUAGE_MODEL_MODE }, ctx.env, ctx);
    const routing = this.relay ? { resolved: initial_resolved } : this.plan_text_execution(initial_resolved, ctx, call, LANGUAGE_MODEL_MODE);
    const resolved = routing.resolved;
    if (resolved.model) {
      ctx.input.call = project_model_call_for_execution(call, resolved.model);
    }
    const reasoning = resolved.model ? resolve_model_reasoning(resolved.model, call.reasoning) : undefined;
    this.attachResolvedModel(ctx, resolved.model, LANGUAGE_MODEL_MODE, routing);
    attach_resolved_reasoning(ctx, reasoning);
    const started_at = Date.now();
    this.settlement_runtime.ensure_usage_id(ctx);

    let output: unknown;
    try {
      output = await execute_model_stream(ctx, () => Promise.resolve(resolved.action(ctx)), this.operation_policies.get(ctx) ?? this.model_stream_policy);
    } catch (error) {
      await this.settlement_runtime.settle_execution({
        ctx,
        output: undefined,
        outcome: (error as { statusCode?: number })?.statusCode === 499 ? "cancelled" : "failed",
        started_at,
      });
      throw error;
    }
    if (!is_language_model_stream_result(output)) {
      const error = httpError(500, "AIChannel stream did not return a Downcity model stream result");
      await this.settlement_runtime.settle_execution({
        ctx,
        output: undefined,
        outcome: "failed",
        started_at,
      });
      throw error;
    }
    const execution = create_city_language_model_stream({
      stream: output.stream,
      finalize_error: (error) => this.finalize_model_error(error),
      request_id: ctx.request_id,
      model_id: resolved.model?.id ?? request.model_id,
    });
    const settlement = execution.completion.then(async (completion) => {
      const part = completion.result;
      if (part) {
        this.settlement_runtime.attach_output_metering(ctx, part, LANGUAGE_MODEL_MODE, started_at);
      }
      const charge = part && resolved.model?.bill
        ? resolved.model.bill(this.settlement_runtime.build_bill_input(ctx, resolved.model, part))
        : undefined;
      await this.settlement_runtime.settle_execution({
        ctx,
        output: part,
        outcome: completion.outcome,
        started_at,
        charge,
      });
    });
    return await this.settlement_runtime.bind_settlement_response(ctx, execution.response, settlement);
  }

  /** 将 Relay 包装为既有 AIService action，保留统一协议转换和结算链路。 */
  private async resolve_relay_model(ctx: Context, model_id: string | undefined): Promise<AIResolvedAction> {
    if (!model_id) throw httpError(422, "model is required");
    const model = await this.relay!.resolve(ctx, model_id);
    return { model, action: (execution_ctx) => model.runtime.stream!(execution_ctx, execution_ctx.input.call as unknown as ModelCall) };
  }

  // ========== OpenAI 兼容通路 ==========

  private async handleChatCompletions(ctx: Context): Promise<Response> {
    let execution_model: AIModelDefinition | undefined;
    try {
      const body = ctx.input as unknown as OpenAIChatCompletionRequest;
      const model_id = this.normalizeModelId(body.model);
      const call = openai_chat_request_to_language_model_call(body);
      ctx.input = {
        ...body,
        model: model_id,
        call,
      };
      const initial_resolved = this.relay
        ? await this.resolve_relay_model(ctx, model_id)
        : this.resolve_bound({ model: model_id, mode: LANGUAGE_MODEL_MODE }, ctx.env, ctx);
      const routing = this.relay ? { resolved: initial_resolved } : this.plan_text_execution(initial_resolved, ctx, call, LANGUAGE_MODEL_MODE);
      const resolved = routing.resolved;
      execution_model = resolved.model;
      if (resolved.model) {
        ctx.input.call = project_model_call_for_execution(call, resolved.model);
      }
      const reasoning = resolved.model
        ? resolve_model_reasoning(resolved.model, body)
        : undefined;
      this.attachResolvedModel(ctx, resolved.model, "openai", routing);
      attach_resolved_reasoning(ctx, reasoning);
      const started_at = Date.now();
      this.settlement_runtime.ensure_usage_id(ctx);

      const output = await execute_model_stream(ctx, () => Promise.resolve(resolved.action(ctx)), this.operation_policies.get(ctx) ?? this.model_stream_policy);
      if (!is_language_model_stream_result(output)) {
        throw httpError(500, "AIChannel stream did not return a Downcity model stream result");
      }
      const execution = await create_openai_chat_completion_response({
        model_id: resolved.model?.id ?? model_id ?? "",
        stream: body.stream === true,
        result: output,
        finalize_error: (error) => this.finalize_model_error(error),
      });
      const settlement = execution.completion.then(async (completion) => {
        const part = completion.result;
        if (part) this.settlement_runtime.attach_output_metering(ctx, part, "openai", started_at);
        const charge = part && resolved.model?.bill
          ? resolved.model.bill(this.settlement_runtime.build_bill_input(ctx, resolved.model, part))
          : undefined;
        await this.settlement_runtime.settle_execution({
          ctx,
          output: part,
          outcome: completion.outcome,
          started_at,
          charge,
        });
      });
      return await this.settlement_runtime.bind_settlement_response(
        ctx,
        execution.response,
        settlement,
      );
    } catch (error) {
      if (ctx.locals.ai_usage_id) {
        const started_at = ctx.started_at?.getTime() ?? Date.now();
        const output = error instanceof ModelStreamExecutionError && error.usage ? { usage: error.usage } : undefined;
        if (output) this.settlement_runtime.attach_output_metering(ctx, output, "openai", started_at);
        const charge = output && execution_model?.bill
          ? execution_model.bill(this.settlement_runtime.build_bill_input(ctx, execution_model, output)) : undefined;
        await this.settlement_runtime.settle_execution({
          ctx, output,
          outcome: (error as { statusCode?: number })?.statusCode === 499 ? "cancelled" : "failed",
          started_at, charge,
        });
      }
      return build_error_response(this.finalize_execution_error(error), ctx.request_id ?? `req_${crypto.randomUUID()}`);
    }
  }

  /** 最终错误只替换展示说明；冻结独立快照，防止宿主回调改变恢复和结算字段。 */
  private finalize_model_error(error: ModelError): ModelError {
    const normalized = read_model_error(error)!;
    if (!this.customize_error_message) return normalized;
    try {
      const message = this.customize_error_message(Object.freeze({ ...normalized }));
      return typeof message === "string" && message.trim()
        ? { ...normalized, message: read_model_error({ ...normalized, message })!.message }
        : normalized;
    } catch {
      // 展示扩展失败不能遮蔽模型错误，也不能触发新的路由或重试。
      return normalized;
    }
  }

  /** HTTP 输出与 SSE 使用同一文案规则；非模型业务错误继续交由 HTTP 协议处理。 */
  private finalize_execution_error(error: unknown): unknown {
    const model_error = error && typeof error === "object" && "model_error" in error
      ? read_model_error(error.model_error) : undefined;
    if (!model_error) return error;
    const finalized = this.finalize_model_error(model_error);
    // 保留 statusCode、usage 和上游拒绝标记等原始异常属性；不把回调结果用于控制流。
    return Object.assign(Object.create(Object.getPrototypeOf(error)), error, {
      message: finalized.message, model_error: finalized,
    });
  }

  /**
   * 将解析出的模型写回原始 Context，供 hook / usage / charge 读取。
   */
  private attachResolvedModel(
    ctx: Context,
    model: AIModelDefinition | undefined,
    mode: string,
    routing?: { fallback_from?: string; fallback_reason?: AIRoutingFallbackReason; fallback_media_type?: string },
  ): void {
    if (!model) return;
    ctx.variant = {
      id: model.id,
      name: model.name,
      meta: model.meta,
      upstream_model: model.upstream_model,
      channel_id: model.channel_id,
    };
    ctx.metering = {
      ...ctx.metering,
      channel_id: model.channel_id,
      model_id: model.id,
      upstream_model: model.upstream_model,
      request_count: ctx.metering?.request_count ?? 1,
      metadata: {
        ...(ctx.metering?.metadata ?? {}),
        mode,
        ...(routing?.fallback_from ? { fallback_from: routing.fallback_from } : {}),
        ...(routing?.fallback_reason ? { fallback_reason: routing.fallback_reason } : {}),
        ...(routing?.fallback_media_type ? { fallback_media_type: routing.fallback_media_type } : {}),
      },
    };
  }

  private list_operation_models(ctx: Context, env: EnvReader, identity: "guest" | "user" | "admin"): CityModelDescriptor[] {
    return this.models_for(ctx).list_public({ env, identity,
      get_modalities: (model) => this.getModelModalities(model),
      get_model_type: (model) => this.getModelType(model),
    });
  }

  // ========== 模型列表 ==========

  static listModels(aiService: AIService, options: {
    env: EnvReader;
    identity: "guest" | "user" | "admin";
  }): CityModelDescriptor[] {
    return aiService.models.list_public({
      ...options,
      get_modalities: (model) => aiService.getModelModalities(model),
      get_model_type: (model) => aiService.getModelType(model),
    });
  }
}
