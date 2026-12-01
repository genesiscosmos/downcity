/** Notification等受信界面读取与响应Agent交互的宿主协议；不增加模型审批能力。 */
import type { JsonValue, RespondSessionInteractionInput } from "@downcity/type";
import type { PowerInteractionActor, PowerInteractionManagementHost } from "./PowerInteractionManagement.js";

/** 原Session请求的精确引用。 */
export interface PowerInteractionReference {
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
export interface PowerInteractionResponse {
  /** 原请求所属主体，由宿主检查。 */
  agent_id: string;
  /** 请求引用，不包含新的执行或授权目标。 */
  reference: PowerInteractionReference;
  /** 用户的真实回答或审批决定；私密内容走原Session专用入口。 */
  response: RespondSessionInteractionInput["response"];
  /** Messenger Connector 从宿主取得的不可伪造对象能力；其他受信界面不使用。 */
  actor?: PowerInteractionActor;
  /** 用户所见原请求的精确快照；Messenger 提交必须提供。 */
  request_snapshot?: string;
  /** 平台认证事件 ID，仅供人工响应审计关联。 */
  event_id?: string;
  /** 用户所见管理投影对应的授权 ID，撤权重新授予后旧按钮无效。 */
  management_grant_id?: string;
}

/** 受信Power可使用的交互集合能力。 */
export interface PowerInteractionHost extends PowerInteractionManagementHost {
  /** 读取指定主体全部当前可处理请求，只读不启动模型。 */
  list_agent_interactions(input: { /** 原请求所属Agent。 */ agent_id: string }): Promise<JsonValue>;
  /** 订阅原主体已提交的交互变化；不补发历史，调用方负责撤销订阅。 */
  subscribe_agent_interactions(input: {
    /** 原请求所属主体。 */
    agent_id: string;
    /** 只读变化快照，不提供执行或审批权限。 */
    listener: (change: JsonValue) => void;
  }): () => void;
  /** 在原Session回应公开问题或审批，不能提交私密输入；Messenger 需要认证对象能力及当前授权。 */
  respond_agent_interaction(input: PowerInteractionResponse): Promise<JsonValue>;
}
