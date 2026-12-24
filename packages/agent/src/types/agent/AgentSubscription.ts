/** Agent 持久订阅的公开契约。源码可跨 Agent 复用，版本、授权与执行记录按安装实例隔离。 */
import type { AgentHookView } from "./AgentHook.js";

/** 已保存的订阅快照，不能通过修改返回对象改变实际运行代码。 */
export interface AgentSubscription {
  /** 当前 Agent 内唯一且不可通过更新改名的标识。 */
  readonly name: string;
  /** 来源于已确认源码的用途说明。 */
  readonly description: string;
  /** 保留原始格式的单文件 TypeScript 模块。 */
  readonly source: string;
  /** 安装时绑定的工作区，不能由脚本改写。 */
  readonly workspace_id: string;
  /** 变更前必须提交的快照版本，防止并发覆盖。 */
  readonly version: string;
  /** 暂停期间不接收新的事件。 */
  readonly paused: boolean;
  /** 当前来源的可用性或调度状态。 */
  readonly state: AgentHookView["state"];
  /** 保留的最近运行索引，正文归相应的 Work Session。 */
  readonly runs: AgentHookView["runs"];
}

/** City 为每个 Agent 绑定一个集合。增改均提交源码，不接受函数闭包。 */
export interface AgentSubscriptions {
  /** 列出指定工作区的订阅，省略时列出当前主体的所有订阅。 */
  list(workspace_id?: string): Promise<readonly AgentSubscription[]>;
  /** 按名称读取可编辑版本；不存在时返回 undefined。 */
  get(name: string): Promise<AgentSubscription | undefined>;
  /** 校验来源和处理函数后安装，不覆盖已有订阅。 */
  add(source: string, workspace_id: string): Promise<AgentSubscription>;
  /** 替换同名订阅的源码并保留暂停状态。 */
  update(name: string, source: string, expected_version: string): Promise<AgentSubscription>;
  /** 停止当前监听与在途处理。 */
  pause(name: string, expected_version: string): Promise<AgentSubscription>;
  /** 从当前来源位置恢复，不补做暂停期间的事件。 */
  resume(name: string, expected_version: string): Promise<AgentSubscription>;
  /** 删除订阅和投递索引，保留已创建的工作会话。 */
  remove(name: string, expected_version: string): Promise<void>;
}
