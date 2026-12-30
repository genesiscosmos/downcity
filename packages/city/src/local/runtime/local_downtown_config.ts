/** 主进程独占本地 Downtown 的配置与密钥。IPC 输入先校验归属，返回值只投影公开字段。 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { local_magpie_marker } from "./downtown_import.js";
import type { CityLocalChannel, CityLocalDowntown } from "../types/LocalDowntown.js";

/** 密文随所属渠道存储，不传给 renderer、日志或模型目录。 */
export interface StoredLocalChannel extends CityLocalChannel {
  /** Electron 系统密钥保护的目标地址、协议、渠道标识及凭据。 */
  sealed_key: string;
}

/** 版本化配置；可用性只反映运行状态，因此不持久化。 */
export interface StoredLocalDowntown extends Omit<CityLocalDowntown, "unavailable" | "channels"> {
  /** 渠道与所属模型的完整快照。 */
  channels: StoredLocalChannel[];
}

const label = z.string().trim().min(1).max(256).regex(/^[^\p{Cc}]+$/u);
const capacity = z.number().int().positive().optional();
const model = z.object({ id: z.uuid(), upstream_model: label, name: label, context_window: capacity, max_output_tokens: capacity });
const channel = z.object({
  origin: z.object({ kind: z.enum(["codex", "claude", "magpie"]), profile: label.optional() }).optional(),
  id: z.uuid(), protocol: z.enum(["completions", "responses", "anthropic", "gemini"]),
  base_url: z.string().trim().min(1).max(2048).transform(value => value.replace(/\/+$/u, "")),
  models: z.array(model).min(1).max(1000),
});
const source = z.object({
  downtown_id: z.templateLiteral(["local:", z.uuid()]), revision: z.number().int().positive(),
  name: label, enabled: z.boolean(), channels: z.array(channel.extend({ sealed_key: z.string().min(1) })).min(1).max(64),
});
const input_schema = source.partial({ downtown_id: true, revision: true }).extend({
  channels: z.array(channel.partial({ id: true }).extend({
    api_key: z.string().trim().max(16384).regex(/^[^\p{Cc}]*$/u).optional(),
    models: z.array(model.partial({ id: true, name: true }).extend({ name: z.string().trim().max(256).optional() })).min(1).max(1000),
  })).min(1).max(64),
});

/** 单条损坏不影响其他实例。重复身份无法确定归属，相关记录全部隔离，原样保留。 */
export function read_local_config(value: unknown) {
  if (!Array.isArray(value)) throw new Error("local_downtown_invalid_config");
  const counts = new Map<string, number>();
  for (const item of value) {
    const id = item?.downtown_id;
    if (typeof id === "string") counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const configs: StoredLocalDowntown[] = [];
  const rejected: unknown[] = [];
  for (const item of value) {
    const result = source.safeParse(item);
    if (result.success && counts.get(result.data.downtown_id) === 1) configs.push(result.data);
    else rejected.push(item);
  }
  return { configs, rejected };
}

/** 从源配置构造独立副本，不传播新增的宿主私有字段。 */
export function local_view(config: StoredLocalDowntown, unavailable: boolean): CityLocalDowntown {
  const { downtown_id, name, revision, enabled } = config;
  return { downtown_id, name, revision, enabled, unavailable,
    channels: config.channels.map(({ id, protocol, base_url, models, origin }) => structuredClone({ id, protocol, base_url, models, origin })) };
}

/** 读取时重新校验目的地址，拒绝将已有密钥发送给其他渠道。 */
export async function open_local_key(store: import('./LocalCredentials.js').CredentialStore, item: StoredLocalChannel): Promise<string> {
  const [id, protocol, base_url, key] = JSON.parse(await store.get(item.sealed_key));
  if (item.id !== id || item.protocol !== protocol || item.base_url !== base_url || typeof key !== "string" || !key) {
    throw new Error("local_downtown_key_required");
  }
  return key;
}

/** 名称调整保留引用；变更目的地、授权或真实模型时旧会话必须重新选择。 */
export function prepare_local_config(raw: unknown, configs: StoredLocalDowntown[], stage: (value: string) => string): StoredLocalDowntown {
  const result = input_schema.safeParse(raw);
  if (!result.success) throw new Error("local_downtown_invalid_config");
  const input = result.data;
  const old = configs.find(entry => entry.downtown_id === input.downtown_id);
  if ((input.downtown_id && !old) || old?.revision !== input.revision) throw new Error("local_downtown_conflict");
  if (configs.some(entry => entry !== old && entry.name === input.name)) throw new Error("local_downtown_duplicate_name");
  const seen_ids = new Set<string>();
  const seen_names = new Set<string>();
  const channels = input.channels.map(entry => {
    const previous = old?.channels.find(item => item.id === entry.id);
    const { protocol, base_url, api_key } = entry;
    const id = entry.id ?? randomUUID();
    if ((entry.id && !previous) || seen_ids.has(id)) throw new Error("local_downtown_invalid_channel");
    seen_ids.add(id);
    const keep_key = !api_key && previous?.base_url === base_url && previous.protocol === protocol
      && previous.origin?.kind === entry.origin?.kind && previous.origin?.profile === entry.origin?.profile;
    const key = api_key || (entry.origin?.kind === "magpie" && protocol === "completions" ? local_magpie_marker(base_url) : undefined);
    if (!keep_key && !key) throw new Error("local_downtown_key_required");
    const sealed_key = keep_key ? previous.sealed_key : stage(JSON.stringify([id, protocol, base_url, key]));
    const models = entry.models.map(spec => {
      const before = previous?.models.find(item => item.id === spec.id);
      const name = spec.name || spec.upstream_model;
      if (spec.id && (!before || seen_ids.has(spec.id))) throw new Error("local_downtown_invalid_model");
      if (spec.id) seen_ids.add(spec.id);
      if (seen_names.has(name) || !label.safeParse(name).success) throw new Error("local_downtown_duplicate_model");
      seen_names.add(name);
      const model_id = keep_key && before?.upstream_model === spec.upstream_model ? before.id : randomUUID();
      return { id: model_id, name, upstream_model: spec.upstream_model,
        context_window: spec.context_window, max_output_tokens: spec.max_output_tokens };
    });
    return { id, protocol, base_url, sealed_key, models, origin: entry.origin };
  });
  return { downtown_id: old?.downtown_id ?? `local:${randomUUID()}`, revision: (old?.revision ?? 0) + 1,
    name: input.name, enabled: input.enabled, channels };
}

/** Desktop 只拆分管理记录。首项沿用原管理 ID 并推进版本，防止旧编辑器覆盖拆分结果。
 * 渠道、模型、密钥引用均原样保留；整批通过存储校验后由调用方一次写入。 */
export function split_desktop_channels(configs: StoredLocalDowntown[]) {
  const names = new Set(configs.map(item => item.name));
  const split = configs.flatMap(item => {
    if (item.channels.length === 1) return [item];
    let suffix = 2;
    return item.channels.map((channel, index) => {
      if (!index) return { ...item, revision: item.revision + 1, channels: [channel] };
      let name: string;
      const prefix = Array.from(item.name).slice(0, 116).join('').trimEnd();
      do { name = `${prefix} ${suffix++}`; } while (names.has(name));
      names.add(name);
      return { ...item, downtown_id: `local:${randomUUID()}`, name, revision: 1, channels: [channel] };
    });
  });
  if (read_local_config(split).rejected.length) throw Error('desktop_invalid_channels');
  return split;
}
