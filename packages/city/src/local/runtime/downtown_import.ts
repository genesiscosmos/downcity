/** 生成只读导入预览。远端网关先验证服务类型，禁止跟随重定向；本机回环直接访问。 */
import { get } from "node:http";
import { Readable } from "node:stream";
import { z } from "zod";
import type { CityImportCandidate } from "../types/LocalDowntown.js";
import { capacity, claude_candidates, codex_candidates, label, magpie_address, read_import_file, record } from "./downtown_import_files.js";

const request_schema = z.object({
  kind: z.enum(["codex", "claude", "magpie"]), address: z.string().trim().max(2048).optional(),
  api_key: z.string().trim().max(16384).regex(/^[^\p{Cc}]*$/u).optional(), downtown_id: z.string().max(128).optional(),
});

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
function gateway_models(data: unknown): CityImportCandidate["models"] {
  if (!Array.isArray(data) || data.length > 1000) throw new Error("gateway_response");
  const ids = new Set<string>();
  const names = new Set<string>();
  const models: CityImportCandidate["models"] = [];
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

/** 不返回文件路径、解析异常或上游错误。读取和保存分离，取消预览不会写入任何配置。 */
export async function preview_import(raw: unknown, ensure_network_ready: () => Promise<void>,
  saved_key: (id: string, address: string) => Promise<string | undefined>): Promise<CityImportCandidate[]> {
  const parsed = request_schema.safeParse(raw);
  if (!parsed.success) throw new Error("local_downtown_invalid_config");
  const { kind, address, api_key, downtown_id } = parsed.data;
  if (kind !== "magpie") {
    let text: string | undefined;
    try {
      text = await read_import_file(kind);
      if (text !== undefined) return kind === "codex" ? codex_candidates(text) : claude_candidates(text);
    } catch { throw new Error("local_downtown_import_invalid"); }
    throw new Error("local_downtown_import_missing");
  }
  let base_url: string;
  try { base_url = await magpie_address(address); }
  catch { throw new Error("local_downtown_import_address"); }
  try {
    if (base_url.startsWith("https:")) await ensure_network_ready();
    const signal = AbortSignal.timeout(10000);
    const hello = await gateway_json(`${new URL(base_url).origin}/api/hello`, signal);
    if (hello.name !== "magpie") throw new Error("unexpected_gateway");
    const key = api_key || (downtown_id && await saved_key(downtown_id, base_url)) || local_magpie_marker(base_url);
    if (!key) throw new Error("missing_key");
    const models = gateway_models((await gateway_json(`${base_url}/models`, signal, key)).data);
    return models.length ? [{ origin: { kind }, base_url, protocol: "completions", models }] : [];
  } catch { throw new Error("local_downtown_import_gateway"); }
}
