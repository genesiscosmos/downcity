/**
 * 持久收件的操作状态，不代表主体接受责任或语义评价。
 * frozen input 只保存已获权限的共享材料；私有 Work 历史不进入 Case。
 */
export interface CaseDelivery {
  /** 不变收件标识。 */
  delivery_id: string;
  /** 所属 Case。 */
  session_id: string;
  /** 原发布事实。 */
  record_id: string;
  /** 准确接收主体。 */
  participant_id: string;
  /** 接收端代次，不随改绑漂移。 */
  generation: number;
  /** 投递状态；accepted 仅指 canonical 已接收。 */
  status: "pending" | "held" | "sending" | "accepted" | "blocked";
  /** 合并的 direct/reply/observation 命中原因。 */
  reasons: string[];
  /** 此代次固定 Work，binding_pending 时尚无值。 */
  work_id?: string;
  /** 租约 fencing token，每次 claim 递增。 */
  fence: number;
  /** 租约到期时间。 */
  lease_until: number;
  /** 机械尝试次数。 */
  attempts: number;
  /** 最近策略/错误的受控原因码。 */
  reason?: string;
  /** 下次可尝试时间；不影响共享事实 sequence。 */
  next_attempt_at: number;
  /** 已经跨过不确定的调用边界；not_found 不能直接证明未执行。 */
  uncertain: boolean;
  /** 本次输入准备时的 Case 自动活动代次。 */
  case_generation?: number;
  /** 固定共享 input 的完整字节。 */
  query?: string;
  /** 固定 input 摘要。 */
  input_digest?: string;
  /** 稳定 Work 请求键。 */
  request_id?: string;
  /** canonical 真实 Turn。 */
  turn_id?: string;
  /** 完成日志原始终态。 */
  execution_status?: "completed" | "failed" | "stopped" | "interrupted";
  /** 幂等共享完成事实标识。 */
  result_record_id?: string;
}
