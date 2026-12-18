/** Power 向 City 声明的观察源。目录只投影描述，运行句柄和发布通道由宿主绑定。 */
import type { PowerJsonObject } from "./Json.js";

/** 领域来源交给 City 的一条事实；来源身份与订阅目标不由事件内容决定。 */
export interface PowerWatchEvent {
  /** 来源内稳定的变更 ID；重复投递使用相同值。 */
  readonly id: string;
  /** 来源报告的实际发生时刻，Unix 毫秒；不可知时省略。 */
  readonly occurred_at?: number;
  /** 可回读的领域资源引用，不携带凭据。 */
  readonly ref?: string;
  /** 允许用于预筛选的事实字段，应符合输出声明。 */
  readonly fields: PowerJsonObject;
}

/** 一次观察的环境，不捕获某个订阅者的 Agent 或 Session。 */
export interface PowerWatchSource {
  /** 宿主核验后的来源参数；不包含响应指令。 */
  readonly input: Readonly<PowerJsonObject>;
  /** 结束该观察时发出的协作停止信号。 */
  readonly abort_signal: AbortSignal;
  /** 等待 City 接收事实，不等待后续响应完成。 */
  emit(event: PowerWatchEvent): Promise<void>;
}

/** 可供发现的观察契约，不暴露 start 函数或私有连接。 */
export interface PowerWatchView {
  /** 当前 Power 内唯一的观察源名称。 */
  readonly name: string;
  /** 面向规则作者的用途说明。 */
  readonly description: string;
  /** 来源参数的 JSON Schema。 */
  readonly input: PowerJsonObject;
  /** 观察事实 fields 的 JSON Schema。 */
  readonly output: PowerJsonObject;
}

/** 观察实现注册于模块，连接归模块，返回的停止操作只撤销当前监听。 */
export interface PowerWatch extends Omit<PowerWatchView, "name"> {
  /** 启动后必须返回可等待的释放函数。 */
  start(source: PowerWatchSource): PowerWatchStop | Promise<PowerWatchStop>;
}

/** 停止一个监听并等待其回调收口。 */
export type PowerWatchStop = () => void | Promise<void>;
/** 以模块内稳定名称登记的观察定义。 */
export type PowerWatches = Readonly<Record<string, PowerWatch>>;
