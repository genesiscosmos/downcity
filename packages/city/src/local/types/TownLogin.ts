/** Desktop 登录事务的本机回调资源与宿主依赖契约。 */
import type { Downtown, UserSessionCredentials } from "@downcity/downtown";

/** 一次 Desktop OAuth 登录独占的回调接收器；字段语义由 Node 宿主契约定义。 */
export type { LoopbackLoginCallback as TownLoginCallback } from "@downcity/downtown/node";
import type { LoopbackLoginCallback as TownLoginCallback } from "@downcity/downtown/node";

/** 登录编排依赖，账户持久化由宿主控制器拥有。 */
export interface TownLoginTransactionDependencies {
  /** 返回当前 epoch 毫秒，用于事务期限验证。 */
  now(): number;
  /** 事务完成、取消或过期时清理外层连接索引。 */
  on_close?(id: string): void;
  /** 为指定 Downtown 创建独立 Downtown，避免共享登录凭据。 */
  create_downtown(downtown_url: string): Downtown;
  /** 校验并保存账户；持久化前必须检查 signal，避免取消后异步登录。 */
  complete_login(downtown_url: string, user_token: string, signal: AbortSignal, credentials: UserSessionCredentials): Promise<void>;
  /** 创建当前事务独占的 loopback 接收器；可由现有测试注入内存资源。 */
  create_callback?(ttl_ms: number): Promise<TownLoginCallback>;
}

/** 宿主进程内存中的登录状态；Renderer 只能读取公开结果。 */
export interface PendingLoginTransaction {
  /** 当前登录使用的独立 Downtown。 */
  downtown: Downtown;
  /** 远端返回的登录事务标识；仅宿主进程内部用于状态查询。 */
  remote_login_id: string;
  /** 规范化后的 Downtown 地址。 */
  downtown_url: string;
  /** 当前事务的绝对有效期。 */
  expires_at: number;
  /** 互斥轮询标记，防止重复交换或持久化。 */
  polling: boolean;
  /** 取消信号覆盖远端请求后的异步账户验证。 */
  abort_controller: AbortController;
  /** 独占本机回调资源；输入型 Provider 不保留监听。 */
  callback?: TownLoginCallback;
  /** 不依赖 Renderer 轮询的过期清理计时器。 */
  expiry_timer?: ReturnType<typeof setTimeout>;
}

/** 启动 Downtown 登录的输入。 */
export interface TownLoginStartInput {
  /** 目标 Downtown 地址。 */
  downtown_url: string;
  /** 登录 Provider 稳定标识。 */
  provider_id: string;
}

/** Desktop 登录流程状态。 */
export type TownLoginStatus = "input_required" | "redirect_required" | "pending" | "done";

/** 启动 Downtown 登录后的结果。 */
export interface TownLoginStartResult {
  /** 当前登录阶段。 */
  status: TownLoginStatus;
  /** 登录事务稳定标识。 */
  login_id: string;
  /** 实际使用的 Provider 标识。 */
  provider_id: string;
  /** 需要由系统浏览器打开的授权地址。 */
  url?: string;
  /** 输入型 Provider 当前步骤字段；Desktop 提交到原事务的 continue 接口。 */
  inputs?: Array<Record<string, unknown>>;
}

/** 一次登录轮询的结果。 */
export interface TownLoginResult {
  /** 登录仍在等待、已经完成或远端明确失败。 */
  status: "pending" | "done" | "error";
  /** 登录事务稳定标识。 */
  login_id: string;
  /** 远端返回的失败原因。 */
  error?: string;
}
