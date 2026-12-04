/** AI 操作准备：固定声明的环境变量、候选模型与每个候选的连接凭据，不发送上游请求。 */
import type { Context } from "../service.js";
import { MODEL_PROTOCOL_VERSION, type ModelCall } from "@downcity/type";
import type { AIModelDefinition, AIResolvedRoutingPlan } from "../../types/AI.js";
import { httpError } from "../../utils/helpers.js";
import { resolve_text_routing_plan } from "./model-routing.js";
import type { RelayCatalogSnapshot, RelayPrincipal } from "../../types/Relay.js";
import { AIModelRegistry } from "./model-registry.js";
import { decode_city_language_model_request, prepare_city_language_model_call } from "./language-model-stream.js";
import { openai_chat_request_to_language_model_call } from "./OpenAIChatCompletionsAdapter.js";
import type { OpenAIChatCompletionRequest } from "../../types/AITransport.js";

/** 本次准备失败的 Relay runtime 只从本操作候选中排除，不修改服务注册表。 */
const failed_candidates = new WeakMap<Context, Set<string>>();
const operation_routing = new WeakMap<Context, AIResolvedRoutingPlan>();

/** 执行路由不得重新尝试本操作准备失败的 runtime。 */
export function is_operation_candidate_available(ctx: Context, model_id: string): boolean { return !failed_candidates.get(ctx)?.has(model_id); }

/** 复用已经选定并固定凭据的媒体路由，避免再次调用宿主匹配函数。 */
export function read_operation_routing(ctx: Context): AIResolvedRoutingPlan | undefined { return operation_routing.get(ctx); }

/** 只准备本次可能执行的合格候选；无关模型凭据缺失不影响请求。 */
export async function prepare_operation_models(ctx: Context, registry: AIModelRegistry, relay?: RelayCatalogSnapshot): Promise<AIModelRegistry> {
  const definitions = registry.list();
  const keys = new Set(definitions.flatMap((model) => Object.keys(model.env ?? {})));
  for (const channel of relay?.catalog.channels ?? []) if (channel.credential_env) keys.add(channel.credential_env);
  const values = new Map([...keys].map((key) => [key, ctx.env(key)]));
  const original_env = ctx.env;
  ctx.env = (key) => values.has(key) ? values.get(key) : original_env(key);
  const action = ctx.action?.id;
  if (action !== "stream" && action !== "chat/completions") return registry;
  const request = action === "stream" ? decode_city_language_model_request(ctx.input) : undefined;
  const call = request ? prepare_city_language_model_call(request.call)
    : openai_chat_request_to_language_model_call(ctx.input as unknown as OpenAIChatCompletionRequest);
  const requested = request?.model_id ?? String(ctx.input.model ?? "").trim();
  // 两个 HTTP 协议都先完成标准调用校验；鉴权已由 HTTP 入口执行，直接宿主调用为可信代码。
  decode_city_language_model_request({ protocol_version: MODEL_PROTOCOL_VERSION, model_id: requested, call });
  const candidates = new Set<string>();
  let routing: AIResolvedRoutingPlan | undefined;
  if (relay) {
    const route = relay.catalog.routes.find((item) => item.id === requested);
    if (route && !route.enabled) throw httpError(404, "Route is disabled");
    const model = relay.catalog.models.find((item) => item.id === (route?.model_id ?? requested));
    if (!model?.enabled) throw httpError(404, "Model is unavailable");
    const principal = ctx.locals.relay_principal as RelayPrincipal | undefined;
    if (principal && !principal.allowed_models.includes("*") && !principal.allowed_models.includes(requested)) throw httpError(403, "API Key cannot access this model or route");
    for (const deployment of relay.catalog.deployments) {
      const runtime = registry.get(deployment.runtime_model_id ?? "");
      if (deployment.model_id === model.id && deployment.enabled && (!route || route.deployment_ids.includes(deployment.id))
        && relay.catalog.channels.some((channel) => channel.id === deployment.channel_id && channel.enabled)
        && runtime?.runtime.stream && registry.get_missing_env(runtime, ctx.env).length === 0) candidates.add(runtime.id);
    }
  } else {
    const source = registry.get(requested);
    if (!source?.runtime.stream || registry.get_missing_env(source, ctx.env).length) return registry;
    routing = resolve_text_routing_plan({ model: source, action: stream_action(source) }, call, "language_model", {
      resolve_model: (id) => registry.get(id),
      resolve_action: (model) => model.runtime.stream ? stream_action(model) : undefined,
      is_available: (model) => registry.get_missing_env(model, ctx.env).length === 0,
    });
    candidates.add(routing.resolved.model!.id);
  }
  const failed = new Set<string>();
  const prepared = await Promise.all(definitions.map(async (model): Promise<AIModelDefinition> => {
    if (!candidates.has(model.id) || !model.runtime.prepare_stream) return model;
    try {
      const stream = await prepare_model_stream(model, ctx, call);
      return { ...model, runtime: { ...model.runtime, stream } };
    } catch (error) {
      if (!relay || (ctx.abort_signal ?? ctx.request?.signal)?.aborted) throw error;
      failed.add(model.id);
      return model;
    }
  }));
  failed_candidates.set(ctx, failed);
  const bound = new AIModelRegistry();
  bound.register(prepared);
  if (routing) {
    const model = bound.get(routing.resolved.model!.id)!;
    operation_routing.set(ctx, { ...routing, resolved: { model, action: stream_action(model) } });
  }
  return bound;
}

/** 只捕获本代模型；最终调用输入仍由执行入口做 reasoning 和媒体投影。 */
function stream_action(model: AIModelDefinition) { return (ctx: Context) => model.runtime.stream!(ctx, ctx.input.call as unknown as ModelCall); }

/** 即使宿主自定义准备钩子不配合取消，也不会无限占用本实例提交队列。 */
async function prepare_model_stream(model: AIModelDefinition, ctx: Context, call: import("@downcity/type").ModelCall) {
  const signal = AbortSignal.any([AbortSignal.timeout(10_000), ...(ctx.abort_signal ? [ctx.abort_signal] : [])]);
  signal.throwIfAborted();
  let on_abort: (() => void) | undefined;
  try {
    const cancelled = new Promise<never>((_, reject) => {
      on_abort = () => reject(new Error("Model connection preparation cancelled or timed out"));
      signal.addEventListener("abort", on_abort, { once: true });
    });
    return await Promise.race([model.runtime.prepare_stream!({ ...ctx, abort_signal: signal }, call), cancelled]);
  } finally { if (on_abort) signal.removeEventListener("abort", on_abort); }
}
