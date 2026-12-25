/** Group 的公开领域类型：持续存在的群聊主体与共享消息。 */

import type { Agent } from "@/agent/Agent.js";
import type { GroupSessions } from "@/types/group/GroupSession.js";

export type { GroupMessage, GroupMessageBody } from "./GroupEvent.js";

/** 创建 Group 的参数。 */
export interface GroupOptions {
  /** Group 的稳定标识。 */
  readonly id: string;
  /** 展示名称；省略时使用 id。 */
  readonly name?: string;
  /** 可选的协作目标。 */
  readonly instruction?: string;
  /** 参与协作的 Agent 列表。 */
  readonly members: readonly Agent[];
}

/** Group 的公开能力。 */
export interface GroupContract {
  /** 群聊稳定标识。 */
  readonly id: string;
  /** 展示名称。 */
  readonly name: string;
  /** 可选协作目标。 */
  readonly instruction?: string;
  /** 当前成员快照。 */
  readonly members: readonly Agent[];
  /** 当前 Group 的独立会话集合。 */
  readonly sessions: GroupSessions;
}
