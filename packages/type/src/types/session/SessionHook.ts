/**
 * Session 检查点值协议。
 *
 * Agent 定义检查点，扩展能力在检查点上贡献内容。这里只描述「检查点看到什么值」，
 * 不描述处理器如何注册或调度：处理器是普通函数，由编译产物直接提供给 Agent。
 */

import type { SessionMessage } from "./SessionMessage.js";
import type { SessionSystemBlock } from "./SessionSystem.js";

/** 宿主 Hook 在当前 Turn 提供的低权限 User 参考内容。 */
export interface SessionHookContextBlock {
  /** 产生当前内容块的 Block 稳定名称。 */
  source_block: string;
  /** Block 内稳定且非空的内容块名称。 */
  name: string;
  /** 注入 User 模型副本参考区的完整文本。 */
  content: string;
  /** 当前动态内容的信任等级；当前固定为历史参考数据。 */
  trust_level: "reference";
  /** 支撑当前内容的可选稳定逻辑引用。 */
  citations?: string[];
  /** 当前内容块的可选来源版本，用于审计和恢复。 */
  version?: string;
  /** 请求前必须完整替换的同 Block system 块；只更新当前 Turn 基线，不重复注入参考区，不能修改其他来源。 */
  checkpoint_block?: SessionSystemBlock;
}

/** 当前 Turn 中一条 canonical User Message 的只读文本投影。 */
export interface SessionHookUserMessage {
  /** canonical User Message 的稳定标识。 */
  message_id: string;
  /** 从 canonical 文本 Part 中提取的原始用户文本。 */
  text: string;
}

/** `session.system_context` pipeline 的值。 */
export interface SessionSystemContextHookValue {
  /** 当前 Session 的稳定标识。 */
  session_id: string;
  /** 当前 Turn 的稳定标识；非 Turn system 查询时省略。 */
  turn_id?: string;
  /** Pipeline 当前累计的 Session system blocks。 */
  blocks: SessionSystemBlock[];
}

/** `session.turn_context` pipeline 的值；每个 Step 请求前调用，重试复用原输入。 */
export interface SessionTurnContextHookValue {
  /** 当前 Turn 的实际 system 基线；保留块名称与正文供扩展核对版本，更正需通过同源 checkpoint_block 提交。 */
  readonly system_blocks?: readonly Readonly<SessionSystemBlock>[];
  /** 当前 Session 的稳定标识。 */
  session_id: string;
  /** 当前 Turn 的稳定标识。 */
  turn_id: string;
  /** 当前 Turn 已提交的 canonical User Message 文本投影。 */
  user_messages: SessionHookUserMessage[];
  /** Pipeline 当前累计的低权限动态内容块。 */
  blocks: SessionHookContextBlock[];
}

/** `session.execution_state` 的临时活动投影；模型故障、用户交互和子工作等待时为 idle。 */
export interface SessionExecutionStateHookValue {
  /** 正在执行或暂停执行的 Session 稳定标识。 */
  session_id: string;
  /** 当前模型与工具执行所属的 Turn 稳定标识。 */
  turn_id: string;
  /** running 表示原 Turn 自主推进；idle 只暂停 typing 等副作用，不代表 Turn 已完成。 */
  state: "running" | "idle";
}

/** 一个 canonical Turn 完成后的稳定状态。 */
export type SessionCommittedTurnStatus = "completed" | "failed" | "stopped";

/** `session.turn_committed` effect 的值。 */
export interface SessionTurnCommittedHookValue {
  /** 稳定完成事件标识；回调重试使用同一值，处理器须以它幂等消费。 */
  completion_id: string;
  /** 本轮最终结果；回调失败不会改变此执行结果。 */
  result: {
    /** 执行器收口后的最终文本。 */
    text: string;
    /** 本轮模型执行是否成功；停止时为 false。 */
    success: boolean;
    /** 失败或停止的说明；成功时省略。 */
    error?: string;
  };
  /** 当前 Session 的稳定标识。 */
  session_id: string;
  /** 当前 Turn 的稳定标识。 */
  turn_id: string;
  /** 权威结果写前提交时的结束时间（ms）；历史无时间记录可省略，重放不能改用当前时间。 */
  finished_at?: number;
  /** 当前 Turn 的最终提交状态。 */
  status: SessionCommittedTurnStatus;
  /** 当前 Turn 已经持久化完成的 canonical Message 快照。 */
  messages: SessionMessage[];
}
