/** 宿主执行租约在首个 await 前取得，并绑定完整 Turn 结算，不影响历史读取。 */
import type { AgentSessionTurnHandle } from "../types/sdk/AgentSessionTurn.js";

/** 恢复的 Turn 同样经过执行租约，覆盖子工作等待与最终完成写入。 */
export async function run_with_execution_lease<T>(acquire: (() => () => void) | undefined, execute: () => Promise<T>): Promise<T> {
  const release = acquire?.() ?? (() => {});
  try { return await execute(); } finally { release(); }
}

/** 仅由本模块的 acquire 拒绝分支登记；普通构造、复制、JSON 和原型伪造均不可信。 */
const prompt_rejections = new WeakSet<SessionPromptNotAcceptedError>();

/**
 * 本次 prompt 在执行租约获取阶段被拒绝，尚未调用 Session 提交函数。
 * 不证明同 request 的历史未接收，也不承诺租约 hook 自身无副作用。
 * 宿主必须用 is_session_prompt_not_accepted_error 校验来源，不能只检查类名或 code。
 */
export class SessionPromptNotAcceptedError extends Error {
  /** 本地稳定分类；不是可由远端 payload 自报的权限或证明。 */
  readonly code = "session_prompt_not_accepted";
  /** 本次调用未进入 Session 提交函数；不描述历史请求或其他系统的状态。 */
  readonly boundary = "before_submit";
  /** 非敏感固定原因；不携带宿主异常文本、凭据或完整 cause。 */
  readonly reason = "execution_lease_rejected";
  /** 真实 Session 标识，由 Session.prompt 提供。 */
  readonly session_id: string;
  /** 调用者提供的规范化请求键；未提供键时为空，不虚构 canonical 身份。 */
  readonly request_id?: string;

  /** 普通构造不产生可信拒绝；可信性只在实际 acquire 失败分支登记。 */
  constructor(session_id: string, request_id?: string) {
    super("Session prompt rejected before submit: execution lease unavailable");
    this.name = "SessionPromptNotAcceptedError";
    this.session_id = session_id;
    this.request_id = request_id;
    Object.freeze(this);
  }
}

/** 校验本地 SDK 来源；跨进程序列化的对象不能作为未接收证明。 */
export function is_session_prompt_not_accepted_error(error: unknown): error is SessionPromptNotAcceptedError {
  return error instanceof SessionPromptNotAcceptedError && prompt_rejections.has(error);
}

/** 提交失败立即释放；仅 acquire 抛错被标为未调用 submit，其他失败保留原错误。 */
export async function submit_with_execution_lease(acquire: (() => () => void) | undefined, submit: () => Promise<AgentSessionTurnHandle>, session_id: string, request_id?: string): Promise<AgentSessionTurnHandle> {
  let release: () => void;
  try { release = acquire?.() ?? (() => {}); }
  catch {
    const error = new SessionPromptNotAcceptedError(session_id, request_id?.trim() || undefined);
    prompt_rejections.add(error);
    throw error;
  }
  try {
    const handle = await submit();
    void handle.finished.then(release, release);
    return handle;
  } catch (error) { release(); throw error; }
}
