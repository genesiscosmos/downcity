/** renew 验收共用的隔离 SQLite、标准 Channel 和异步闸门；无真实上游。 */
import { AIService, CompletionsChannel } from "../bin/index.js";
import { MODEL_PROTOCOL_VERSION } from "@downcity/type";
import { createSqliteDb } from "./sqlite-db.mjs";
import { create_test_downtown, create_test_admin_session } from "./admin-fixture.mjs";

export const call = { max_output_tokens: 64, messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }] };
export const frame = (value) => `data: ${JSON.stringify(value)}\n\n`;
export const response_payload = frame({ type: "response.completed", response: { status: "completed", output: [] } });
export const anthropic_payload = [
  { type: "message_start", message: {} },
  { type: "message_delta", delta: { stop_reason: "end_turn" } },
  { type: "message_stop" },
].map(frame).join("");
export const chat_payload = frame({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] }) + 'data: [DONE]\n\n';
export const sse = (body) => new Response(body, { headers: { "content-type": "text/event-stream" } });
export const gate = () => { let release; const promise = new Promise((resolve) => { release = resolve; }); return { promise, release }; };
export function model(id = "m", upstream_model = "old", options = {}) {
  return new CompletionsChannel({ id: "channel", api_key: "fixture", fetch: async () => sse(chat_payload), ...options })
    .model({ id, name: id, upstream_model });
}
export async function fixture(options = {}, definitions = [model()]) {
  const database = createSqliteDb(":memory:");
  const downtown = create_test_downtown({ database });
  const ai = new AIService(options).use(definitions);
  downtown.use(ai);
  await downtown.health();
  const token = (await (await downtown.runtime.get_authenticator()).createToken({ user_id: "renew-user" })).user_token;
  const admin = await create_test_admin_session(downtown);
  const fetch_action = (path, body, credential = token) => downtown.fetch(new Request(`http://localhost/v1/ai/${path}`, {
    method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${credential}`, "content-type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }));
  const stream = (id = "m", signal) => downtown.fetch(new Request("http://localhost/v1/ai/stream", {
    method: "POST", signal, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ protocol_version: MODEL_PROTOCOL_VERSION, model_id: id, call }),
  }));
  return { ai, downtown, database, token, admin, fetch_action, stream };
}
export function add_registered(catalog, definition) {
  catalog.models.push({ id: definition.id, template_model_id: definition.id, enabled: true });
  if (!catalog.channels.some((item) => item.id === definition.channel_id)) catalog.channels.push({ id: definition.channel_id, adapter: "registered", enabled: true });
  catalog.deployments.push({ id: `registered:${definition.id}`, model_id: definition.id, channel_id: definition.channel_id,
    upstream_model: definition.upstream_model, runtime_model_id: definition.id, enabled: true, priority: 0, weight: 1 });
}
