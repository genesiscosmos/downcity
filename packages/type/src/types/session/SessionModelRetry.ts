/** 同 Turn 原失败 Step 的 Retry 协议；绑定只存在于运行时，不保存尝试历史。 */

/** 已核实的恢复阻塞或失效原因；缺少绑定不能证明进程重启。 */
export type SessionModelRetryReason = "finishing" | "busy" | "pending_interaction" | "new_input" | "configuration_changed" | "attachments_changed" | "checkpoint_changed" | "stopped" | "released" | "unavailable" | "storage_unavailable";

/** 错误的只读恢复状态；描述存在不代表授予执行权限。 */
export interface SessionModelRetry extends SessionModelRetryInput {
  /** 只有 ready 可提交；服务端仍重新校验全部前置条件。 */
  status: "settling" | "ready" | "blocked" | "submitting" | "expired";
  /** 已核实的原因，由宿主翻译为用户文案。 */
  reason?: SessionModelRetryReason;
}

/** 手动重试的最小输入，不接受正文、恢复提示词或历史步骤。 */
export interface SessionModelRetryInput {
  /** 原失败消息身份。 */
  message_id: string;
  /** 当前运行时绑定的错误 Part，阻止失效按钮重复提交。 */
  error_part_id: string;
}

/** 新执行对动作的接收结果。 */
export interface SessionModelRetryResult {
  /** 是否接受继续原 Turn 的失败 Step。 */
  accepted: boolean;
  /** 明确未接收时的原因；传输未知时读取 Session 当前运行状态。 */
  reason?: string;
  /** 本次方法调用的完成快照；不改变先前调用已经返回的结果。 */
  result?: {
    /** 原逻辑 Turn 标识。 */ turn_id: string;
    /** 当前完整回答正文。 */ text: string;
    /** 本次调用是否成功。 */ success: boolean;
    /** 本次失败说明。 */ error?: string;
  };
}
