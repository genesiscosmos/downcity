/** 全局技能只展示共享资源；Agent 视图只承载 MCP 授权。 */

import type { McpServerStatus } from "@/mcp/types/Mcp.js";

/** Safe global MCP summary; connection credentials stay in config actions. */
export interface SkillPageMcpServer extends McpServerStatus {
  /** User-visible title from the global definition, falling back to its ID. */
  readonly title: string;
  /** Whether the global definition permits connections. */
  readonly enabled: boolean;
  /** Registered Agents currently assigned this global server. */
  readonly linked_agent_ids: string[];
}

/** Host-resolved identity shared by entries pointing at the same real directory. */
export interface SkillPageResource {
  /** Opaque identity derived from the canonical directory; never accepted as a read path. */
  readonly resource_id: string;
  /** Installed entry's absolute directory path, for source display only. */
  readonly source_path: string;
}

/** 用户目录或 City 中的一条共享技能。 */
export interface SkillPageAvailableItem extends SkillPageResource {
  /**
   * Skill 的稳定目录 ID。
   */
  readonly id: string;

  /**
   * Skill 的用户可见名称。
   */
  readonly name: string;

  /**
   * Skill front matter 中的简要说明。
   */
  readonly description: string;

  /** 技能的共享来源。 */
  readonly source: import("./SkillRoot.js").SkillRootSource;
}

/** Agent 与其 MCP 授权。 */
export interface SkillPageAgent {
  /**
   * Agent 的稳定 ID。
   */
  readonly agent_id: string;

  /**
   * Agent 的用户可见名称。
   */
  readonly name: string;

  /** Explicit MCP allowlist; missing global definitions remain visible by ID for removal. */
  readonly mcp_server_ids: string[];
}

/**
 * Skill 功能页刷新得到的完整快照。
 *
 * 说明（中文）：全局目录与全部 Agent 一次读全，资源页与详情 共用同一份数据。
 */
export interface SkillPageSnapshot {
  /**
   * 表示本次快照已经完整生成。
   */
  readonly success: true;

  /**
   * 宿主登记的全部 Agent 及其 MCP 授权。
   */
  readonly agents: SkillPageAgent[];

  /**
   * City 和用户目录中共享的 Skill。
   */
  readonly available: SkillPageAvailableItem[];

  /** Global MCP definitions with safe live state and assignment summaries. */
  readonly mcp_servers: SkillPageMcpServer[];
}

/**
 * 读取一个 Skill 的输入。
 */
export interface SkillPageReadInput {
  /** 当前聊天绑定的宿主 Workspace 标识，仅允许在登记的 Workspace 中发现项目技能。 */
  readonly workspace_id?: string;
  /** lookup 生产头中的路径；只有与重新发现的同 ID 技能路径一致时才可读取。 */
  readonly expected_path?: string;
  /**
   * 目标 Agent 稳定 ID。
   */
  readonly agent_id: string;

  /**
   * 待读取 Skill 的稳定 ID。
   */
  readonly skill_id: string;
}

/**
 * 读取一个 Skill 的结果。
 */
export interface SkillPageReadResult {
  /**
   * 是否成功定位并读取 Skill。
   */
  readonly success: boolean;

  /**
   * 成功时返回的完整 `SKILL.md` 正文。
   */
  readonly content?: string;

  /**
   * 失败时返回的用户可见原因。
   */
  readonly error?: string;
}

/** MCP 授权变更后的宿主快照。 */
export interface SkillPageMutationResult extends SkillPageSnapshot {
  /**
   * 本次写操作是否成功完成。
   */
  readonly operation_success: boolean;

  /**
   * 写操作失败时的用户可见原因。
   */
  readonly error?: string;
}
