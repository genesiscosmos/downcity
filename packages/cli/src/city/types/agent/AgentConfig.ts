/**
 * AgentConfig：Downcity 全局数据库中的 Agent 配置投影。
 *
 * Agent 与 Workspace 是独立实体；Agent 定义不保存 Workspace 绑定。
 */

import type { AgentApprovalMode } from "@downcity/type";
import type { DowncityConfig } from "@/city/types/config/DowncityConfig.js";

/** Downcity 全局数据库中的单个 Agent 配置。 */
export interface AgentConfig {
  /** 用户选择的 Agent 审批策略；缺省为 ask，所有会话在审批时读取最新值。 */
  approval_mode?: AgentApprovalMode;
  /** Agent 的全局稳定标识，也是数据库主键。 */
  agent_id: string;

  /** Agent 的个人化姓名。 */
  name: string;

  /** 可选身份与角色列表；去除首尾空白、空项和重复项，空列表表示无角色。 */
  role?: string[];
  /** Agent 的简短能力与职责描述。 */
  description: string;

  /** Agent 配置结构版本。 */
  version: string;

  /** Downtown AI 模型绑定。 */
  execution?: DowncityConfig["execution"];

  /** CLI 宿主侧 LLM 行为配置。 */
  llm?: DowncityConfig["llm"];

  /** Agent 跨 Workspace 复用的稳定指令。 */
  instruction: string;

  /** Agent 首次创建时间，使用 ISO 8601 字符串。 */
  created_at: string;

  /** Agent 配置最近更新时间，使用 ISO 8601 字符串。 */
  updated_at: string;
}

/** 创建 Agent 配置时允许调用方提供的字段。 */
export interface CreateAgentConfigInput {
  /** 可信用户创建时选择的审批策略；省略使用 ask。 */
  approval_mode?: AgentApprovalMode;
  /** Agent 的全局稳定标识。 */
  agent_id: string;

  /** 可选用户可见名称；未提供时使用 Agent ID。 */
  name?: string;

  /** 可选身份与角色列表；去除首尾空白、空项和重复项，空列表表示无角色。 */
  role?: string[];
  /** 可选简短能力与职责描述。 */
  description?: string;

  /** 可选 Agent 配置结构版本。 */
  version?: string;

  /** 可选模型执行绑定。 */
  execution?: AgentConfig["execution"];

  /** 可选 CLI 宿主 LLM 配置。 */
  llm?: AgentConfig["llm"];

  /** 可选 Agent 稳定指令。 */
  instruction?: string;
}

/** 更新 Agent 配置时允许修改的字段。 */
export interface UpdateAgentConfigInput {
  /** 可信用户明确选择的审批策略；省略保留当前值。 */
  approval_mode?: AgentApprovalMode;
  /** 需要更新的 Agent 全局标识。 */
  agent_id: string;

  /** 新的个人化姓名。 */
  name?: string;

  /** 可选身份与角色列表；去除首尾空白、空项和重复项，空列表表示无角色。 */
  role?: string[];
  /** 新的简短能力与职责描述。 */
  description?: string;

  /** 新的模型执行绑定。 */
  execution?: AgentConfig["execution"];

  /** 新的 CLI 宿主 LLM 配置。 */
  llm?: AgentConfig["llm"];

  /** 新的 Agent 稳定指令。 */
  instruction?: string;
}
