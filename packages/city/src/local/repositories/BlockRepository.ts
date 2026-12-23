/** 本地 Block 配置的唯一读写入口，不合并旧配置或用户项目清单。 */

import path from "node:path";
import fs from "fs-extra";
import { parse, stringify } from "smol-toml";
import type { JsonObject, JsonValue } from "@downcity/type";
import {
  get_local_block_path,
  get_local_blocks_path,
  resolve_local_root_path,
} from "@/local/runtime/LocalPaths.js";
import { normalize_block_id } from "@/local/repositories/AgentRepository.js";
import type {
  LocalBlockConfig,
} from "@/local/types/LocalBlock.js";

import { block_resource_layout } from "./BlockResourceLayout.js";

/** 读取和写入用户级 Block 定义与唯一配置。 */
export class BlockRepository {
  /** Downcity 用户级数据根目录。 */
  readonly root_path: string;

  constructor(root_path_input?: string) {
    this.root_path = resolve_local_root_path(root_path_input);
  }

  /** 读取 Block 的唯一配置；配置文件不存在时返回空对象。 */
  get_config(block_id_input: string): JsonObject {
    const block_id = normalize_block_id(block_id_input);
    const file_path = this.config_file_path(block_id);
    if (!fs.pathExistsSync(file_path)) return {};
    const raw = parse(fs.readFileSync(file_path, "utf8")) as Partial<LocalBlockConfig>;
    if (raw.schema_version !== 2 || !is_plain_object(raw.config)) {
      throw new Error(`Invalid Block config: ${block_id}`);
    }
    assert_toml_value(raw.config, block_id);
    return structuredClone(raw.config) as JsonObject;
  }

  /** 原子替换 Block 的唯一配置。 */
  set_config(
    block_id_input: string,
    value: JsonObject,
  ): JsonObject {
    const block_id = normalize_block_id(block_id_input);
    assert_toml_value(value, block_id);
    // 相同文件名也用于 Worker 项目清单。遇到非配置文件时拒绝覆盖。
    if (block_resource_layout.has(block_id)) this.get_config(block_id);
    this.write_config(block_id, {
      schema_version: 2,
      config: structuredClone(value),
    });
    return structuredClone(value);
  }

  /** 返回 Block 稳定目录。 */
  block_path(block_id_input: string): string {
    return get_local_block_path(this.root_path, normalize_block_id(block_id_input));
  }

  /** 返回 Block 配置文件的绝对路径；文件可能尚未创建。 */
  config_path(block_id_input: string): string {
    return this.config_file_path(normalize_block_id(block_id_input));
  }

  /** 原子写入规范化 TOML。 */
  private write_config(block_id: string, config: LocalBlockConfig): void {
    this.write_atomic(
      this.config_file_path(block_id),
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

  private config_file_path(block_id: string): string {
    return path.join(get_local_block_path(this.root_path, block_id), block_resource_layout.get(block_id)?.config ?? "config.toml");
  }
}

/** Block 配置只允许可无损映射到 TOML 的 JSON 值。 */
function assert_toml_value(value: unknown, path_label: string): asserts value is JsonValue {
  if (value === null || value === undefined || typeof value === "bigint") {
    throw new Error(`Block config value is not TOML-compatible: ${path_label}`);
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
  throw new Error(`Block config value is not TOML-compatible: ${path_label}`);
}

function is_plain_object(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
