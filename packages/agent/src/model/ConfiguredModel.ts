/** 把可移植的模型配置绑定到宿主客户端。保留延迟加载和元信息，参数只作用于本次选择。 */
import { parse_model_source, read_model_config, same_model, type ModelClient, type ModelConfig, type CityModelReasoning } from "@downcity/type";
import type { AgentOptions } from "@/types/agent/AgentOptions.js";
import { DeferredModelClient, resolve_model_client } from "./DeferredModelClient.js";

/** 在解析出原始客户端后附加默认推理强度，显式请求参数优先。 */
export function with_model_effort(client: ModelClient, effort?: string): ModelClient {
  if (!effort) return client;
  if (client instanceof DeferredModelClient) {
    return new DeferredModelClient(client.id, async () => with_model_effort((await resolve_model_client(client))!, effort),
      client.binding_id, client.model_reference);
  }
  const reasoning = (client as ModelClient & { /** 模型公开支持的档位。 */ reasoning?: CityModelReasoning }).reasoning;
  if (reasoning && !reasoning.efforts.some(item => item.id === effort)) throw new Error("model_reasoning_effort_invalid");
  return {
    id: client.id, model_reference: client.model_reference, binding_id: client.binding_id,
    name: client.name, context_window: client.context_window, model_stream_policy: client.model_stream_policy,
    stream: (call, signal) => client.stream({ ...call, reasoning: call.reasoning ?? { enabled: true, effort } }, signal),
  };
}

/** 选择时捕获授权，恢复时要求来源和授权均与原选择一致，包括无绑定的直接客户端。 */
export function bind_model(config: ModelConfig, resolve: AgentOptions["resolve_model"], binding_id?: string | null): ModelClient {
  if (!resolve) throw new Error("model_resolver_required");
  const reference = parse_model_source(config.source);
  const client = resolve(reference, binding_id ?? undefined);
  if (client.binding_id !== undefined && !client.binding_id.trim()) throw new Error("session_model_binding_invalid");
  if (client.id !== reference.id || !same_model(client.model_reference, reference)) throw new Error("model_reference_mismatch");
  if (binding_id !== undefined && (client.binding_id ?? null) !== binding_id) {
    throw Object.assign(new Error("Session model authorization requires explicit selection"), { code: "session_model_binding_changed" });
  }
  return with_model_effort(client, config.params?.reasoning_effort);
}

/** SDK 允许宿主直接注入客户端，也可以给出具体地址和解析器。 */
export function agent_model(input: AgentOptions["model"], resolve: AgentOptions["resolve_model"]): ModelClient | undefined {
  if (!input || "stream" in input) return input;
  return bind_model(read_model_config(input), resolve);
}
