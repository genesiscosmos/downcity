/** Downcity 本地 Agent 与 Workspace 配置管理视图。 */

import type { AgentApprovalMode, JsonObject, ModelReference } from "@downcity/type";
import type { LocalWorkspaceSshAuthorization } from "./WorkspaceSsh.js";

/** 本地 Workspace 的持久化配置。 */
export interface LocalWorkspaceConfig {
  /** Workspace 的全局稳定 ID。 */
  workspace_id: string;
  /** Workspace 当前指向的真实绝对目录。 */
  workspace_path: string;
  /** 项目来源；缺省表示本地目录。 */
  source?: { /** 来源判别字段。 */ kind: "ssh"; /** 系统 OpenSSH 目标。 */ host: string };
  /** Workspace 的用户可见名称。 */
  name: string;
  /** 项目新建会话的默认负责人；省略表示未绑定，不授予额外权限。 */
  manager_agent_id?: string;
  /** 宿主批准的 SSH 身份使用记录；缺省表示未授权，不从进程环境自动继承。 */
  ssh?: LocalWorkspaceSshAuthorization;
  /** 首次登记时间，使用 ISO 8601 字符串。 */
  created_at: string;
  /** 最近更新时间，使用 ISO 8601 字符串。 */
  updated_at: string;
}

/** 本地 Group 的持久化配置。 */
export interface LocalGroupConfig {
  /** Group 的稳定 ID；创建后不可修改。 */
  group_id: string;
  /** Group 的用户可见名称。 */
  name: string;
  /** 群决策模型；省略时跟随 City，null 明确停用自动调度。 */
  model?: ModelReference | null;
  /** 用户明确选择模型时确认的非秘密授权来源；历史缺省不能自动接受当前账户。 */
  binding_id?: string;
  /** Group 的协作目标指令。 */
  instruction: string;
  /** Group 成员 Agent 的稳定 ID 列表。 */
  member_agent_ids: readonly string[];
  /** 首次创建时间，使用 ISO 8601 字符串。 */
  created_at: string;
  /** 最近更新时间，使用 ISO 8601 字符串。 */
  updated_at: string;
}

/** 本地 Agent 的持久化管理视图。 */
export interface LocalAgentConfig {
  /** 登记仍存在，但私有定义文件缺失，无法加载执行。 */
  data_missing?: true;
  /** 用户控制的 Agent 审批策略；未配置时为 ask，所有执行入口实时读取。 */
  approval_mode?: AgentApprovalMode;
  /** Agent 的全局稳定 ID。 */
  agent_id: string;
  /** Agent 的个人化姓名。 */
  name: string;
  /** 可选身份与角色列表；去除首尾空白、空项和重复项，空列表表示无角色。 */
  role?: string[];
  /** Agent 的简短能力与职责描述。 */
  description: string;
  /** 当前 Agent 定义版本。 */
  version: string;
  /** 默认模型等执行配置。 */
  execution?: JsonObject;
  /** LLM 行为配置。 */
  llm?: JsonObject;
  /** 从 `SOUL.md` 读取的 Agent 主体指令。 */
  instruction: string;
  /** 首次注册时间，使用 ISO 8601 字符串。 */
  created_at: string;
  /** 最近更新时间，使用 ISO 8601 字符串。 */
  updated_at: string;
}
