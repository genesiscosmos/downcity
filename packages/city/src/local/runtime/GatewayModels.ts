/** 本机宿主只接受已解析的网关地址，验证目标后读取目录。已保存的密钥不跨进程。 */
import { get } from "node:http";
import { Readable } from "node:stream";
import { z } from "zod";
import type { CityLocalModel } from "../types/LocalDowntown.js";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function label(value: unknown): string {
  return typeof value === "string" && value.length <= 256 && !/\p{Cc}/u.test(value) ? value.trim() : "";
}

function capacity(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/** 只接受不含认证信息的 API 地址，HTTP 仅限明确的本机回环。 */
function import_address(value: unknown): string {
  if (typeof value !== "string" || value.length > 2048 || /[?#\\\s]|\$\{|%(?:25|2e|2f|5c)/iu.test(value)) throw new Error("invalid_address");
  const url = new URL(value);
  if (url.username || url.password || !/^https?:\/\//iu.test(value)) throw new Error("invalid_address");
  if (url.protocol !== "https:" && !/^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/u.test(value)) throw new Error("invalid_address");
  return url.href.replace(/\/+$/u, "");
}

const request_schema = z.object({
  base_url: z.string().trim().min(1).max(2048),
  api_key: z.string().trim().max(16384).regex(/^[^\p{Cc}]*$/u).optional(), downtown_id: z.string().max(128).optional(),
}).strict();

/** Magpie 本机兼容接口使用公开客户端标识，绝不用于远程地址。 */
export function local_magpie_marker(base_url: string): string | undefined {
  return /^https?:\/\/(?:127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/u.test(base_url) ? "magpie-duobox" : undefined;
}

/** 将网关响应限制在 2 MiB 内，超时或失败时不在 IPC 中包含响应正文。 */
async function gateway_json(url: string, signal: AbortSignal, key?: string) {
  const headers: Record<string, string> = { accept: "application/json" };
  if (key) headers.authorization = `Bearer ${key}`;
  const body = url.startsWith("http:") ? await new Promise<ReadableStream<Uint8Array>>((resolve, reject) => {
    get(url, { signal, headers, agent: false }, response => {
      if (response.statusCode !== 200) { response.destroy(); reject(new Error("gateway_response")); return; }
      resolve(Readable.toWeb(response) as ReadableStream<Uint8Array>);
    }).on("error", reject);
  }) : await fetch(url, { signal, headers, redirect: "error", credentials: "omit" }).then(async response => {
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error("gateway_response");
    }
    return response.body;
  });
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2 * 1024 * 1024) throw new Error("gateway_response");
      chunks.push(value);
    }
    return record(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } finally { await reader.cancel().catch(() => undefined); }
}

/** 去重完整 ID，模型显示名碰撞时用 ID 区分。 */
function gateway_models(data: unknown): Omit<CityLocalModel, "id">[] {
  if (!Array.isArray(data) || data.length > 1000) throw new Error("gateway_response");
  const ids = new Set<string>();
  const names = new Set<string>();
  const models: Omit<CityLocalModel, "id">[] = [];
  for (const raw of data) {
    const item = record(raw);
    const id = label(item.id);
    if (!id || ids.has(id)) continue;
    ids.add(id);
    const display = label(item.display_name) || id;
    let name = display;
    if (names.has(name)) name = id;
    for (let index = 2; names.has(name); index++) name = `${display.slice(0, 246)} (${index})`;
    names.add(name);
    models.push({ upstream_model: id, name, context_window: capacity(item.context_window), max_output_tokens: capacity(item.max_output_tokens) });
  }
  return models;
}

/** 在宿主再次校验地址，避免管理协议调用者绕过 Desktop 的地址检查。 */
export async function read_gateway_models(raw: unknown, ensure_network_ready: () => Promise<void>,
  saved_key: (id: string, address: string) => Promise<string | undefined>): Promise<Omit<CityLocalModel, "id">[]> {
  const parsed = request_schema.safeParse(raw);
  if (!parsed.success) throw new Error("local_downtown_invalid_config");
  const { api_key, downtown_id } = parsed.data;
  let base_url: string;
  try { base_url = import_address(parsed.data.base_url); }
  catch { throw new Error("local_downtown_import_address"); }
  try {
    if (base_url.startsWith("https:")) await ensure_network_ready();
    const signal = AbortSignal.timeout(10000);
    const hello = await gateway_json(`${new URL(base_url).origin}/api/hello`, signal);
    if (hello.name !== "magpie") throw new Error("unexpected_gateway");
    const key = api_key || (downtown_id && await saved_key(downtown_id, base_url)) || local_magpie_marker(base_url);
    if (!key) throw new Error("missing_key");
    return gateway_models((await gateway_json(`${base_url}/models`, signal, key)).data);
  } catch { throw new Error("local_downtown_import_gateway"); }
}
