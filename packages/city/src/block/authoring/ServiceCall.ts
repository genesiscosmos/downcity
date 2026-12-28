/** 无 Agent 的实例调用。只有类适配器可以绑定可接受此身份的执行函数。 */
import type { BlockActionResult, BlockJsonValue } from '../index.js';

export interface ServiceCall {
  /** 由生命周期管理器闭合的直接上游实例名。 */ readonly caller_block: string;
  /** 上游释放和动作超时共同控制本次调用。 */ readonly abort_signal: AbortSignal;
  /** 后台没有 Session 交互端口。 */ readonly interactions?: never;
  /** 后台不属于任何工具调用。 */ readonly tool_call_id?: never;
  /** 后台不借用任何 Session 身份。 */ readonly session_kind?: never;
}

/** 以实际执行函数为键，替换实现不会继承旧函数的后台授权。 */
export const service_handlers = new WeakMap<object,
  (input: BlockJsonValue, source: ServiceCall) => Promise<BlockActionResult>>();
