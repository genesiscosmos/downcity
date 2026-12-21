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
  /** 有序来源的持久位置。接收者将它与发生项一起提交，不能以时间戳代替。 */
  readonly cursor?: number;
  /** 允许用于预筛选的事实字段，应符合输出声明。 */
  readonly fields: PowerJsonObject;
}

/** 一次观察的环境，不捕获某个订阅者的 Agent 或 Session。 */
export interface PowerWatchSource {
  /** 宿主核验后的来源参数；不包含响应指令。 */
  readonly input: Readonly<PowerJsonObject>;
  /** 结束该观察时发出的协作停止信号。 */
  readonly abort_signal: AbortSignal;
  /** 从此位置之后读取。仅支持可恢复的有序来源，未指定时从当前末尾开始。 */
  readonly after?: number;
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

/** 可恢复的来源只保留一份原始记录。查询是本地同步快照，不跨网络或启动任务。 */
export interface PowerWatchJournal {
  /** 当前最后一个已确认位置；新规则以此为起点。 */
  position(): number;
  /** 通过不可复用的来源 ID 重建已经接受的事实；记录丢失时返回空。 */
  read(id: string): PowerWatchEvent | undefined;
}

/** 观察实现注册于模块，连接归模块，返回的停止操作只撤销当前监听。 */
export interface PowerWatch extends Omit<PowerWatchView, "name"> {
  /** 可选的持久日志。规则保存位置和 ID，无需复制消息正文。 */
  readonly journal?: PowerWatchJournal;
  /** 接收和日志回查时复核来源筛选条件；不得执行副作用。 */
  matches?(input: Readonly<PowerJsonObject>, event: PowerWatchEvent): boolean;
  /** 启动后必须返回可等待的释放函数。 */
  start(source: PowerWatchSource): PowerWatchStop | Promise<PowerWatchStop>;
}

/** 停止一个监听并等待其回调收口。 */
export type PowerWatchStop = () => void | Promise<void>;
/** 以模块内稳定名称登记的观察定义。 */
export type PowerWatches = Readonly<Record<string, PowerWatch>>;
