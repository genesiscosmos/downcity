/** Agent 持续规则的可序列化契约。规则只描述来源和响应，宿主负责授权与投递。 */
import type { SessionProgramRef } from "@downcity/type";

/** 一次性时刻固定为带偏移的绝对时间；日历规则使用来源自己的民用时区。 */
export type ClockSource = {
  /** 仅在指定时刻发生一次。 */
  readonly watch: "clock.at";
  /** ISO 8601 字符串，必须包含 Z 或 UTC 偏移量。 */
  readonly at: string;
} | {
  /** 每个本地日历日最多发生一次。 */
  readonly watch: "clock.daily";
  /** 24 小时制的本地时间 HH:mm。 */
  readonly time: string;
  /** IANA 时区名称，不随设备时区变化。 */
  readonly timezone: string;
};

/** 只观察 Messenger 已接收的入站消息；不改变原有会话的回复归属。 */
export interface MessengerSource {
  /** 以 Messenger Inbox 的首次接收记录作为发生项。 */
  readonly watch: "messenger.received";
  /** 指定 Bot 账号的稳定 ID；省略时包含所有已接入账号。 */
  readonly account_id?: string;
}

/** 每个 Agent 内只维护一份权威规则，事件内容不能改变工作归属。 */
export interface AgentHook {
  /** 当前主体内稳定的规则标识。 */
  readonly id: string;
  /** 工作使用的项目，保存和执行时分别核验访问权。 */
  readonly workspace_id: string;
  /** 时间或已接收消息的来源。 */
  readonly on: ClockSource | MessengerSource;
  /** 每日开工后的同日截止轮。与开工轮共用 Work Session，按开工日期归属。 */
  readonly deadline?: {
    /** 开工时区内严格晚于开工的 HH:mm，不跨日。 */
    readonly time: string;
    /** 只根据当期已有材料生成最终正文；需明确缺项处理方式。 */
    readonly action: string;
    /** 仅将截止轮成功返回的正文交给指定目标；省略时仅留在 Session。 */
    readonly messenger?: {
      /** 发送账号的稳定 ID。 */
      readonly account_id: string;
      /** 平台聊天的准确地址，并非本地 Session ID。 */
      readonly chat_id: string;
      /** 可选的平台话题，未提供时发送至聊天本身。 */
      readonly thread_id?: string;
    };
  };
  /** 在创建 Session 前对事实字段逐项精确匹配，所有条件必须同时成立。 */
  readonly filter?: Readonly<Record<string, string | number | boolean>>;
  /** 仅用于文本响应，在同一次模型请求中判断是否需要行动。 */
  readonly attention?: string;
  /** 文本指令或由当前宿主解析的固定版本程序，不能存储函数。 */
  readonly action: string | SessionProgramRef;
  /** 暂停后停止投递，恢复不补做错过的发生项。 */
  readonly paused?: boolean;
}

/** 一次发生项的执行索引；正文与程序输出只在 Work Session 保留。 */
export interface AgentHookRun {
  /** 来源发生项，按时刻、本地日期或入站记录 ID 去重。 */
  readonly occurrence: string;
  /** 双时刻规则的阶段；单时刻规则省略。 */
  readonly phase?: "start" | "deadline";
  /** 截止与开工共享的来源日期身份，包含时区。 */
  readonly issue?: string;
  /** Messenger 已受理的稳定发件记录，仅表示入队。 */
  readonly delivery_id?: string;
  /** 受理这次发生项的规则版本。 */
  readonly version: string;
  /** 来源发生时刻，Unix 毫秒。 */
  readonly occurred_at: number;
  /** 对应 Work Session 的稳定请求身份。 */
  readonly request_id: string;
  /** 创建成功后记录的 Work Session ID。 */
  readonly session_id?: string;
  /** 受理成功后记录的 Turn ID。 */
  readonly turn_id?: string;
  /** pending 已接收；running 已领取；其余状态不会自动重放。 */
  readonly status: "pending" | "running" | "done" | "failed" | "cancelled" | "filtered";
  /** 失败阶段的公开原因，不包含事件原文、模型输入或凭据。 */
  readonly error?: string;
}

/** 只读规则快照。每次修改使用当前版本做条件写入。 */
export interface AgentHookView extends AgentHook {
  /** 当前生效的不可复用版本标识。 */
  readonly version: string;
  /** 来源运行状况；已错过的一次性时刻不会再启动。 */
  readonly state: "watching" | "paused" | "finished" | "missed" | "unavailable";
  /** 最近 32 条已结算记录及待处理发生项，最新在前。 */
  readonly runs: readonly AgentHookRun[];
}

/** 只管理所属 Agent 的持续规则；list 同时等待初始恢复完成。 */
export interface AgentHooks {
  /** 新建时省略版本；修改、暂停和恢复必须提交读取时的版本。 */
  save(rule: AgentHook, expected_version?: string): Promise<AgentHookView>;
  /** 获取规则和最近的投递索引，返回独立快照。 */
  list(): Promise<readonly AgentHookView[]>;
  /** 条件删除规则及投递索引，保留独立的 Work Session。 */
  remove(id: string, expected_version: string): Promise<void>;
}
