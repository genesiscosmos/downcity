/** Notification等受信界面读取与响应Agent交互的宿主协议；不增加模型审批能力。 */
import type { JsonValue, RespondSessionInteractionInput } from "@downcity/type";
import type { BlockInteractionActor, BlockInteractionManagementHost } from "./BlockInteractionManagement.js";

/** 原Session请求的精确引用。 */
export interface BlockInteractionReference {
  /** Session持久化分区。 */
  session_type: "chat" | "work";
  /** 原Session稳定标识。 */
  session_id: string;
  /** 原请求所属执行标识。 */
  turn_id: string;
  /** 原Interaction稳定标识。 */
  interaction_id: string;
}

/** 从用户界面转交原请求的公开响应。 */
export interface BlockInteractionResponse {
  /** 原请求所属主体，由宿主检查。 */
  agent_id: string;
  /** 请求引用，不包含新的执行或授权目标。 */
  reference: BlockInteractionReference;
  /** 用户的真实回答或审批决定；私密内容走原Session专用入口。 */
  response: RespondSessionInteractionInput["response"];
  /** Messenger Connector 从宿主取得的不可伪造对象能力；其他受信界面不使用。 */
  actor?: BlockInteractionActor;
  /** 用户所见原请求的精确快照；Messenger 提交必须提供。 */
  request_snapshot?: string;
  /** 平台认证事件 ID，仅供人工响应审计关联。 */
  event_id?: string;
  /** 用户所见管理投影对应的授权 ID，撤权重新授予后旧按钮无效。 */
  management_grant_id?: string;
}

/** 受信Block可使用的交互集合能力。 */
export interface BlockInteractionHost {
  /** 读取指定主体全部当前可处理请求，只读不启动模型。 */
  list_agent_interactions(input: { /** 原请求所属Agent。 */ agent_id: string }): Promise<JsonValue>;
  /** 在原Session回应公开问题或审批，不能提交私密输入；仅 Inbox 宿主入口使用。 */
  respond_agent_interaction(input: BlockInteractionResponse): Promise<JsonValue>;
}

/** 受信渠道观察到的会话请求，原始引用用于区分不同轮次的同名请求。 */
export interface ChannelInteractionItem {
  /** 原始会话和轮次。 */ readonly reference: BlockInteractionReference;
  /** 提交时需重新核对的请求快照。 */ readonly interaction: import('@downcity/type').SessionAgentInteraction;
  /** 原会话是否仍有等待者。 */ readonly can_respond: boolean;
}

/** 仅绑定给拥有平台身份验证职责的渠道实例；不经模型 Action 目录。 */
export interface ChannelInteraction extends BlockInteractionManagementHost {
  /** 仅读取指定 Agent 的待处理 Session 请求，不含 Block 私密表单。 */
  list(input: { /** 所属 Agent。 */ agent_id: string }): Promise<ChannelInteractionItem[]>;
  /** 按 Agent 订阅变更，未带快照时重新读取待办。 */
  subscribe(input: {
    /** 所属 Agent。 */ agent_id: string;
    /** 单项更新附带原始请求，其余事件使当前列表失效。 */ listener(item?: ChannelInteractionItem): void;
  }): () => void;
  /** 以平台用户身份提交已展示的原请求。 */
  respond(input: BlockInteractionResponse & Required<Pick<BlockInteractionResponse, 'actor' | 'request_snapshot'>>): Promise<void>;
}
