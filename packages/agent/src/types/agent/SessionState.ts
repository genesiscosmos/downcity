/**
 * Session 状态读取协议。
 *
 * 职责说明（中文）
 * - Session 的持久化配置与当前运行时实例都可以通过一个带泛型的 `get(key)` 读取。
 * - 两类值明确分开：
 *   1. 持久化字段：可序列化，随 Session 落盘，跨进程恢复后仍可读（如 `workspace_id`、`title`）。
 *   2. 运行时实例：只存在于当前进程，由宿主在创建或打开 Session 时注入（如 `workspace`、`model`）。
 *
 * 关键点（中文）
 * - 不提供 `get_workspace()` 这类专用方法：新增状态只需扩展这里的键，不需要新增 API。
 * - 键名即语义，`workspace_id` 是持久化标识，`workspace` 是运行时实例，两者不可互相推导。
 */

import type { ModelClient, WorkspaceRuntime } from "@downcity/type";

/** Session 的局部更新，省略的字段保持不变。 */
export interface AgentSessionSettings {
  /** 只修改一个用途，与 model / models 整体设置互斥；聊天支持指定绑定和恢复继承。 */
  model_change?: import("@downcity/type").ModelChange;
  /** 整体替换非聊天用途的覆盖；缺省用途继承 Agent，null 关闭，空对象全部恢复继承。 */
  models?: Omit<import("@downcity/type").ModelSetConfig, "chat"> & { /** 聊天只通过 model 选择并绑定。 */ chat?: never };
  /** 独立选择聊天模型或通过 @agent 跟随默认模型。 */
  model?: import("@downcity/type").ModelConfig;
  /** 会话的独立窗口策略，auto 跳过上级限制。传 null 恢复继承。 */
  context_window?: import("@downcity/type").ContextWindowPolicy | null;
}

/**
 * `session.get(key)` 支持的键到值类型的映射。
 *
 * 两类值明确分开：
 * 1. 持久化字段：可序列化，随 Session 落盘，跨进程恢复后仍可读。
 * 2. 运行时实例：只存在于当前进程，由宿主在创建或打开 Session 时注入。
 */
export interface AgentSessionStateValues {
  /** 当前 Session 正在使用的 Workspace 实例；未装配执行资源时为 undefined。 */
  workspace: WorkspaceRuntime | undefined;

  /** 当前 Session 持久化的 Workspace 标识；创建时无归属才为 undefined。 */
  workspace_id: string | undefined;

  /** 本地非聊天用途覆盖的副本，不展开继承，供可信宿主修改后整体提交。 */
  models_config: NonNullable<AgentSessionSettings["models"]>;

  /** 当前 Session 的聊天配置副本，默认跟随 Agent。 */
  model_config: import("@downcity/type").ModelConfig;

  /** 下一轮生效的模型投影；不表示活动 Turn 正在使用的模型，执行事实应读取消息。 */
  model: ModelClient | undefined;

  /** 当前模型的轻量可读标签。 */
  model_label: string | undefined;

  /** 会话独立配置的窗口策略，继承时为 undefined。 */
  context_window: import("@downcity/type").ContextWindowPolicy | undefined;

  /** 当前模型声明的上下文窗口长度，单位为 token。 */
  model_context_window: number | undefined;

  /** 当前 Session 的用户可见标题；未生成时为空。 */
  title: string | undefined;

  /** 当前 Session 的参考时区，IANA 名称。 */
  timezone: string;

  /** 当前 Session 首次创建时间戳（ms）。 */
  created_at: number;

  /** 当前 Session 最近一次更新时间戳（ms）；尚未写入时为 undefined。 */
  updated_at: number | undefined;
}

/** `session.get(key)` 支持的键。 */
export type AgentSessionStateKey = keyof AgentSessionStateValues;

/**
 * 远程 Session 可读取的键：只包括可序列化的持久化字段。
 *
 * 关键点（中文）：只包括能从远程详情快照直接得到的可序列化字段；进程内实例
 * （`workspace`、`model`）不在其中。
 */
export type RemoteSessionStateKey = Exclude<
  AgentSessionStateKey,
  "workspace" | "model" | "model_config" | "models_config" | "model_context_window" | "context_window"
>;

/** 远程 `session.get(key)` 支持的值。 */
export type RemoteSessionStateValues = Pick<
  AgentSessionStateValues,
  RemoteSessionStateKey
>;
