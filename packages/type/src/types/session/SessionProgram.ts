/**
 * 本地 Session 程序协议。输入只携带不可变引用和 JSON 数据，执行端由可信宿主装配。
 * 此协议不提供动态求值、远程提交、Session 控制权或隐式模型权限。
 */
import type { JsonValue } from "../json/Json.js";

/** 同一程序的版本必须对应唯一实现；修改内容时必须更换版本。 */
export interface SessionProgramRef {
  /** 宿主目录中稳定的程序标识，不解析为文件路径。 */
  readonly id: string;
  /** 精确版本或内容摘要；运行时不得回退到最新版。 */
  readonly version: string;
}

/** 一次程序请求。Agent、Session 和 Workspace 身份由当前执行环境提供。 */
export interface SessionProgramInput {
  /** Session 内的幂等身份，重复提交必须使用相同程序、版本及数据。 */
  readonly request_id: string;
  /** 由宿主校验和解析的有效版本。 */
  readonly program_ref: SessionProgramRef;
  /** 本次执行的业务数据，仅显式交接的数据可进入模型输入。 */
  readonly data: JsonValue;
  /** 仅在输入受理前有效；受理后调用 Session.stop 停止。 */
  readonly abort_signal?: AbortSignal;
}

/** 宿主收到的真实运行身份；只对当前 Turn 有效。 */
export interface SessionProgramContext {
  /** 当前执行主体，由 Session 持有者提供。 */
  readonly agent_id: string;
  /** 当前 Session 的实际工作区；无项目时省略。 */
  readonly workspace_id?: string;
  /** 当前本地工作 Session 的永久标识。 */
  readonly session_id: string;
  /** 承载程序以及可能的模型交接的同一轮标识。 */
  readonly turn_id: string;
  /** 当前 Turn 的协作停止信号，必须传递给可取消的 I/O。 */
  readonly abort_signal: AbortSignal;
}

/** 程序只能直接完成或交接一次给本轮模型，不允许提交下一轮执行。 */
export type SessionProgramResult = {
  /** 已完成本次程序执行，不再启动模型。 */
  readonly kind: "done";
  /** 确定性结果；作为 JSON 文本提交到已有 Turn 结果日志。 */
  readonly value: JsonValue;
} | {
  /** 显式结束程序并请求在同一 Turn 中继续推理。 */
  readonly kind: "ask";
  /** 程序提供的处理指令，不能替代权限校验。 */
  readonly instruction: string;
  /** 需要交给模型的候选数据，不自动暴露原始程序输入。 */
  readonly data: JsonValue;
};

/** 受信宿主端口。按真实调用身份校验程序归属、授权和版本，不能从请求加载代码。 */
export type SessionProgramExecutor = (
  input: Omit<SessionProgramInput, "abort_signal">,
  context: SessionProgramContext,
) => Promise<SessionProgramResult>;
