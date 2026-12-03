/**
 * 文件型 Agent 定义仓储。
 *
 * `agent.json` 保存身份与默认执行配置，`SOUL.md` 保存 Agent 主体指令。
 * Agent、Workspace 与 Power 配置各自只有一个事实源。
 */

import { normalize_agent_role } from "@downcity/type";
import path from "node:path";
import fs from "fs-extra";
import { pinyin } from "pinyin-pro";
import type { AgentApprovalMode, JsonObject } from "@downcity/type";
import type { LocalAgentConfig } from "@/local/types/LocalConfig.js";
import {
  get_local_agent_path,
  get_local_agents_path,
  resolve_local_root_path,
} from "@/local/runtime/LocalPaths.js";

const AGENT_FILE_NAME = "agent.json";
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

/** `agent.json` 的稳定文件协议。 */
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

  constructor(root_path_input?: string) {
    this.root_path = resolve_local_root_path(root_path_input);
  }

  /** 按 Agent ID 排序列出全部有效定义。 */
  list(): LocalAgentConfig[] {
    const root_path = get_local_agents_path(this.root_path);
    if (!fs.pathExistsSync(root_path)) return [];
    return fs.readdirSync(root_path, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => this.get(entry.name))
      .filter((item): item is LocalAgentConfig => item !== null)
      .sort((left, right) => left.agent_id.localeCompare(right.agent_id));
  }

  /** 列出身份与执行配置摘要，不读取 SOUL.md；完整定义仍由 list/get 提供。 */
  async list_summaries(): Promise<Omit<LocalAgentConfig, "instruction">[]> {
    const root_path = get_local_agents_path(this.root_path);
    const entries = await fs.readdir(root_path, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const summaries = await Promise.all(entries.filter((entry) => entry.isDirectory()).map(async (entry) => {
      const agent_id = normalize_agent_id(entry.name);
      const file_path = this.definition_path(agent_id);
      if (await fs.pathExists(`${file_path}.commit`)) throw new Error(`Agent configuration recovery required: ${agent_id}`);
      const definition = await fs.readJson(file_path).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      }) as AgentDefinitionFile | null;
      return definition ? this.to_summary(agent_id, definition) : null;
    }));
    return summaries.filter((item): item is Omit<LocalAgentConfig, "instruction"> => item !== null)
      .sort((left, right) => left.agent_id.localeCompare(right.agent_id));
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
    if (this.get(agent_id)) throw new Error(`Agent already exists: ${agent_id}`);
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
      ...(input.execution ? { execution: structuredClone(input.execution) } : {}),
      ...(input.llm ? { llm: structuredClone(input.llm) } : {}),
      created_at: current_time,
      updated_at: current_time,
    }, String(input.instruction || ""));
    return this.get(agent_id)!;
  }

  /** 保存完整 Agent 定义。 */
  save(input: LocalAgentConfig): LocalAgentConfig {
    const agent_id = normalize_agent_id(input.agent_id);
    const existing = this.get(agent_id);
    if (!existing) return this.create(input);
    const role = normalize_agent_role(input.role);
    this.commit_definition({
      schema_version: 2,
      id: agent_id,
      approval_mode: normalize_approval_mode(input.approval_mode),
      name: normalize_agent_name(input.name),
      ...(role ? { role } : {}),
      description: normalize_agent_description(input.description),
      version: String(input.version || "1.0.0"),
      ...(input.execution ? { execution: structuredClone(input.execution) } : {}),
      ...(input.llm ? { llm: structuredClone(input.llm) } : {}),
      created_at: existing.created_at,
      updated_at: new Date().toISOString(),
    }, input.instruction);
    return this.get(agent_id)!;
  }

  /** 按稳定 ID 读取完整定义，供运行时与 CLI 使用。 */
  get(agent_id_input: string): LocalAgentConfig | null {
    const summary = this.get_summary(agent_id_input);
    return summary ? { ...summary, instruction: this.read_soul(summary.agent_id) } : null;
  }

  /** 从唯一的 agent.json 读取摘要，沿用完整定义的提交恢复与身份校验。 */
  get_summary(agent_id_input: string): Omit<LocalAgentConfig, "instruction"> | null {
    const agent_id = normalize_agent_id(agent_id_input);
    const file_path = this.definition_path(agent_id);
    if (fs.pathExistsSync(`${file_path}.commit`)) throw new Error(`Agent configuration recovery required: ${agent_id}`);
    if (!fs.pathExistsSync(file_path)) return null;
    const definition = this.read_json<AgentDefinitionFile>(file_path);
    return this.to_summary(agent_id, definition);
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
        ? { execution: structuredClone(definition.execution) }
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
      const stats = await fs.stat(file_path).catch((error: NodeJS.ErrnoException) => {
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
    const agent_path = get_local_agent_path(this.root_path, agent_id);
    const target_path = path.join(agent_path, `avatar${extension}`);
    const content = fs.readFileSync(source_path);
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

  /** 保存由 Desktop 内置生成器产生的 SVG 头像。 */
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

  /** 永久删除 Agent 自有目录，包含 Session、归档、附件、skills、日志及 scope 内 Power 数据。 */
  remove(agent_id_input: string): void {
    fs.removeSync(get_local_agent_path(this.root_path, normalize_agent_id(agent_id_input)));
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
    for (const entry of fs.readdirSync(agents_path, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const commit_path = `${this.definition_path(entry.name)}.commit`;
      if (!fs.pathExistsSync(commit_path)) continue;
      const pending = this.read_json<{
        /** 待恢复的结构化身份配置。 */
        definition: AgentDefinitionFile;
        /** 与该配置一同提交的完整主体指令。 */
        instruction: string;
      }>(commit_path);
      if (pending.definition.id !== entry.name || pending.definition.schema_version !== 2 || typeof pending.instruction !== "string") throw new Error(`Invalid Agent commit record: ${entry.name}`);
      this.finish_commit(pending.definition, pending.instruction);
    }
  }

  /** 提交记录先落盘，失败后保持可重试状态，不对读取暴露两份不一致配置。 */
  private commit_definition(definition: AgentDefinitionFile, instruction: string): void {
    this.write_atomic(`${this.definition_path(definition.id)}.commit`, JSON.stringify({ definition, instruction }));
    this.finish_commit(definition, instruction);
  }

  /** 在已持写租约的进程内完成或重放提交。 */
  private finish_commit(definition: AgentDefinitionFile, instruction: string): void {
    this.write_atomic(this.soul_path(definition.id), instruction);
    this.write_atomic(this.definition_path(definition.id), `${JSON.stringify(definition, null, 2)}\n`);
    fs.unlinkSync(`${this.definition_path(definition.id)}.commit`);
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

/** 校验 Power 的公开稳定 ID。 */
export function normalize_power_id(input: string): string {
  const power_id = String(input || "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]*$/u.test(power_id)) {
    throw new Error(`Invalid Power ID: ${input}`);
  }
  return power_id;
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
