/**
 * Session Interaction 通用协议。
 *
 * Interaction 只定义可持久化的生命周期与通用信封；业务类型和 payload
 * 由 Tool、Power、Shell 或宿主应用动态定义，前端可以自由选择渲染方式。
 *
 * Interaction 没有超时：它只能由用户响应，或随所属 Turn/Session 结束而被取消。
 */

import type { JsonValue } from "../json/Json.js";

/** Interaction 当前生命周期状态。 */
export type SessionInteractionStatus =
  | "pending"
  | "resolved"
  | "denied"
  | "cancelled"
  | "failed";

/** Agent 的审批策略；默认 ask，always-allow 仍保留强制用户确认与宿主资源约束。 */
export type AgentApprovalMode = "ask" | "always-allow";

/**
 * 发起 Interaction 的调用来源。
 *
 * Interaction 必然属于一次具体的工具调用：Tool 在等待响应时阻塞，所以不存在
 * “不绑定具体调用”的 Interaction。power 是身份而非调用类别，不属于本维度。
 */
export interface SessionInteractionSource {
  /** 发起交互的调用类别。 */
  type: "tool" | "shell";
  /** 发起交互的 Tool Call 标识。 */
  tool_call_id: string;
  /** 发起交互的工具注册名称。 */
  tool_name?: string;
}

/** Interaction 请求公共字段。 */
export interface SessionInteractionRequest {
  /** 当前 Interaction 的稳定唯一标识。 */
  interaction_id: string;
  /** 当前 Interaction 所属 Turn 标识。 */
  turn_id: string;
  /** 动态业务类型；核心类型使用 question、approval 等，Power 使用命名空间。 */
  type: string;
  /** 当前 Interaction 的执行来源。 */
  source: SessionInteractionSource;
  /** 前端可选展示标题。 */
  title?: string;
  /** 前端可选展示描述。 */
  description?: string;
  /** 业务请求数据，由 type 对应的生产者解释。 */
  payload: JsonValue;
  /** 响应数据的声明式校验结构；不包含可执行 UI 代码。 */
  response_schema?: JsonValue;
  /** 当前 Interaction 创建时间戳，单位为毫秒。 */
  created_at: number;
}

/**
 * 发起一次 Interaction 的语义输入。
 *
 * 关键点（中文）
 * - 调用方只提供语义字段；`interaction_id`、`created_at` 与 `source` 由原语补齐。
 * - `type` 是字符串，核心不解释它，只用于渲染分派与响应一致性校验。
 */
export interface SessionInteractionRequestInput {
  /** 业务类型；核心类型使用 question、approval 等，Power 使用命名空间。 */
  type: string;
  /** 当前 Interaction 所属 Turn 标识。 */
  turn_id: string;
  /** 当前 Interaction 归属的 Tool Call 标识；交互必然属于一次具体调用。 */
  tool_call_id: string;
  /** 发起交互的工具注册名称；仅用于展示。 */
  tool_name?: string;
  /** 发起交互的调用类别；默认 tool。 */
  source_type?: "tool" | "shell";
  /** 前端可选展示标题。 */
  title?: string;
  /** 前端可选展示描述。 */
  description?: string;
  /** 业务请求数据，由 type 对应的生产者解释。 */
  payload: JsonValue;
  /** 响应数据的声明式校验结构；不包含可执行 UI 代码。 */
  response_schema?: JsonValue;
}

/** Approval Interaction 的默认 payload 结构。 */
export interface SessionApprovalPayload {
  /** 当前审批决定对应的操作。 */
  operation: "exec" | "start" | "write" | "tool";
  /** 请求执行的命令或输入文本。 */
  command?: string;
  /** 请求执行时使用的工作目录。 */
  cwd?: string;
  /** 请求高风险操作的明确原因。 */
  reason?: string;
  /** Tool schema 校验通过后的真实调用输入。 */
  validated_input?: JsonValue;
  /** Tool 定义提供的稳定能力说明。 */
  tool_description?: string;
  /** 模型为当前调用给出的可选解释。 */
  model_explanation?: string;
}

/** Question 要求的回答形式。 */
export type SessionInteractionQuestionType =
  | "text"
  | "secret"
  | "single_select"
  | "multi_select";

/** Question 选择项。 */
export interface SessionInteractionOption {
  /** 当前选项在问题内的稳定值。 */
  value: string;
  /** 当前选项向用户展示的标签。 */
  label: string;
  /** 当前选项的可选解释。 */
  description?: string;
}

/**
 * 一条等待用户回答的问题。
 *
 * 字段与 `ask_question` Tool 的输入保持一致，只多一个 Session 生成的 `question_id`：
 * 提问从模型到落库再到渲染是同一个形状，中间不做字段改名。
 */
export interface SessionInteractionQuestion {
  /** 当前问题在 Interaction 内的稳定标识，由 Session 生成。 */
  question_id: string;
  /** 向用户展示的完整问题文本。 */
  question: string;
  /** 当前问题要求的回答形式；secret 的答案只会保存为 Session 引用。 */
  type: SessionInteractionQuestionType;
  /** secret 问题在当前 Session 中使用的稳定变量名。 */
  name?: string;
  /** 单选或多选问题允许选择的候选项。 */
  options?: SessionInteractionOption[];
}

/** Question Interaction 的默认 payload 结构。 */
export interface SessionQuestionPayload {
  /** Interaction 包含的一到多条问题。 */
  questions: SessionInteractionQuestion[];
}

/** Approval Interaction 的用户响应 payload。 */
export interface SessionApprovalResponsePayload {
  /** 用户对审批作出的最终决定。 */
  decision: "approved" | "denied";
  /** 拒绝时的可选原因。 */
  reason?: string;
}

/** 单条 Question 回答。 */
export interface SessionInteractionAnswer {
  /** 当前回答对应的问题标识。 */
  question_id: string;
  /** 文本或选择回答值；多选回答使用字符串数组。 */
  value: string | string[];
}

/** Question Interaction 的用户响应 payload。 */
export interface SessionQuestionResponsePayload {
  /** 按 question_id 关联的完整回答集合。 */
  answers: SessionInteractionAnswer[];
  /** 用户随回答提交的可选补充说明。 */
  note?: string;
}

/** 用户提交一次 Interaction 响应的通用结构。 */
export interface SessionInteractionResponse {
  /** 必须与原请求 type 一致。 */
  type: string;
  /** 用户是否允许当前 Interaction 继续。 */
  outcome: "resolved" | "denied";
  /** 业务响应数据，由 type 对应的生产者解释。 */
  payload: JsonValue;
}

/** 用户提交一次 Interaction 响应的公开输入。 */
export interface RespondSessionInteractionInput {
  /** 需要响应的 pending Interaction 标识。 */
  interaction_id: string;
  /** 与原请求 type 一致的结构化响应。 */
  response: SessionInteractionResponse;
  /** 集合响应携带的原 Turn 身份；在 Session 串行提交链内与 pending 请求校验。 */
  expected_turn_id?: string;
  /** 用户实际看到的原请求 JSON 快照；在 Session 串行提交内精确比较，避免展示后操作变化。 */
  expected_request?: string;
}

/** Interaction 已成功收到用户响应。 */
export interface SessionResolvedInteractionResult {
  /** 终态固定为 resolved。 */
  status: "resolved";
  /** 已完成的 Interaction 标识。 */
  interaction_id: string;
  /** 已持久化的结构化用户响应。 */
  response: SessionInteractionResponse;
}

/** Interaction 被拒绝。 */
export interface SessionDeniedInteractionResult {
  /** 终态固定为 denied。 */
  status: "denied";
  /** 被拒绝的 Interaction 标识。 */
  interaction_id: string;
  /** 可选拒绝原因。 */
  reason?: string;
}

/** Interaction 因 Session 生命周期变化被取消。 */
export interface SessionCancelledInteractionResult {
  /** 终态固定为 cancelled。 */
  status: "cancelled";
  /** 已取消的 Interaction 标识。 */
  interaction_id: string;
  /** Interaction 被取消的稳定原因。 */
  reason: "turn_stopped" | "session_disposed" | "runtime_interrupted";
}

/** Interaction 执行失败。 */
export interface SessionFailedInteractionResult {
  /** 终态固定为 failed。 */
  status: "failed";
  /** 执行失败的 Interaction 标识。 */
  interaction_id: string;
  /** 稳定失败说明。 */
  error: string;
}

/** Interaction 等待方最终收到的领域结果。 */
export type SessionInteractionResult =
  | SessionResolvedInteractionResult
  | SessionDeniedInteractionResult
  | SessionCancelledInteractionResult
  | SessionFailedInteractionResult;

/** 执行方等待一次 Interaction 的运行时句柄。 */
export interface SessionInteractionHandle {
  /** 已成功持久化并等待响应的 Interaction 标识。 */
  interaction_id: string;
  /** Interaction 进入终态后兑现的领域结果。 */
  result: Promise<SessionInteractionResult>;
}

/** 关闭 pending Interaction 的输入；终态固定为 cancelled。 */
export interface SessionInteractionCloseInput {
  /** Interaction 被取消的稳定生命周期原因。 */
  reason: "turn_stopped" | "session_disposed" | "runtime_interrupted";
}

/**
 * 一次审批的领域结果。
 *
 * 关键点（中文）
 * - `auto_approved` 区分「用户批准」与「审批模式放行」，两者结果上都是放行。
 */
export interface SessionApprovalDecision {
  /** 是否放行。 */
  readonly approved: boolean;
  /** 是否为审批模式自动放行，而非用户决定。 */
  readonly auto_approved: boolean;
  /** 用户参与时对应的 Interaction 标识；自动放行时为空。 */
  readonly approval_id?: string;
}

/** 请求一次审批所需的语义输入。 */
export interface SessionApprovalRequestInput {
  /** 强制本次由用户决定，不能由 always-allow 模式自动放行；只由可信宿主设置。 */
  readonly require_user?: boolean;
  /** 当前审批所属 Turn 标识。 */
  readonly turn_id: string;
  /** 当前审批归属的 Tool Call 标识。 */
  readonly tool_call_id: string;
  /** 发起审批的调用名称；仅用于展示。 */
  readonly tool_name?: string;
  /** 审批来源类别，决定 payload 形状与前端呈现。 */
  readonly source_type?: "tool" | "shell";
  /** 前端可选展示标题。 */
  readonly title?: string;
  /** 前端可选展示描述。 */
  readonly description?: string;
  /** 审批业务数据。 */
  readonly payload: SessionApprovalPayload;
}

/**
 * 审批专用入口。
 *
 * 关键点（中文）
 * - 审批模式（ask / always-allow）在实现里生效，调用方不自己读模式。
 * - Shell 与普通工具动作共用它，差异只在 payload。
 */
export interface SessionApprovalPort {
  /** 请求一次审批，并返回领域决定。 */
  request(input: SessionApprovalRequestInput): Promise<SessionApprovalDecision>;
}

/**
 * 执行面请求用户异步参与的最小端口。
 *
 * 关键点（中文）
 * - `request` 是唯一原语：调用方提供语义输入，信封字段由实现补齐。
 * - `approval` 是审批专用入口；审批比提问多一层模式判断与决定解释。
 * - 原语不认识业务类型：payload 的解释属于它的生产者。
 */
/** 逐流维护缓冲的私密输出遮罩器；同一实例不能跨进程输出流复用。 */
export interface SessionSecretStreamRedactor {
  /** 输入原始文本块，只返回已确认不含跨块私密值的文本。 */
  write(chunk: string): string;
  /** 结束输出流并返回剩余已遮罩文本；重复调用返回空字符串。 */
  end(): string;
}

export interface SessionInteractionPort {
  /** 创建并持久化一次 Interaction，返回等待终态结果的句柄。 */
  request(
    input: SessionInteractionRequestInput,
  ): Promise<SessionInteractionHandle>;
  /** 审批专用入口；未提供时审批不可用。 */
  readonly approval?: SessionApprovalPort;
  /** 在当前 Session 中解析工具输入里的 `${secrets.name}` 引用。 */
  resolve_secret_references(input: JsonValue): JsonValue;
  /** 在结果、日志和异常发布前遮罩当前 Session 已知的私密值。 */
  redact_secret_values(value: unknown): unknown;
  /** 创建独立输出流遮罩器，识别跨文本块的私密值并跟进新提交的值。 */
  create_secret_stream_redactor(): SessionSecretStreamRedactor;
}

/** 控制面结束 Turn 时使用的 Interaction 生命周期端口。 */
export interface SessionInteractionLifecycle {
  /** 取消当前 Session 中全部 pending Interaction。 */
  cancel_all(
    reason: "turn_stopped" | "session_disposed" | "runtime_interrupted",
  ): Promise<void>;
}

/** 默认审批响应 schema，供前端生成自由实现的控件。 */
export const SESSION_APPROVAL_RESPONSE_SCHEMA: JsonValue = {
  type: "object",
  required: ["decision"],
  properties: {
    decision: { type: "string", enum: ["approved", "denied"] },
  },
};
