/** 本地 Power 配置的唯一读写入口，不合并旧配置或用户项目清单。 */

import path from "node:path";
import fs from "fs-extra";
import { parse, stringify } from "smol-toml";
import type { JsonObject, JsonValue } from "@downcity/type";
import {
  get_local_power_path,
  get_local_powers_path,
  resolve_local_root_path,
} from "@/local/runtime/LocalPaths.js";
import { normalize_power_id } from "@/local/repositories/AgentRepository.js";
import type {
  LocalPowerConfig,
} from "@/local/types/LocalPower.js";

import { power_resource_layout } from "./PowerResourceLayout.js";

/** 读取和写入用户级 Power 定义与唯一配置。 */
export class PowerRepository {
  /** Downcity 用户级数据根目录。 */
  readonly root_path: string;

  constructor(root_path_input?: string) {
    this.root_path = resolve_local_root_path(root_path_input);
  }

  /** 读取 Power 的唯一配置；配置文件不存在时返回空对象。 */
  get_config(power_id_input: string): JsonObject {
    const power_id = normalize_power_id(power_id_input);
    const file_path = this.config_file_path(power_id);
    if (!fs.pathExistsSync(file_path)) return {};
    const raw = parse(fs.readFileSync(file_path, "utf8")) as Partial<LocalPowerConfig>;
    if (raw.schema_version !== 2 || !is_plain_object(raw.config)) {
      throw new Error(`Invalid Power config: ${power_id}`);
    }
    assert_toml_value(raw.config, power_id);
    return structuredClone(raw.config) as JsonObject;
  }

  /** 原子替换 Power 的唯一配置。 */
  set_config(
    power_id_input: string,
    value: JsonObject,
  ): JsonObject {
    const power_id = normalize_power_id(power_id_input);
    assert_toml_value(value, power_id);
    // 相同文件名也用于 Worker 项目清单。遇到非配置文件时拒绝覆盖。
    if (power_resource_layout.has(power_id)) this.get_config(power_id);
    this.write_config(power_id, {
      schema_version: 2,
      config: structuredClone(value),
    });
    return structuredClone(value);
  }

  /** 返回 Power 稳定目录。 */
  power_path(power_id_input: string): string {
    return get_local_power_path(this.root_path, normalize_power_id(power_id_input));
  }

  /** 返回 Power 配置文件的绝对路径；文件可能尚未创建。 */
  config_path(power_id_input: string): string {
    return this.config_file_path(normalize_power_id(power_id_input));
  }

  /** 原子写入规范化 TOML。 */
  private write_config(power_id: string, config: LocalPowerConfig): void {
    this.write_atomic(
      this.config_file_path(power_id),
      stringify({ schema_version: 2, config: config.config }),
    );
  }

  /** 使用同目录临时文件提交完整内容。 */
  private write_atomic(file_path: string, content: string): void {
    fs.ensureDirSync(path.dirname(file_path), { mode: 0o700 });
    fs.chmodSync(path.dirname(file_path), 0o700);
    const temp_path = `${file_path}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(temp_path, content, { encoding: "utf8", mode: 0o600 });
    fs.renameSync(temp_path, file_path);
    fs.chmodSync(file_path, 0o600);
  }

  private config_file_path(power_id: string): string {
    return path.join(get_local_power_path(this.root_path, power_id), power_resource_layout.get(power_id)?.config ?? "config.toml");
  }
}

/** Power 配置只允许可无损映射到 TOML 的 JSON 值。 */
function assert_toml_value(value: unknown, path_label: string): asserts value is JsonValue {
  if (value === null || value === undefined || typeof value === "bigint") {
    throw new Error(`Power config value is not TOML-compatible: ${path_label}`);
  }
  if (["string", "boolean", "number"].includes(typeof value)) return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => assert_toml_value(item, `${path_label}[${index}]`));
    return;
  }
  if (is_plain_object(value)) {
    for (const [key, item] of Object.entries(value)) {
      assert_toml_value(item, `${path_label}.${key}`);
    }
    return;
  }
  throw new Error(`Power config value is not TOML-compatible: ${path_label}`);
}

function is_plain_object(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
