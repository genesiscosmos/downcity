/** 按来源只读取固定的配置文件。只投影模型、地址与协议，不读取登录会话，不执行配置中的命令。 */
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { parse } from "smol-toml";
import type { CityImportCandidate } from "../types/LocalDowntown.js";

/** 只有 Magpie 可在配置不存在时使用默认端口。 */
export async function read_import_file(kind: "codex" | "claude" | "magpie"): Promise<string | undefined> {
  const home = homedir();
  const filename = {
    codex: path.join(process.env.CODEX_HOME || path.join(home, ".codex"), "config.toml"),
    claude: path.join(process.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), "settings.json"),
    magpie: path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "magpie", "settings.json"),
  }[kind];
  if (!path.isAbsolute(filename)) throw new Error("invalid_path");
  const file = await open(filename, "r").catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  if (!file) return undefined;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw new Error("invalid_file");
    return (await file.readFile("utf8")).replace(/^\uFEFF/u, "");
  } finally { await file.close(); }
}

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function label(value: unknown): string {
  return typeof value === "string" && value.length <= 256 && !/\p{Cc}/u.test(value) ? value.trim() : "";
}

export function capacity(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/** 只接受不含认证信息的 API 地址，HTTP 仅限明确的本机回环。 */
export function import_address(value: unknown): string {
  if (typeof value !== "string" || value.length > 2048 || /[?#\\\s]|\$\{|%(?:25|2e|2f|5c)/iu.test(value)) throw new Error("invalid_address");
  const url = new URL(value);
  if (url.username || url.password || !/^https?:\/\//iu.test(value)) throw new Error("invalid_address");
  if (url.protocol !== "https:" && !/^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/u.test(value)) throw new Error("invalid_address");
  return url.href.replace(/\/+$/u, "");
}

/** 命名 Profile 覆盖顶层设置。单个配置不完整时仍展示其他可用项。 */
export function codex_candidates(text: string): CityImportCandidate[] {
  const root = record(parse(text));
  const profiles = record(root.profiles);
  const providers = record(root.model_providers);
  const names = new Set([label(root.profile), ...Object.keys(profiles)]);
  const result: CityImportCandidate[] = [];
  for (const profile of names) {
    if (result.length >= 100) break;
    if (profile && (!Object.hasOwn(profiles, profile) || profile !== label(profile))) continue;
    const config = { ...root, ...(profile ? record(profiles[profile]) : {}) };
    const id = label(config.model);
    const provider_id = label(config.model_provider ?? "openai");
    if (!id || !provider_id) continue;
    const provider = record(providers[provider_id]);
    const wire = provider.wire_api ?? "responses";
    if (wire !== "responses" && wire !== "chat") continue;
    const address = provider.base_url ?? (provider_id === "openai" ? "https://api.openai.com/v1" : undefined);
    let base_url: string;
    try { base_url = import_address(address); } catch { continue; }
    result.push({ origin: { kind: "codex", profile: profile || undefined }, base_url,
      protocol: wire === "chat" ? "completions" : "responses",
      models: [{ upstream_model: id, name: id, context_window: capacity(config.model_context_window) }] });
  }
  return result;
}

/** 只导入可解析为具体模型的 Claude 别名。 */
export function claude_candidates(text: string): CityImportCandidate[] {
  const root = record(JSON.parse(text));
  const env = record(root.env);
  const address = import_address(env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com");
  const base_url = address.endsWith("/v1") ? address : `${address}/v1`;
  const aliases = new Map(["opus", "sonnet", "haiku"].map(key => [key, label(env[`ANTHROPIC_DEFAULT_${key.toUpperCase()}_MODEL`])]));
  const ids = new Set<string>();
  for (const value of [label(env.ANTHROPIC_MODEL) || label(root.model), ...aliases.values()]) {
    const id = aliases.get(value.toLowerCase().replace(/\[1m\]$/u, "")) ?? value;
    if (id && !/^(opus|sonnet|haiku|default|opusplan)(\[1m\])?$/iu.test(id)) ids.add(id);
  }
  return ids.size ? [{ origin: { kind: "claude" }, protocol: "anthropic", base_url,
    models: Array.from(ids, id => ({ upstream_model: id, name: id })) }] : [];
}

/** 只读取配置声明的单个端口，不扫描本机服务。 */
export async function magpie_address(address?: string): Promise<string> {
  if (address) {
    const url = import_address(address);
    return new URL(url).pathname === "/" ? `${url}/v1` : url;
  }
  const text = await read_import_file("magpie");
  const config = text === undefined ? {} : JSON.parse(text);
  if (!config || Array.isArray(config) || typeof config !== "object") throw new Error("invalid_file");
  const port = config.port === undefined ? 3425 : config.port;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("invalid_port");
  return `http://127.0.0.1:${port}/v1`;
}
