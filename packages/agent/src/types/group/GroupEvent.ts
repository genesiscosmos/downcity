/** 群聊消息与事件的公开数据协议；不依赖成员 Agent 或会话执行器。 */
import type { SessionInteractionRequest } from "@downcity/type";

/** 群聊中的一条共享消息。 */
export interface GroupMessage {
  /** 消息稳定标识。 */
  readonly id: string;
  /** 所属 Group 标识。 */
  readonly group_id: string;
  /** 当前会话内从 1 开始的追加序号；旧 JSONL 行由分页读取根据行位置计算。 */
  readonly sequence?: number;
  /** 发送者标识；用户使用 user，系统使用 system。 */
  readonly sender_id: string;
  /** 发送者类型。 */
  readonly sender_type: "user" | "agent" | "system";
  /** 供调度与检索使用的公开纯文本摘要。 */
  readonly text: string;
  /** 共用 Session 正文协议；支持公开用户输入、成员正文和脱敏错误，普通系统通知没有正文对象。 */
  readonly body?: GroupMessageBody;
  /** 结构化输入的重试校验摘要，不依赖文件落盘地址。 */
  readonly input_digest?: string;
  /** 失败身份只绑定公开成员，不暴露其私人 Session 或模型请求。 */
  readonly failure?: {
    /** 投递的目标成员。 */
    readonly agent_id: string;
    /** 发布时是否存在恢复绑定；实际执行仍需群运行时校验。 */
    readonly retryable: boolean;
  };
  /** 本次结果替代的公开失败消息 ID。 */
  readonly retry_of?: string;
  /** 编辑器确认的成员身份，按正文中出现的顺序保存；不从裸姓名推测。 */
  readonly mentions?: readonly {
    /** 编辑器选中的稳定 Agent 标识。 */
    readonly agent_id: string;
    /** 输入时显示的名称，不包含 @ 前缀。 */
    readonly name: string;
  }[];
  /** 被回复的消息标识。 */
  readonly reply_to?: string;
  /** 初始用户请求的运行标识。 */
  readonly turn_id?: string;
  /** 产生本条回复的成员选择运行标识。 */
  readonly dispatch_id?: string;
  /** 创建时间的 Unix 毫秒时间戳。 */
  readonly created_at: number;
}

/** 群消息共用 Session 的身份、顺序和状态，只开放可公开的正文部件。 */
export type GroupMessageBody =
  | (Omit<import("@downcity/type").SessionUserMessage, "parts" | "origin" | "meta"> & {
    /** 用户主动发送的文本、附件和引用，排除内部数据部件。 */
    parts: Exclude<import("@downcity/type").SessionUserMessagePart, { /** 非公开载荷。 */ type: "data" }>[];
  })
  | (Omit<import("@downcity/type").SessionAgentMessage, "parts" | "origin" | "execution_id"> & {
    /** 成员显式公开的回答，不允许推理、工具和私人活动。 */
    parts: import("@downcity/type").SessionAgentTextPart[];
  });

/** Group 成员运行态。 */
export interface GroupMemberRuntime {
  /** 成员 Agent 标识。 */
  readonly agent_id: string;
  /** 当前是否正在执行。 */
  readonly running: boolean;
}

/** Group 运行阶段。 */
export type GroupStatusPhase = "idle" | "dispatching" | "dispatched" | "executing" | "stopped" | "failed";

/** GroupSession 的统一实时事件。 */
export type GroupEvent =
  | {
    /** 非持久化的公开回答快照；不参与历史游标。 */
    readonly type: "preview";
    /** 正在回答的成员。 */
    readonly agent_id: string;
    /** 预留的公开消息 ID，与最终记录一致。 */
    readonly message_id: string;
    /** 累计公开正文；缺省表示收回该预览。 */
    readonly body?: Extract<NonNullable<GroupMessage["body"]>, { /** 仅允许成员回答。 */ role: "agent" }>;
  }
  | { /** 事件类型。 */ readonly type: "message"; /** 新增的共享消息。 */ readonly message: GroupMessage }
  | { /** 事件类型。 */ readonly type: "title"; /** 当前 GroupSession 最新的 canonical 标题。 */ readonly title: string }
  | { /** 事件类型。 */ readonly type: "interaction"; /** 发起交互的成员 Agent。 */ readonly agent_id: string; /** 成员 Session 的交互请求。 */ readonly request: SessionInteractionRequest }
  | { /** 事件类型。 */ readonly type: "status"; /** 当前群聊轮次。 */ readonly turn_id?: string; /** 当前轮次对应的消息标识。 */ readonly message_id?: string; /** 当前运行阶段。 */ readonly phase: GroupStatusPhase; /** Dispatch 完成后实际接受消息的成员标识。 */ readonly dispatched_member_ids?: readonly string[]; /** 成员运行态快照。 */ readonly members: readonly GroupMemberRuntime[] };
