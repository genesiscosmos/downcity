/** Chat runtime 的可移植状态和宿主回调协议。 */
import type { DowncityChatApprovalMode, DowncityChatMessage, DowncityChatModelOption, DowncityChatStatus, DowncityChatSubmitInput, DowncityChatSubmitMode } from "./chat";

/** 已排队但尚未交给 Agent 执行的输入。 */
export interface DowncityChatQueuedInput {
  /** 队列项稳定标识。 */ id: string;
  /** 队列项正文。 */ text: string;
  /** 完整提交内容，保留有序引用、附件和原始编辑文档；只存于当前 runtime。 */ input: DowncityChatSubmitInput;
  /** 已开始提交的队列项；提交期间锁定编辑和移动。 */ sending: boolean;
}

/** Runtime 初始化和宿主能力。 */
export interface DowncityChatRuntimeOptions {
  /** 当前输入所属的 Session；用于切换时隔离 ChatPanel 编辑实例。 */ session_id?: string;
  /** 重试当前仍有效的模型错误。 */ retry_message?: (message_id: string) => Promise<void>;
  /** 初始 Session JSONL。 */ initial_jsonl?: string;
  /** 初始规范化消息。 */ initial_messages?: DowncityChatMessage[];
  /** 默认模型列表。 */ model_options?: DowncityChatModelOption[];
  /** 当前模型。 */ model_id?: string;
  /** 当前 approval 模式。 */ approval_mode?: DowncityChatApprovalMode;
  /** 将用户输入提交到宿主 Session。 */ submit_message?: (input: DowncityChatSubmitInput, mode: DowncityChatSubmitMode) => void | Promise<void>;
  /** 请求宿主停止当前 turn。 */ stop_generation?: () => void | Promise<void>;
  /** 将 approval/question 响应写回 Session。 */ respond_interaction?: (interaction_id: string, response: unknown) => void | Promise<void>;
}

/** Runtime 的只读快照。 */
export interface DowncityChatRuntimeSnapshot {
  /** 当前输入所属的 Session，受控宿主也可用 thread.id 指定。 */ session_id?: string;
  /** 当前连接或操作错误；不会写入 canonical 消息。 */ error?: string;
  /** 当前进程可重试消息，历史错误不提供此能力。 */ retry_message_id?: string;
  /** Session 权威运行态；存在表示已完成至少一次状态核对。 */ session_runtime?: import("@downcity/type").SessionRuntimeSnapshot;
  /** 当前消息。 */ messages: DowncityChatMessage[];
  /** 当前运行状态。 */ status: DowncityChatStatus;
  /** 模型列表。 */ model_options: DowncityChatModelOption[];
  /** 当前模型。 */ model_id: string;
  /** approval 模式。 */ approval_mode: DowncityChatApprovalMode;
  /** 当前等待执行的输入队列。 */ queued_inputs: DowncityChatQueuedInput[];
  /** 暂停后不自动调度；显式发送仍可立即执行。 */ queue_paused: boolean;
  /** 正在编辑的条目标识；编辑期间阻止自动调度并锁定队列动作。 */ editing_queue_id?: string;
}

/** Runtime 状态订阅回调。 */
export type DowncityChatRuntimeListener = (snapshot: DowncityChatRuntimeSnapshot) => void;
