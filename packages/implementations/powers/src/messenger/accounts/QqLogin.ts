/**
 * QQ Bot 官方扫码连接。SDK 负责轮询与二维码刷新，宿主限定会话寿命，
 * 只在用户保存时将确认过的单个机器人的凭据交给账号写入队列。
 */
import { randomUUID } from "node:crypto";
import { startQrConnect } from "@tencent-connect/qqbot-connector";
import type { MessengerAccountView, QqAccountConfig } from "../types/MessengerAccount.js";
import type { QqLoginView } from "../types/QqLogin.js";
import { render_qr_code_data_url } from "./QrCodeDataUrl.js";

const LOGIN_TTL_MS = 5 * 60_000;

/** 宿主内部的一次扫码；只有 view 可以跨进程返回。 */
interface LoginEntry {
  /** 面向界面的公开状态，不包含平台回调原文。 */
  view: QqLoginView;
  /** 新建时预留稳定 ID；更新时绑定原账号 ID。 */
  account_id: string;
  /** 仅重新绑定时存在，必须与扫码结果一致。 */
  expected_app_id?: string;
  /** 确认后临时保管的凭据，取消、到期或保存成功即释放。 */
  credentials?: Pick<QqAccountConfig, "app_id" | "app_secret">;
  /** 官方 SDK 返回的停止轮询函数。 */
  stop?: () => void;
  /** 在界面异常退出后也能按时清理。 */
  timer: ReturnType<typeof setTimeout>;
  /** 并发及重复提交共用的安全结果，失败后允许用户重试。 */
  commit?: Promise<MessengerAccountView>;
}

/** 扫码会话按账号隔离，创建标签和不同账号的设置标签互不取消。 */
export class QqLoginService {
  private readonly entries = new Map<string, LoginEntry>();
  private disposed = false;

  /** 立即返回会话标识，不等待首张二维码，允许界面在此期间取消。 */
  begin(account?: QqAccountConfig): QqLoginView {
    if (this.disposed) throw new Error("QQ login service stopped");
    for (const entry of this.entries.values()) {
      if ((entry.expected_app_id ? entry.account_id : undefined) === account?.account_id) {
        this.cancel(entry.view.login_id);
      }
    }
    const login_id = randomUUID();
    const entry: LoginEntry = {
      view: { login_id, state: "pending", qr_data_url: "", expires_at: Date.now() + LOGIN_TTL_MS },
      account_id: account?.account_id ?? `account_${randomUUID()}`,
      expected_app_id: account?.app_id,
      timer: setTimeout(() => this.expire(entry), LOGIN_TTL_MS),
    };
    entry.timer.unref?.();
    this.entries.set(login_id, entry);

    // SDK 停止后仍可能有在途请求完成，所有回调只可更新未过期的等待态。
    const pending = () => !this.disposed && entry.view.state === "pending" && Date.now() < entry.view.expires_at;
    const fail = () => { if (pending()) this.finish(entry, "failed"); };
    try {
      entry.stop = startQrConnect({
        onQrDisplayed: (url) => {
          if (!pending()) return;
          try { entry.view.qr_data_url = render_qr_code_data_url(url); }
          catch { fail(); }
        },
        onQrExpired: () => { if (pending()) entry.view.qr_data_url = ""; },
        onFailure: fail,
        onSuccess: (bots) => {
          if (!pending()) return;
          const bot = bots.length === 1 ? bots[0] : undefined;
          const app_id = typeof bot?.appId === "string" ? bot.appId.trim() : "";
          const app_secret = typeof bot?.appSecret === "string" ? bot.appSecret.trim() : "";
          if (!/^\d+$/.test(app_id) || !app_secret) return fail();
          if (entry.expected_app_id && entry.expected_app_id !== app_id) return this.finish(entry, "mismatch");
          this.finish(entry, "ready");
          entry.view.app_id = app_id;
          entry.credentials = { app_id, app_secret };
        },
      }, { displayQrCodeToConsole: false });
    } catch { fail(); }
    return this.read(login_id);
  }

  /** 查询时复查截止时间，避免系统休眠推迟定时器。 */
  read(login_id: string): QqLoginView {
    const entry = this.entries.get(login_id);
    if (!entry) return { login_id, state: "expired", qr_data_url: "", expires_at: 0 };
    if (Date.now() >= entry.view.expires_at) this.expire(entry);
    return { ...entry.view };
  }

  /** 只有确认过的宿主凭据可以进入保存回调；同一会话不会重复写配置。 */
  async commit(login_id: string, save: (input: {
    /** 宿主预留或绑定的稳定账号 ID。 */
    account_id: string;
    /** 原账号的固定 App ID，新建时为空。 */
    expected_app_id?: string;
    /** 由 SDK 返回并已验证身份的单个机器人的凭据。 */
    credentials: NonNullable<LoginEntry["credentials"]>;
  }) => Promise<MessengerAccountView>): Promise<MessengerAccountView> {
    const entry = this.entries.get(login_id);
    if (this.disposed || !entry) throw new Error("QQ login expired");
    if (entry.commit) return entry.commit;
    if (this.read(login_id).state !== "ready" || !entry.credentials) throw new Error("QQ login not confirmed");
    const operation = save({ account_id: entry.account_id, expected_app_id: entry.expected_app_id, credentials: entry.credentials });
    entry.commit = operation;
    try {
      const account = await operation;
      entry.credentials = undefined;
      return account;
    } catch (error) {
      entry.commit = undefined;
      throw error;
    } finally {
      if (Date.now() >= entry.view.expires_at) this.expire(entry);
    }
  }

  /** 清除未提交凭据；重复取消不影响已经开始的原子写入。 */
  cancel(login_id: string): void {
    const entry = this.entries.get(login_id);
    if (!entry || entry.commit) return;
    this.finish(entry, "cancelled");
    clearTimeout(entry.timer);
    this.entries.delete(login_id);
  }

  /** 先禁止新扫码及迟到回调，再等待在途的账号写入结束。 */
  async dispose(): Promise<void> {
    this.disposed = true;
    for (const entry of this.entries.values()) {
      this.finish(entry, "cancelled");
      clearTimeout(entry.timer);
    }
    await Promise.allSettled([...this.entries.values()].map((entry) => entry.commit));
    this.entries.clear();
  }

  /** 若截止时仍在写入，保留 Promise 供卸载等待，写入结束后再移除。 */
  private expire(entry: LoginEntry): void {
    if (entry.commit && entry.credentials) return;
    this.finish(entry, "expired");
    clearTimeout(entry.timer);
    this.entries.delete(entry.view.login_id);
  }

  /** 先切换状态，确保 SDK 停止时的取消回调不会覆盖终态。 */
  private finish(entry: LoginEntry, state: QqLoginView["state"]): void {
    entry.view.state = state;
    entry.view.qr_data_url = "";
    entry.credentials = undefined;
    entry.stop?.();
    entry.stop = undefined;
  }
}
