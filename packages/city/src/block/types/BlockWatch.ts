/** Block 向 City 声明的观察源。目录只投影描述，运行句柄和发布通道由宿主绑定。 */
import type { BlockJsonObject } from "./Json.js";

/** 领域来源交给 City 的一条事实；来源身份与订阅目标不由事件内容决定。 */
export interface BlockWatchEvent {
  /** 来源内稳定的变更 ID；重复投递使用相同值。 */
  readonly id: string;
  /** 来源报告的实际发生时刻，Unix 毫秒；不可知时省略。 */
  readonly occurred_at?: number;
  /** 可回读的领域资源引用，不携带凭据。 */
  readonly ref?: string;
  /** 有序来源的持久位置。接收者将它与发生项一起提交，不能以时间戳代替。 */
  readonly cursor?: number;
  /** 无本地日志时的外部读取位置，和本次事件原子保存。只放非敏感标识。 */
  readonly checkpoint?: string;
  /** 允许用于预筛选的事实字段，应符合输出声明。 */
  readonly fields: BlockJsonObject;
}

/** 一次观察的环境，不捕获某个订阅者的 Agent 或 Session。 */
export interface BlockWatchSource {
  /** 宿主核验后的来源参数；不包含响应指令。 */
  readonly input: Readonly<BlockJsonObject>;
  /** 结束该观察时发出的协作停止信号。 */
  readonly abort_signal: AbortSignal;
  /** 从此位置之后读取。仅支持可恢复的有序来源，未指定时从当前末尾开始。 */
  readonly after?: number;
  /** 仅供宿主按已有授权核验订阅归属；Worker 不获得 Agent 或 Workspace 实例。 */
  belongs_to?(agent_id: string, workspace_id: string): boolean;
  /** 当前订阅上次成功消费的外部读取位置，新增、替换和恢复时为空。 */
  readonly checkpoint?: string;
  /** 没有事件时提交初始位置或跳过空区间；不创建工作会话。 */
  save_checkpoint?(position: string): Promise<void>;
  /** 等待 City 接收事实，不等待后续响应完成。 */
  emit(event: BlockWatchEvent): Promise<void>;
}

/** 可供发现的观察契约，不暴露 start 函数或私有连接。 */
export interface BlockWatchView {
  /** 当前 Block 内唯一的观察源名称。 */
  readonly name: string;
  /** 面向规则作者的用途说明。 */
  readonly description: string;
  /** 来源参数的 JSON Schema。 */
  readonly input: BlockJsonObject;
  /** 观察事实 fields 的 JSON Schema。 */
  readonly output: BlockJsonObject;
}

/** 可恢复的来源只保留一份原始记录。查询是本地同步快照，不跨网络或启动任务。 */
export interface BlockWatchJournal {
  /** 当前最后一个已确认位置；新规则以此为起点。 */
  position(): number;
  /** 通过不可复用的来源 ID 重建已经接受的事实；记录丢失时返回空。 */
  read(id: string): BlockWatchEvent | undefined;
}

/** 观察实现注册于模块，连接归模块，返回的停止操作只撤销当前监听。 */
export interface BlockWatch extends Omit<BlockWatchView, "name"> {
  /** 可选的持久日志。规则保存位置和 ID，无需复制消息正文。 */
  readonly journal?: BlockWatchJournal;
  /** 接收和日志回查时复核来源筛选条件；不得执行副作用。 */
  matches?(input: Readonly<BlockJsonObject>, event: BlockWatchEvent): boolean;
  /** 启动后必须返回可等待的释放函数。 */
  start(source: BlockWatchSource): BlockWatchStop | Promise<BlockWatchStop>;
}

/** 停止一个监听并等待其回调收口。 */
export type BlockWatchStop = () => void | Promise<void>;
/** 以模块内稳定名称登记的观察定义。 */
export type BlockEvents = Readonly<Record<string, BlockWatch>>;
