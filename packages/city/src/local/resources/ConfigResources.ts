/**
 * 既有 Env/Token/Block 配置入口的宿主写协调。所有持久化变更与资源删除使用同一 root
 * 租约和短事务协调器；交互收集由产品层完成，不在事务中等待用户。
 */
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import dotenv from "dotenv";
import { mutate_env_text } from "./EnvMutation.js";
import { LocalDatabase } from "../database/LocalDatabase.js";
import { CityTokenRepository } from "../repositories/CityTokenRepository.js";
import { BlockRepository } from "../repositories/BlockRepository.js";
import type { ResourceDependencies } from "./types.js";
import type { CityTokenConfig } from "../types/CityToken.js";
import { ResourceError, require_resource_value } from "./ResourceError.js";

/** 固定配置用例，不提供任意 SQL、任意路径写入或通用远程函数执行。 */
export class ConfigResources {
  constructor(private readonly dependencies: ResourceDependencies) {}

  /** 已有配置操作统一调度，在线必须由 root 宿主执行。 */
  async call(method: string, input: Record<string, unknown>): Promise<unknown> {
    const read_only = ["config.token.list", "config.token.get", "config.block.get", "config.env.get", "config.env.read"].includes(method);
    const operation = async () => {
      if (method.startsWith("config.token.")) {
        const result = this.token(method, input, read_only);
        if (!read_only) this.dependencies.host?.invalidate({ kind: "city_token", id: String((result as { token_id?: string }).token_id ?? input.token_id), operation: method === "config.token.create" ? "created" : method === "config.token.remove" ? "removed" : "updated" });
        return result;
      }
      if (method.startsWith("config.block.")) {
        const repository = new BlockRepository(this.dependencies.root_path);
        const block_id = String(input.block_id ?? "");
        if (method === "config.block.get") return repository.get_config(block_id);
        require_resource_value(method === "config.block.set" && input.config && typeof input.config === "object" && !Array.isArray(input.config), "Block configuration must be an object");
        const config = input.config as import("@downcity/type").JsonObject;
        const references = this.dependencies.host?.city.blocks.get(block_id)?.agent_resources?.configuration_agent_ids
          ?? ((value: Record<string, unknown>) => this.dependencies.block_configuration_agent_ids?.(block_id, value) ?? []);
        for (const agent_id of references(config)) {
          this.dependencies.coordinator.assert_available(agent_id);
          if (!this.dependencies.agents.get(agent_id)) throw new ResourceError("resource_not_found", `Agent not found: ${agent_id}`, 3);
        }
        const result = repository.set_config(block_id, config);
        this.dependencies.host?.invalidate({ kind: "block", id: block_id, operation: "updated" });
        return result;
      }
      require_resource_value(method.startsWith("config.env."), "Unsupported configuration operation");
      const editor = method === "config.env.read" || method === "config.env.replace";
      if (editor) require_resource_value(input.workspace_id === undefined, "Only the global environment can be edited as text");
      const workspace_id = typeof input.workspace_id === "string" ? input.workspace_id : undefined;
      const config = workspace_id ? this.dependencies.workspaces?.get(workspace_id) : undefined;
      if (workspace_id && !config) throw new ResourceError("workspace_missing", "Env Workspace is no longer registered", 4);
      const filename = path.join(config?.workspace_path ?? this.dependencies.root_path, ".env");
      const raw = await fs.readFile(filename, "utf8").catch((error: unknown) => { if (error instanceof Error && "code" in error && error.code === "ENOENT") return ""; throw error; });
      if (method === "config.env.read") return raw;
      if (method === "config.env.replace") {
        require_resource_value(typeof input.raw === "string" && typeof input.if_raw === "string", "Environment text and baseline required");
        if (input.if_raw !== raw) throw new ResourceError("dependency_conflict", "Environment changed; unsaved edits are retained. Reload before saving.", 4);
        const normalized = input.raw.replace(/\r\n?/gu, "\n");
        const text = normalized ? `${normalized.replace(/\n*$/u, "")}\n` : "";
        if (text !== raw) await this.save_env(filename, text);
        return text;
      }
      const values = dotenv.parse(raw);
      if (method === "config.env.get") return values;
      require_resource_value(typeof input.key === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/u.test(input.key), "Invalid Env key");
      const changed = method === "config.env.set" ? values[input.key] !== input.value : Object.hasOwn(values, input.key);
      if (method === "config.env.set") { require_resource_value(typeof input.value === "string", "Env value must be text"); values[input.key] = input.value; }
      else { require_resource_value(method === "config.env.delete", "Unsupported Env operation"); delete values[input.key]; }
      if (changed) await this.save_env(filename, mutate_env_text(raw, input.key, method === "config.env.set" ? input.value as string : undefined), workspace_id);
      return { changed, broadcast: { updated_agent_ids: changed ? this.dependencies.host?.city.agents.list().map((agent) => agent.id).sort() ?? [] : [], failed_agents: [] } };
    };
    return read_only ? await operation() : await this.dependencies.coordinator.mutate(operation);
  }

  /** 单项修改与整份替换共用原子落盘和刷新流程，事件不携带文件内容。 */
  private async save_env(filename: string, text: string, workspace_id?: string): Promise<void> {
    const temporary = `${filename}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporary, text, { mode: 0o600, flag: "wx" });
      await fs.rename(temporary, filename);
    } finally { await fs.rm(temporary, { force: true }); }
    const host = this.dependencies.host;
    host?.invalidate({ kind: "environment", id: workspace_id ?? "global", operation: "updated", ...(workspace_id ? { workspace_id } : {}) });
    await host?.refresh_env?.(workspace_id);
  }

  /** token Agent 引用校验在锁内重读，不能在收集表单时检查后放任删除插入。 */
  private token(method: string, input: Record<string, unknown>, read_only: boolean): unknown {
    if (!this.dependencies.workspaces && read_only) {
      if (method === "config.token.list") return [];
      throw new ResourceError("resource_not_found", "City Token not found", 3);
    }
    const filename = path.join(this.dependencies.root_path, "downcity.db");
    const database = new LocalDatabase({ filename, read_only, immutable: read_only && this.dependencies.immutable });
    try {
      const repository = new CityTokenRepository(database);
      if (method === "config.token.list") return repository.list();
      const token_id = String(input.token_id ?? "");
      if (method === "config.token.get") return repository.get(token_id);
      if (method === "config.token.remove") { repository.remove(token_id); return { deleted: token_id }; }
      if (method === "config.token.regenerate") return repository.regenerate(token_id);
      const config = input.config as CityTokenConfig;
      require_resource_value(config && Array.isArray(config.agent_ids), "Token configuration is required");
      for (const agent_id of config.agent_ids) {
        this.dependencies.coordinator.assert_available(agent_id);
        if (!this.dependencies.agents.get(agent_id)) throw new ResourceError("resource_not_found", `Agent not found: ${agent_id}`, 3);
      }
      if (method === "config.token.create") return repository.create(config);
      require_resource_value(method === "config.token.update", "Unsupported Token operation");
      return repository.update(token_id, config);
    } finally { database.close(); }
  }
}
