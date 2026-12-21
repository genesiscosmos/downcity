/** 本地程序的内部提交凭据，仅活到本轮结束；执行端和原始数据不进入历史。 */
import type { SessionProgramContext, SessionProgramInput, SessionProgramResult } from "@downcity/type";

/** 一次已经快照的提交，稳定标记用于内存去重和重启后的请求核对。 */
export interface SessionProgramSubmission {
  /** 包含程序版本和规范化输入摘要，不保存原始业务数据。 */
  readonly binding: NonNullable<import("@downcity/type").SessionMessageMeta["program"]>;
  /** 原始 Session 请求，取消信号仅用于入队前。 */
  readonly input: SessionProgramInput;
  /** 仅由队列在核对原始请求后附加，存在时禁止执行 run。 */
  readonly resume?: import("@/types/session/SessionMessages.js").SessionMessageResume;
  /** 模型接续仍需原提交宿主在场；校验本身不能调用程序。 */
  readonly assert_bound: () => void;
  /** 在已获得执行权的 Turn 中调用；身份不能由输入数据指定。 */
  readonly run: (turn: Pick<SessionProgramContext, "turn_id" | "abort_signal">) => Promise<SessionProgramResult>;
}
