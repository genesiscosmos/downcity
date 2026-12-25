/**
 * Agent 登记与私有文件仓储。
 *
 * `agent.toml` 原子保存身份、默认执行配置和主体指令；旧双文件只读兼容。
 * 是否属于 City 由数据库决定；目录仅作为已登记或待导入的数据。
 */

import { normalize_agent_role } from "@downcity/type";
import { decode_agent_document, encode_agent_document } from "../../AgentDocument.js";
import path from "node:path";
import fs from "fs-extra";
import { pinyin } from "pinyin-pro";
import type { AgentApprovalMode, JsonObject } from "@downcity/type";
import type { LocalDatabase } from "../database/LocalDatabase.js";
import { agent_models, project_models, store_models } from './AgentModels.js';
import type { LocalAgentConfig } from "@/local/types/LocalConfig.js";
import {
  get_local_agent_path,
  get_local_agents_path,
  resolve_local_root_path,
} from "@/local/runtime/LocalPaths.js";

const AGENT_FILE_NAME = "agent.toml";
const LEGACY_AGENT_FILE_NAME = "agent.json";
const SOUL_FILE_NAME = "SOUL.md";
const AVATAR_FILE_NAMES = ["avatar.svg", "avatar.png", "avatar.jpg", "avatar.jpeg", "avatar.webp"] as const;
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const AVATAR_MEDIA_TYPES: Record<string, string> = {
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};
const AVATAR_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);

/** 新旧 Agent 文件共享的身份字段。 */
interface AgentDefinitionFile {
  /** Agent 定义协议版本。 */
  schema_version: 2;
  /** 用户控制的唯一审批策略；省略时按 ask 读取，不接受 execution 中的策略字段。 */
  approval_mode?: AgentApprovalMode;
  /** Agent 稳定 ID。 */
  id: string;
  /** Agent 的个人化姓名。 */
  name: string;
  /** 可选身份与角色列表；去除首尾空白、空项和重复项，空列表表示无角色。 */
  role?: string[];
  /** Agent 的简短能力与职责描述。 */
  description: string;
  /** Agent 定义版本。 */
  version: string;
  /** 默认模型等执行配置。 */
  execution?: JsonObject;
  /** LLM 行为配置。 */
  llm?: JsonObject;
  /** 首次创建时间。 */
  created_at: string;
  /** 最近更新时间。 */
  updated_at: string;
}

/** 读取和写入用户级 Agent 定义。 */
export class AgentRepository {
  /** Downcity 用户级数据根目录。 */
  readonly root_path: string;

  constructor(root_path_input: string, private readonly database: LocalDatabase | null) {
    this.root_path = resolve_local_root_path(root_path_input);
  }

  /** 仅数据库登记的 ID 属于此 City。 */
  registered_ids(): string[] {
    return this.database?.prepare("SELECT agent_id FROM agents ORDER BY agent_id").all().map(row => String(row.agent_id)) ?? [];
  }

  /** 按 Agent ID 排序；文件缺失的登记仍可见。 */
  list(): LocalAgentConfig[] {
    return this.registered_ids().map(agent_id => this.get(agent_id)!);
  }

  /** 摘要不向调用者暴露指令；旧格式不读取 SOUL.md。 */
  async list_summaries(): Promise<Omit<LocalAgentConfig, "instruction">[]> {
    return await Promise.all(this.registered_ids().map(async agent_id => {
      const file_path = this.read_path(agent_id);
      const registered_at = this.registered_at(agent_id)!;
      if (await fs.pathExists(`${this.legacy_path(agent_id)}.commit`)) throw new Error(`Agent configuration recovery required: ${agent_id}`);
      const definition = await fs.readFile(file_path, "utf8").then(text => this.parse_definition(file_path, text)).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      }) as AgentDefinitionFile | null;
      return definition ? this.to_summary(agent_id, definition) : this.missing_summary(agent_id, registered_at);
    }));
  }

  /** 只有设置中的导入流程枚举未登记目录；无效候选不影响 City 目录。 */
  list_import_candidates(): Pick<LocalAgentConfig, "agent_id" | "name">[] {
    const root = get_local_agents_path(this.root_path);
    if (!fs.existsSync(root)) return [];
    const registered = new Set(this.registered_ids());
    return fs.readdirSync(root, { withFileTypes: true }).flatMap(entry => {
      if (!entry.isDirectory() || !/^[a-z0-9]+(?:_[a-z0-9]+)*$/u.test(entry.name) || registered.has(entry.name)) return [];
      try { const { agent_id, name } = this.require_import_candidate(entry.name); return [{ agent_id, name }]; }
      catch { return []; }
    }).sort((a, b) => a.agent_id.localeCompare(b.agent_id));
  }

  /** 一次事务登记用户确认的目录，并恢复这些 Agent 在现存 Group 的旧成员关系。 */
  import_existing(agent_ids: readonly string[]): void {
    const database = this.require_database();
    database.transaction(() => {
      for (const agent_id of agent_ids) {
        this.require_import_candidate(agent_id);
        this.register(agent_id);
        database.prepare(`INSERT OR IGNORE INTO group_members (group_id, agent_id, position)
          SELECT group_id, agent_id, position FROM group_import_members WHERE agent_id = ?`).run(agent_id);
        database.prepare("DELETE FROM group_import_members WHERE agent_id = ?").run(agent_id);
      }
    });
  }

  /** 取消登记与所有 Group 成员关系同一事务提交；记录操作 ID 供清理恢复。 */
  unregister(agent_id: string, operation_id: string): void {
    const database = this.require_database();
    database.transaction(() => {
      if (!database.prepare("DELETE FROM agents WHERE agent_id = ?").run(agent_id).changes) throw new Error(`Agent is not registered: ${agent_id}`);
      database.prepare("INSERT INTO agent_deletion_commits (operation_id) VALUES (?)").run(operation_id);
    });
  }

  deletion_committed(operation_id: string): boolean {
    return Boolean(this.database?.prepare("SELECT 1 FROM agent_deletion_commits WHERE operation_id = ?").get(operation_id));
  }

  private register(agent_id: string): void {
    this.require_database().prepare("INSERT INTO agents (agent_id, registered_at) VALUES (?, ?)").run(agent_id, new Date().toISOString());
  }

  private registered_at(agent_id: string): string | undefined {
    return this.database?.prepare("SELECT registered_at FROM agents WHERE agent_id = ?").get(agent_id)?.registered_at as string | undefined;
  }

  private require_database(): LocalDatabase {
    if (!this.database) throw new Error("Agent registration requires a City database");
    return this.database;
  }

  private require_import_candidate(agent_id: string): Omit<LocalAgentConfig, "instruction"> {
    if (agent_id !== normalize_agent_id(agent_id) || this.registered_at(agent_id)) throw new Error(`Invalid Agent import: ${agent_id}`);
    for (const filename of [get_local_agent_path(this.root_path, agent_id), this.read_path(agent_id)]) {
      if (fs.lstatSync(filename).isSymbolicLink()) throw new Error(`Invalid Agent import path: ${agent_id}`);
    }
    for (const folder of ["blocks", "memory"]) {
      if (fs.existsSync(path.join(get_local_agent_path(this.root_path, agent_id), folder))) throw new Error(`Agent data requires offline migration: ${agent_id}`);
    }
    if (fs.existsSync(`${this.legacy_path(agent_id)}.commit`)) throw new Error(`Agent configuration recovery required: ${agent_id}`);
    const file_path = this.read_path(agent_id);
    if (file_path === this.legacy_path(agent_id) && fs.lstatSync(this.soul_path(agent_id), { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`Invalid Agent import path: ${agent_id}`);
    return this.to_summary(agent_id, this.parse_definition(file_path, fs.readFileSync(file_path, "utf8")));
  }

  private missing_summary(agent_id: string, registered_at: string): Omit<LocalAgentConfig, "instruction"> {
    return { agent_id, name: agent_id, description: "", version: "", created_at: registered_at, updated_at: registered_at, data_missing: true };
  }

  /** 创建一个不绑定 Workspace 的 Agent。 */
  create(input: {
    /** Agent 稳定 ID。 */
    agent_id: string;
    /** 用户指定的审批策略；省略为 ask。 */
    approval_mode?: AgentApprovalMode;
    /** Agent 的个人化姓名。 */
    name?: string;
    /** 可选身份与角色列表；去除首尾空白、空项和重复项，空列表表示无角色。 */
    role?: string[];
    /** Agent 的简短能力与职责描述。 */
    description?: string;
    /** Agent 定义版本。 */
    version?: string;
    /** 默认模型等执行配置。 */
    execution?: JsonObject;
    /** LLM 行为配置。 */
    llm?: JsonObject;
    /** Agent 主体指令。 */
    instruction?: string;
  }): LocalAgentConfig {
    const agent_id = normalize_agent_id(input.agent_id);
    if (this.registered_at(agent_id)) throw new Error(`Agent already exists: ${agent_id}`);
    if (fs.lstatSync(get_local_agent_path(this.root_path, agent_id), { throwIfNoEntry: false })) throw new Error(`Agent directory already exists; import it from Settings: ${agent_id}`);
    const current_time = new Date().toISOString();
    const role = normalize_agent_role(input.role);
    this.commit_definition({
      schema_version: 2,
      id: agent_id,
      approval_mode: normalize_approval_mode(input.approval_mode),
      name: normalize_agent_name(input.name || agent_id),
      ...(role ? { role } : {}),
      description: normalize_agent_description(input.description),
      version: String(input.version || "1.0.0"),
      ...(input.execution ? { execution: store_models(input.execution) } : {}),
      ...(input.llm ? { llm: structuredClone(input.llm) } : {}),
      created_at: current_time,
      updated_at: current_time,
    }, String(input.instruction || ""));
    const database = this.require_database();
    database.transaction(() => {
      this.register(agent_id);
      database.prepare("DELETE FROM group_import_members WHERE agent_id = ?").run(agent_id);
    });
    return this.get(agent_id)!;
  }

  /** 保存完整 Agent 定义。 */
  save(input: LocalAgentConfig): LocalAgentConfig {
    const agent_id = normalize_agent_id(input.agent_id);
    const existing = this.get(agent_id);
    if (!existing) return this.create(input);
    if (existing.data_missing) throw new Error(`Agent definition is unavailable: ${agent_id}`);
    const role = normalize_agent_role(input.role);
    this.commit_definition({
      schema_version: 2,
      id: agent_id,
      approval_mode: normalize_approval_mode(input.approval_mode),
      name: normalize_agent_name(input.name),
      ...(role ? { role } : {}),
      description: normalize_agent_description(input.description),
      version: String(input.version || "1.0.0"),
      ...(input.execution ? { execution: store_models(input.execution) } : {}),
      ...(input.llm ? { llm: structuredClone(input.llm) } : {}),
      created_at: existing.created_at,
      updated_at: new Date().toISOString(),
    }, input.instruction);
    return this.get(agent_id)!;
  }

  /** 按稳定 ID 读取完整定义，供运行时与 CLI 使用。 */
  get(agent_id_input: string): LocalAgentConfig | null {
    return this.read_registered(agent_id_input, true);
  }

  /** 摘要与完整读取共享同一文件选择和身份校验。 */
  get_summary(agent_id_input: string): Omit<LocalAgentConfig, "instruction"> | null {
    const config = this.read_registered(agent_id_input, false);
    if (!config) return null;
    const { instruction: _instruction, ...summary } = config;
    return summary;
  }

  private read_registered(agent_id_input: string, include_instruction: boolean): LocalAgentConfig | null {
    const agent_id = normalize_agent_id(agent_id_input);
    const registered_at = this.registered_at(agent_id);
    if (!registered_at) return null;
    if (fs.existsSync(`${this.legacy_path(agent_id)}.commit`)) throw new Error(`Agent configuration recovery required: ${agent_id}`);
    const file_path = this.read_path(agent_id);
    if (!fs.existsSync(file_path)) return { ...this.missing_summary(agent_id, registered_at), instruction: "" };
    const definition = this.parse_definition(file_path, fs.readFileSync(file_path, "utf8"));
    const summary = this.to_summary(agent_id, definition);
    const instruction = include_instruction ? definition.instructions ?? this.read_soul(agent_id) : "";
    return { ...summary, instruction };
  }

  /** 仅在 TOML 不存在时选择旧格式。损坏的主文件不得静默切回旧权限。 */
  private read_path(agent_id: string): string {
    const file_path = this.definition_path(agent_id);
    const entry = fs.lstatSync(file_path, { throwIfNoEntry: false });
    if (entry && !entry.isFile()) throw new Error(`Invalid Agent file: ${agent_id}`);
    return entry ? file_path : this.legacy_path(agent_id);
  }

  private parse_definition(file_path: string, text: string): AgentDefinitionFile & { /** 新格式的完整主体指令。 */ instructions?: string } {
    if (path.basename(file_path) === LEGACY_AGENT_FILE_NAME) {
      const { instructions: _ignored, ...legacy } = JSON.parse(text);
      return legacy;
    }
    const fields = decode_agent_document(text);
    if (typeof fields.instructions !== "string") throw new Error("Missing Agent instructions");
    for (const key of ["execution", "llm"]) {
      const encoded = fields[`${key}_json`];
      if (encoded === undefined) continue;
      if (typeof encoded !== "string" || key in fields) throw new Error(`Invalid Agent ${key}`);
      fields[key] = JSON.parse(encoded);
      if (!is_json_object(fields[key])) throw new Error(`Invalid Agent ${key}`);
    }
    return fields as unknown as AgentDefinitionFile;
  }

  /** 同步完整读取与异步摘要读取共享身份校验和字段归一化。 */
  private to_summary(agent_id: string, definition: AgentDefinitionFile): Omit<LocalAgentConfig, "instruction"> {
    if (
      definition.schema_version !== 2
      || definition.id !== agent_id
    ) {
      throw new Error(`Invalid Agent definition: ${agent_id}`);
    }
    const role = normalize_agent_role(definition.role);
    return {
      agent_id,
      approval_mode: normalize_approval_mode(definition.approval_mode),
      name: normalize_agent_name(definition.name || agent_id),
      ...(role ? { role } : {}),
      description: normalize_agent_description(definition.description),
      version: String(definition.version || "1.0.0"),
      ...(is_json_object(definition.execution)
        ? { execution: definition.execution.models === undefined ? structuredClone(definition.execution) : project_models(definition.execution, agent_models(definition.execution)) }
        : {}),
      ...(is_json_object(definition.llm) ? { llm: structuredClone(definition.llm) } : {}),
      created_at: String(definition.created_at || ""),
      updated_at: String(definition.updated_at || ""),
    };
  }

  /** 只异步读取头像元数据，供宿主生成受控文件 URL；不加载或编码图片正文。 */
  async get_avatar_file(agent_id_input: string): Promise<{
    /** 头像文件的绝对路径；宿主仍须通过自身文件协议校验读取权限。 */
    file_path: string;
    /** 文件身份、大小和修改时间共同组成的版本；替换、编辑后使 URL 失效。 */
    version: string;
  } | undefined> {
    const agent_id = normalize_agent_id(agent_id_input);
    for (const file_name of AVATAR_FILE_NAMES) {
      const file_path = path.join(get_local_agent_path(this.root_path, agent_id), file_name);
      const stats = await fs.lstat(file_path).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
      if (!stats) continue;
      if (!stats.isFile() || stats.size > MAX_AVATAR_BYTES) return undefined;
      return {
        file_path,
        version: `${stats.dev}-${stats.ino}-${stats.size}-${stats.mtimeMs}-${stats.ctimeMs}`,
      };
    }
    return undefined;
  }

  /** 按需读取完整头像 data URL，供需要内联图片的本地调用者使用。 */
  get_avatar_url(agent_id_input: string): string | undefined {
    const agent_id = normalize_agent_id(agent_id_input);
    for (const file_name of AVATAR_FILE_NAMES) {
      const file_path = path.join(get_local_agent_path(this.root_path, agent_id), file_name);
      if (!fs.pathExistsSync(file_path)) continue;
      const file_stat = fs.statSync(file_path);
      if (!file_stat.isFile() || file_stat.size > MAX_AVATAR_BYTES) return undefined;
      const media_type = AVATAR_MEDIA_TYPES[path.extname(file_name)];
      return `data:${media_type};base64,${fs.readFileSync(file_path).toString("base64")}`;
    }
    return undefined;
  }

  /** 复制并保存 Agent 头像，统一将文件权限收敛到 Agent 目录协议。 */
  set_avatar(agent_id_input: string, source_path_input: string): string {
    const agent_id = normalize_agent_id(agent_id_input);
    const source_path = path.resolve(String(source_path_input || "").trim());
    const extension = path.extname(source_path).toLowerCase();
    if (!AVATAR_EXTENSIONS.has(extension)) throw new Error("Agent avatar must be PNG, JPEG, or WebP");
    const file_stat = fs.statSync(source_path);
    if (!file_stat.isFile()) throw new Error("Agent avatar must be a file");
    if (file_stat.size > MAX_AVATAR_BYTES) throw new Error("Agent avatar must be 2 MiB or smaller");
    return this.save_avatar(agent_id, extension, fs.readFileSync(source_path));
  }

  /** 管理通道只接收栅格图；由文件签名确定后缀，拒绝调用方指定路径或 SVG。 */
  set_avatar_bytes(agent_id: string, content: Buffer): void {
    const header = content.subarray(0, 16).toString('hex');
    const extension = header.startsWith('89504e470d0a1a0a0000000d49484452') ? '.png'
      : header.startsWith('ffd8ff') ? '.jpg'
      : /^52494646.{8}57454250565038(20|4c|58)$/u.test(header) ? '.webp' : undefined;
    if (!extension) throw new Error('Agent avatar must be PNG, JPEG, or WebP');
    this.save_avatar(normalize_agent_id(agent_id), extension, content);
  }

  private save_avatar(agent_id: string, extension: string, content: Buffer): string {
    if (content.length > MAX_AVATAR_BYTES) throw new Error('Agent avatar must be 2 MiB or smaller');
    const agent_path = get_local_agent_path(this.root_path, agent_id);
    const target_path = path.join(agent_path, `avatar${extension}`);
    this.write_atomic(target_path, content);
    for (const file_name of AVATAR_FILE_NAMES) {
      const existing_path = path.join(agent_path, file_name);
      if (existing_path !== target_path) fs.removeSync(existing_path);
    }
    return target_path;
  }

  /** 删除 Agent 自定义头像并恢复默认图标。 */
  remove_avatar(agent_id_input: string): void {
    const agent_id = normalize_agent_id(agent_id_input);
    const agent_path = get_local_agent_path(this.root_path, agent_id);
    for (const file_name of AVATAR_FILE_NAMES) fs.removeSync(path.join(agent_path, file_name));
  }

  /** 保存由内置生成器产生的 SVG 头像。 */
  set_generated_avatar(agent_id_input: string, svg_content: string): void {
    const agent_id = normalize_agent_id(agent_id_input);
    const content = String(svg_content || "").trim();
    if (!content.startsWith("<svg ") || !content.endsWith("</svg>")) throw new Error("Invalid generated Agent avatar");
    if (Buffer.byteLength(content, "utf8") > MAX_AVATAR_BYTES) throw new Error("Generated Agent avatar is too large");
    const agent_path = get_local_agent_path(this.root_path, agent_id);
    const target_path = path.join(agent_path, "avatar.svg");
    this.write_atomic(target_path, content);
    for (const file_name of AVATAR_FILE_NAMES) {
      const existing_path = path.join(agent_path, file_name);
      if (existing_path !== target_path) fs.removeSync(existing_path);
    }
  }

  /** 读取固定的 Agent 主体文件。 */
  private read_soul(agent_id: string): string {
    const file_path = this.soul_path(agent_id);
    return fs.pathExistsSync(file_path) ? fs.readFileSync(file_path, "utf8") : "";
  }

  /** 在 root 写租约内恢复未完成双文件提交；纯读取绝不调用。 */
  recover_pending_commits(): void {
    // 隔离目录仅用于永久删除失败收敛；下次显式写操作完成清理后才允许复用 ID。
    const deletions_path = path.join(this.root_path, "runtimes", "city", "deletions");
    if (fs.pathExistsSync(deletions_path)) {
      for (const entry of fs.readdirSync(deletions_path, { withFileTypes: true })) {
        if (!entry.isDirectory() || !/^[a-z0-9]+(?:_[a-z0-9]+)*-[a-f0-9-]{36}$/u.test(entry.name)) throw new Error("Invalid pending Agent deletion record");
        fs.removeSync(path.join(deletions_path, entry.name));
      }
    }
    const agents_path = get_local_agents_path(this.root_path);
    if (!fs.pathExistsSync(agents_path)) return;
    for (const agent_id of this.registered_ids()) {
      const commit_path = `${this.legacy_path(agent_id)}.commit`;
      if (!fs.pathExistsSync(commit_path)) continue;
      const pending = this.read_json<{
        /** 待恢复的结构化身份配置。 */
        definition: AgentDefinitionFile;
        /** 与该配置一同提交的完整主体指令。 */
        instruction: string;
      }>(commit_path);
      if (pending.definition.id !== agent_id || pending.definition.schema_version !== 2 || typeof pending.instruction !== "string") throw new Error(`Invalid Agent commit record: ${agent_id}`);
      // 旧日志转换期间崩溃时，只有目标完全一致才可清理日志。
      const target = this.definition_path(agent_id);
      if (fs.existsSync(target)) {
        if (fs.readFileSync(target, "utf8") !== this.serialize_definition(pending.definition, pending.instruction)) throw new Error(`Conflicting Agent recovery: ${agent_id}`);
      } else this.commit_definition(pending.definition, pending.instruction);
      fs.unlinkSync(commit_path);
    }
  }

  /** 新写入只替换一个文件。旧 JSON/SOUL 原样保留供用户离线备份。 */
  private commit_definition(definition: AgentDefinitionFile, instruction: string): void {
    this.write_atomic(this.definition_path(definition.id), this.serialize_definition(definition, instruction));
  }

  private serialize_definition(definition: AgentDefinitionFile, instruction: string): string {
    const fields: Record<string, unknown> = { ...definition };
    // 仅对包含 null 的旧 JSON 子树使用可逆表示，其余配置保留可编辑的 TOML 表。
    for (const key of ["execution", "llm"]) {
      if (contains_null(fields[key])) {
        fields[`${key}_json`] = JSON.stringify(fields[key]);
        delete fields[key];
      }
    }
    return encode_agent_document(fields, instruction);
  }

  private legacy_path(agent_id: string): string {
    return path.join(get_local_agent_path(this.root_path, agent_id), LEGACY_AGENT_FILE_NAME);
  }

  /** 使用同目录临时文件提交完整内容。 */
  private write_atomic(file_path: string, content: string | Buffer): void {
    fs.ensureDirSync(path.dirname(file_path), { mode: 0o700 });
    fs.chmodSync(path.dirname(file_path), 0o700);
    const temp_path = `${file_path}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(temp_path, content, { mode: 0o600, flush: true });
    fs.renameSync(temp_path, file_path);
    fs.chmodSync(file_path, 0o600);
  }

  private read_json<T>(file_path: string): T {
    return JSON.parse(fs.readFileSync(file_path, "utf8")) as T;
  }

  private definition_path(agent_id: string): string {
    return path.join(get_local_agent_path(this.root_path, agent_id), AGENT_FILE_NAME);
  }

  private soul_path(agent_id: string): string {
    return path.join(get_local_agent_path(this.root_path, agent_id), SOUL_FILE_NAME);
  }
}

/** 规范化 Agent ID。 */
export function normalize_agent_id(input: string): string {
  const agent_id = String(input || "").trim().toLowerCase()
    .replace(/[^a-z0-9]+/gu, "_")
    .replace(/^_+|_+$/gu, "")
    .replace(/_{2,}/gu, "_");
  if (!agent_id) throw new Error("agent_id is required");
  return agent_id;
}

/** 基于用户可见名称生成稳定、可读的 Agent ID。 */
export function create_agent_id(name_input: string): string {
  const name = normalize_agent_name(name_input);
  const transliterated = pinyin(name, { toneType: "none", type: "array", nonZh: "consecutive" }).join("_");
  return normalize_agent_id(transliterated);
}

/** 规范化 Agent 用户可见名称。 */
function normalize_agent_name(input: string): string {
  const name = String(input || "").trim();
  if (!name) throw new Error("Agent name is required");
  return name;
}

/** 规范化 Agent 对外身份简介。 */
function normalize_agent_description(input?: string): string {
  return String(input || "").trim();
}

/** 校验 Block 的公开稳定 ID。 */
export function normalize_block_id(input: string): string {
  const block_id = String(input || "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]*$/u.test(block_id)) {
    throw new Error(`Invalid Block ID: ${input}`);
  }
  return block_id;
}

/** 策略只接受明确枚举，缺省收敛为逐次询问。 */
function normalize_approval_mode(value: unknown): AgentApprovalMode {
  if (value === undefined) return "ask";
  if (value !== "ask" && value !== "always-allow") throw new Error("approval_mode must be ask or always-allow");
  return value;
}

function is_json_object(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/** TOML 无空值类型，检测嵌套 JSON 中不可直接表示的 null。 */
function contains_null(value: unknown): boolean {
  return value === null || (typeof value === "object" && Object.values(value).some(contains_null));
}
