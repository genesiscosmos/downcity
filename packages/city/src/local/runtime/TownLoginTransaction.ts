/**
 * Desktop Downtown 登录事务。
 *
 * 该模块只维护短期登录流程和并发约束；账户校验、持久化与激活由
 * TownLogins 负责。
 */

import { randomUUID } from "node:crypto";
import type { Downtown, DowntownAccountLoginResult, UserSessionCredentials } from "@downcity/downtown";
import type {
  TownLoginResult,
  TownLoginStartInput,
  TownLoginStartResult,
} from "../types/TownLogin.js";

import { create_loopback_login_callback } from "@downcity/downtown/node";
import type { TownLoginCallback, TownLoginTransactionDependencies, PendingLoginTransaction } from "../types/TownLogin.js";

export type { TownLoginTransactionDependencies } from "../types/TownLogin.js";

const default_transaction_ttl_ms = 3 * 60_000;
const max_login_transactions = 32;

/** 管理有界、可取消且一次性消费结果的 Downtown 登录事务。 */
export class TownLoginTransaction {
  private readonly transactions = new Map<string, PendingLoginTransaction>();
  private readonly dependencies: TownLoginTransactionDependencies;
  private readonly transaction_ttl_ms: number;
  /** 尚未取得远端 login_id 的启动资源也受窗口生命周期约束。 */
  private readonly starting = new Set<AbortController>();
  /** 启动阶段也持有独立客户端，取消时立即终止远端请求。 */
  private readonly starting_clients = new Map<AbortController, Downtown>();
  private readonly starting_callbacks = new Map<AbortController, TownLoginCallback>();

  constructor(
    dependencies: TownLoginTransactionDependencies,
    transaction_ttl_ms = default_transaction_ttl_ms,
  ) {
    this.dependencies = dependencies;
    this.transaction_ttl_ms = transaction_ttl_ms;
  }

  /** 启动一个 Provider 登录流程。 */
  async start(input: TownLoginStartInput): Promise<TownLoginStartResult> {
    this.remove_expired();
    if (this.transactions.size + this.starting.size >= max_login_transactions) throw new Error("登录请求过多，请稍后重试");
    const transaction_id = randomUUID();
    const provider_id = read_required_string(input.provider_id, "登录 Provider");
    const downtown_url = normalize_downtown_url(input.downtown_url);
    const downtown = this.dependencies.create_downtown(downtown_url);
    const abort_controller = new AbortController();
    const expires_at = this.dependencies.now() + this.transaction_ttl_ms;
    this.starting.add(abort_controller);
    this.starting_clients.set(abort_controller, downtown);
    let callback: TownLoginCallback | undefined;
    let retained = false;
    try {
      if (provider_id !== "email" && provider_id !== "local") {
        callback = await (this.dependencies.create_callback ?? create_loopback_login_callback)(this.transaction_ttl_ms);
        if (abort_controller.signal.aborted) throw new Error("登录请求已取消");
        this.starting_callbacks.set(abort_controller, callback);
      }
      const result = await downtown.user.account.login_start({
        provider: provider_id, client_type: "desktop",
        ...(callback ? { redirect_uri: callback.redirect_uri, state: callback.state,
          code_challenge: callback.code_challenge, code_challenge_method: "S256" } : {}),
      });
      if (abort_controller.signal.aborted || expires_at <= this.dependencies.now()) throw new Error("登录请求已失效");
      throw_remote_error(result);
      if (result.status === "done") {
        await this.complete_result(downtown_url, downtown, result, abort_controller.signal);
        return { ...to_start_result(result), login_id: transaction_id };
      }
      if (result.status !== "redirect_required") { callback?.close(); callback = undefined; }
      else if (!callback) throw new Error("Desktop 登录缺少本机回调");
      const transaction: PendingLoginTransaction = { downtown, downtown_url, remote_login_id: result.login_id, expires_at, polling: false, abort_controller, callback };
      transaction.expiry_timer = setTimeout(() => this.cancel(transaction_id), Math.max(1, expires_at - this.dependencies.now()));
      transaction.expiry_timer.unref();
      this.transactions.set(transaction_id, transaction);
      retained = true;
      callback = undefined;
      return { ...to_start_result(result), login_id: transaction_id };
    } finally {
      callback?.close();
      this.starting.delete(abort_controller);
      this.starting_callbacks.delete(abort_controller);
      this.starting_clients.delete(abort_controller);
      if (!retained) await downtown.dispose();
    }
  }

  /** 查询一次登录结果；完成和失败结果只允许消费一次。 */
  async poll(login_id: string): Promise<TownLoginResult> {
    const normalized_login_id = read_required_string(login_id, "登录请求");
    this.remove_expired();
    const transaction = this.transactions.get(normalized_login_id);
    if (!transaction) throw new Error("登录请求已失效");
    if (transaction.polling) throw new Error("登录请求正在查询中");
    transaction.polling = true;
    try {
      const callback = transaction.callback;
      if (callback?.error) throw callback.error;
      // Desktop OAuth 只读取本机回调；远端状态 done 不能替代浏览器交付授权码。
      if (callback && !callback.authorization_code) return { status: "pending", login_id: normalized_login_id };
      if (!callback) {
        const result = await transaction.downtown.user.account.status(transaction.remote_login_id);
        this.require_active(normalized_login_id, transaction);
        if (result.error) throw new Error(result.error);
        if (result.status !== "done") return { status: "pending", login_id: normalized_login_id };
      }
      const exchanged = await transaction.downtown.user.account.exchange(callback ? {
        authorization_code: callback.authorization_code,
        code_verifier: callback.code_verifier,
      } : undefined);
      this.require_active(normalized_login_id, transaction);
      await this.complete_result(transaction.downtown_url, transaction.downtown, exchanged, transaction.abort_controller.signal);
      this.require_active(normalized_login_id, transaction);
      this.cancel(normalized_login_id);
      return { status: "done", login_id: normalized_login_id };
    } catch (reason) {
      const status = (reason as { /** Downtown HTTP 错误状态；网络失败时为空。 */ status?: number })?.status;
      const retryable = reason instanceof TypeError || status === 408 || status === 409 || status === 429 || (status !== undefined && status >= 500);
      if (retryable && !transaction.abort_controller.signal.aborted && transaction.expires_at > this.dependencies.now()) {
        return { status: "pending", login_id: normalized_login_id };
      }
      this.cancel(normalized_login_id);
      throw reason;
    } finally {
      if (this.transactions.get(normalized_login_id) === transaction) transaction.polling = false;
    }
  }

  /** 提交输入型 Provider 的下一步；仍使用原事务私密 proof，不暴露远端登录 ID。 */
  async continue_login(transaction_id: string, input: Record<string, string>): Promise<TownLoginStartResult> {
    this.remove_expired();
    const transaction = this.transactions.get(transaction_id);
    if (!transaction) throw new Error("登录请求已失效");
    if (transaction.callback) throw new Error("浏览器授权流程不能提交登录表单");
    if (transaction.polling) throw new Error("登录请求正在查询中");
    if (!input || typeof input !== "object" || Array.isArray(input)
      || Object.keys(input).length > 32 || Object.values(input).some((value) => typeof value !== "string" || value.length > 16_384)) throw new Error("无效的登录表单");
    transaction.polling = true;
    try {
      const result = await transaction.downtown.user.account.continue({ login_id: transaction.remote_login_id, input });
      this.require_active(transaction_id, transaction);
      throw_remote_error(result);
      transaction.remote_login_id = result.login_id;
      if (result.status === "redirect_required") throw new Error("输入型登录不能切换为未绑定回调的浏览器授权");
      if (result.status === "done") {
        await this.complete_result(transaction.downtown_url, transaction.downtown, result, transaction.abort_controller.signal);
        this.require_active(transaction_id, transaction);
        this.cancel(transaction_id);
      }
      return { ...to_start_result(result), login_id: transaction_id };
    } catch (reason) {
      // 输入提交可能已有副作用；不自动重放，保留当前流程供用户明确重试或取消。
      this.require_active(transaction_id, transaction);
      throw reason;
    } finally { if (this.transactions.get(transaction_id) === transaction) transaction.polling = false; }
  }

  /** 取消并遗忘一个登录事务。 */
  cancel(login_id: string): void {
    const key = String(login_id || "").trim();
    const transaction = this.transactions.get(key);
    if (!transaction) return;
    transaction.abort_controller.abort();
    clearTimeout(transaction.expiry_timer);
    transaction.callback?.close();
    this.transactions.delete(key);
    this.dependencies.on_close?.(key);
    void transaction.downtown.dispose().catch(() => console.warn("Desktop 登录客户端释放失败"));
  }

  /** 窗口关闭、Renderer 重载或退出应用时取消全部未完成登录。 */
  dispose(): void {
    for (const abort_controller of this.starting) abort_controller.abort();
    for (const callback of this.starting_callbacks.values()) callback.close();
    for (const client of this.starting_clients.values()) void client.dispose().catch(() => console.warn("Desktop 登录客户端释放失败"));
    for (const login_id of this.transactions.keys()) this.cancel(login_id);
  }

  private require_active(login_id: string, transaction: PendingLoginTransaction): void {
    if (this.transactions.get(login_id) !== transaction || transaction.abort_controller.signal.aborted
      || transaction.expires_at <= this.dependencies.now()) {
      this.cancel(login_id);
      throw new Error("登录请求已失效");
    }
  }

  private async complete_result(
    downtown_url: string,
    downtown: Downtown,
    result: DowntownAccountLoginResult,
    signal: AbortSignal,
  ): Promise<void> {
    if (result.status !== "done") throw new Error("登录尚未完成");
    const exchanged = result.user_token ? result : await downtown.user.account.exchange();
    const user_token = downtown.user.account.token() || exchanged.user_token;
    if (!user_token) throw new Error("登录未返回用户 Token");
    if (signal.aborted) throw new Error("登录请求已取消");
    await this.dependencies.complete_login(downtown_url, user_token, signal, exchanged as UserSessionCredentials);
  }

  private remove_expired(): void {
    const current_time = this.dependencies.now();
    for (const [login_id, transaction] of this.transactions) {
      if (transaction.expires_at <= current_time) this.cancel(login_id);
    }
  }
}

function to_start_result(result: DowntownAccountLoginResult): TownLoginStartResult {
  return {
    status: result.status,
    login_id: result.login_id,
    provider_id: result.provider || "",
    ...(result.status === "redirect_required" ? { url: result.url } : {}),
    ...(result.status === "input_required" ? { inputs: result.inputs?.map(field => ({
      name: typeof field.name === 'string' ? field.name : '',
      label: typeof field.label === 'string' ? field.label : undefined,
      type: typeof field.type === 'string' ? field.type : undefined,
      required: field.required === true,
    })) } : {}),
  };
}

function throw_remote_error(result: DowntownAccountLoginResult): void {
  if (result.error) throw new Error(result.error);
}

function normalize_downtown_url(value: string): string {
  const url = new URL(read_required_string(value, "Downtown 地址"));
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Downtown 地址必须使用 HTTP 或 HTTPS");
  url.hash = "";
  url.search = "";
  return url.toString().replace(/\/+$/u, "");
}

function read_required_string(value: unknown, field: string): string {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (!normalized) throw new Error(`${field}不能为空`);
  return normalized;
}
