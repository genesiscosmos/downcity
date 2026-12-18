/** City 时钟的内部事实接收端，只确认保存，不等待 Work Session。 */
import type { PowerWatchEvent } from "../../power/index.js";

/** 发生时刻必须由 City 的时间来源生成。 */
export interface ClockEvent extends PowerWatchEvent {
  /** 调度器计划触发的 Unix 毫秒，不使用消费完成时间代替。 */
  readonly occurred_at: number;
}

/** 每条规则独立确认保存。 */
export type ClockReceiver = (event: ClockEvent) => Promise<void>;

/** 每日时钟的日历设置。 */
export interface DailyOptions {
  /** 日历日期与时间都按此 IANA 时区解释。 */
  readonly timezone: string;
}
