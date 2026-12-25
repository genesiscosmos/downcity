/**
 * Session Turn 执行结果与输入类型。
 *
 * 关键点（中文）
 * - `SessionTurnExecutionInput` 表示上层 Turn 执行入口输入。
 * - `SessionStepExecutionInput` 表示执行器收到的、已装配完成的一步输入。
 * - 输出只返回执行结果；Assistant Message 通过显式输出端口写入唯一事实源。
 */

import type {
  ModelClient,
  ModelMessage,
} from "@downcity/type";
import type { BoundAgentTool } from "@/types/tool/BoundAgentTool.js";
import type { SessionSystemMessage } from "@downcity/type";
import type { SessionTurnContext } from "@/types/turn/SessionTurnContext.js";

/**
 * Session 执行结果。
 */
export interface SessionTurnExecutionResult {
  /**
   * 本轮执行是否成功。
   */
  success: boolean;

  /** 本轮最终用户可见文本，不承载 Assistant Message 快照。 */
  text: string;

  /**
   * 失败时的错误信息（成功时为空）。
   */
  error?: string;

  /** 仅本次执行内保留的原始异常，不序列化进 Turn 结果或业务消息。 */
  failure?: unknown;

  /**
   * 失败时的稳定错误码；缺省时由 Session 层回退为通用 Turn 失败码。
   *
   * 关键点（中文）
   * - 只用于让上层写入 canonical Error Part 时保留领域语义，不参与执行分支判断。
   * - 成功时为空。
   */
  error_code?: string;

  /**
   * 本轮结束后是否需要把已完成的 canonical 历史持久化压缩。
   *
   * 关键点（中文）
   * - 实际用量或最终输入估算达到压力阈值时标记。
   * - 若仍有后续 Step，先在步骤间处理；只把尚未消费的压力交给轮末维护。
   */
  compact_required?: boolean;
  /** 同一 Turn 在执行器返回后又收到输入时，延续已处理的高压状态，避免重复摘要。 */
  compact_handled?: boolean;
}

/**
 * Session Turn 执行入口输入。
 */
export interface SessionTurnExecutionInput {
  /**
   * 本轮唯一的显式 Turn 上下文。
   *
   * 关键点（中文）
   * - 这里承载标准模型事件输出、Step 合并与取消信号等跨组件运行期数据。
   * - Context 由 Turn 生命周期所有者创建并在 Turn 收口后释放。
   */
  turn_context: SessionTurnContext;
}

/**
 * Executor 通过 Composer 装配后的中间运行态。
 */
export interface SessionStepExecutionInput {
  /** 派生历史的代次，仅用于请求观测，不发送给 Provider。 */
  context_diagnostics?: import("./SessionComposer.js").SessionContextDiagnostics;
  /** 当前 Turn 绑定的原生围栏发布器；校验失败时保留原文。 */
  resolve_iui?: (markdown: string) => Promise<import("@downcity/type").SessionViewContent | undefined>;
  /** Retry 首步沿用原 Step 身份，后续步骤正常生成。 */
  retry_step_id?: string;
  /** 当前 Step 使用的模型实例。 */
  model: ModelClient;

  /**
   * 当前轮 system messages。
   */
  system: SessionSystemMessage[];

  /** 当前轮标准模型消息历史。 */
  messages: ModelMessage[];

  /**
   * 当前轮可用工具集合；上下文已在包装层绑定。
   */
  tools: Record<string, BoundAgentTool>;

  /** 工具循环撞顶后的无工具收尾步骤；重试仍保持这一执行约束。 */
  finalization?: boolean;

  /** 人工重试使用的完整请求；不重新生成 system、messages 或参数。 */
  call?: import("@downcity/type").ModelCall;

  /** 新执行首步发送前校验原输入代次；不传递给再次失败后的静态绑定。 */
  validate_replay?: () => Promise<void>;

  /** 只持有未绑定工具及值快照，为新的 Turn 创建执行绑定。 */
  rebind_retry?: (context: SessionTurnContext) => Promise<SessionStepExecutionInput>;

  /** 校验当前配置仍与该步骤绑定一致；只校验静态语义，不重装动态上下文。 */
  validate_retry?: () => Promise<void>;

  /** 已通过预检的普通请求输入预算；响应回来后继续使用同一分母，未知或重放时可省略。 */
  input_budget?: number;

  /** 最终通过预检的估算输入占有效上下文窗口的比例；仅用于诊断。 */
  estimated_window_ratio?: number;

  /** 最终通过预检的估算输入占有效输入预算的比例；预算未知时省略。 */
  estimated_input_budget_ratio?: number;

  /** 本次普通请求的有效上下文窗口，包含会话设置的限制。 */
  context_window?: number;

}

