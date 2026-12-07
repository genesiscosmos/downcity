/**
 * 个人微信扫码会话。凭据仅驻留宿主内存，确认后由宿主提交到账号配置。
 * 会话与长轮询可取消、五分钟过期；配对数字仅用于当前扫码轮询。
 */
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { render_qr_code_data_url } from "./QrCodeDataUrl.js";
import { WECHAT_LOGIN_BASE_URL, WechatApiError, validate_wechat_base_url, wechat_request } from "../channels/wechat/WechatApi.js";
import type { WechatLoginView } from "../types/WechatLogin.js";
import type { MessengerAccountView, WechatAccountConfig } from "../types/MessengerAccount.js";

/** 仅允许宿主消费的登录条目，不序列化到 Renderer。 */
interface LoginEntry {
  /** 安全状态投影。 */
  view: WechatLoginView;
  /** 新建或重登使用的稳定账号 ID。 */
  account_id: string;
  /** 重登时强制匹配的 Bot 身份。 */
  expected_bot_id?: string;
  /** 取消网络、延迟和迟到回调。 */
  controller: AbortController;
  /** 平台二维码令牌，只在宿主保留。 */
  qrcode: string;
  /** 当前经验证的扫码轮询地址。 */
  base_url: string;
  /** 手机显示的待提交配对数字。 */
  verify_code?: string;
  /** 平台确认后的认证信息。 */
  credentials?: Pick<WechatAccountConfig, "bot_token" | "bot_id" | "base_url" | "user_id">;
  /** 生命周期过期与回收定时器。 */
  timer: ReturnType<typeof setTimeout>;
  /** 完整轮询任务，dispose 等待其收口。 */
  task?: Promise<void>;
  /** 并发保存共用同一次提交，完成结果可幂等读取。 */
  commit?: Promise<MessengerAccountView>;
}

/** 管理扫码及认证信息的一次性消费。 */
export class WechatLoginService {
  /** 内存会话目录，不落盘。 */
  private readonly entries = new Map<string, LoginEntry>();
  /** dispose 后拒绝开始新的网络任务。 */
  private disposed = false;

  /** 获取二维码；先同步登记可取消条目，再执行网络请求。 */
  async begin(account?: WechatAccountConfig): Promise<WechatLoginView> {
    if (this.disposed) throw new Error("微信登录服务已停止");
    for (const entry of this.entries.values()) if (!entry.commit) this.cancel(entry.view.login_id);
    const login_id = randomUUID();
    const entry: LoginEntry = {
      view: { login_id, state: "pending", qr_data_url: "", expires_at: Date.now() + 5 * 60_000 },
      account_id: account?.account_id ?? `account_${randomUUID()}`,
      expected_bot_id: account?.bot_id, controller: new AbortController(), qrcode: "", base_url: WECHAT_LOGIN_BASE_URL,
      timer: setTimeout(() => this.expire(entry), 5 * 60_000),
    };
    entry.timer.unref?.();
    this.entries.set(login_id, entry);
    const initialization = (async () => {
      try {
        const response = await wechat_request({ base_url: entry.base_url, endpoint: "ilink/bot/get_bot_qrcode?bot_type=3",
          body: { local_token_list: account ? [account.bot_token] : [] }, signal: entry.controller.signal });
        this.assert_active(entry);
        entry.qrcode = required_text(response.qrcode);
        entry.view.qr_data_url = render_qr_code_data_url(required_text(response.qrcode_img_content));
      } catch {
        if (!entry.controller.signal.aborted) this.fail(entry, "无法获取微信二维码，请检查网络后重试");
      }
    })();
    entry.task = initialization;
    await initialization;
    if (!entry.controller.signal.aborted && entry.view.qr_data_url) entry.task = this.poll(entry);
    return this.read(login_id);
  }

  /** 返回安全投影，绝不把内部条目整体传回前端。 */
  read(login_id: string): WechatLoginView {
    const entry = this.require_entry(login_id);
    if (!entry.commit && ["pending", "scanned", "verify_code", "ready"].includes(entry.view.state) && Date.now() >= entry.view.expires_at) this.expire(entry);
    return { ...entry.view };
  }

  /** 手机展示的数字由用户在当前 Desktop 扫码界面提交。 */
  verify(login_id: string, code: string): WechatLoginView {
    const entry = this.require_entry(login_id);
    this.assert_active(entry);
    if (entry.view.state !== "verify_code" || !/^\d{1,12}$/.test(code)) throw new Error("请输入手机微信显示的配对数字");
    entry.verify_code = code;
    entry.view.state = "scanned";
    return this.read(login_id);
  }

  /** 保存共用同一个 Promise，失败后允许再次保存，但账号 ID 始终不变。 */
  async commit(login_id: string, save: (entry: {
    /** 本次稳定账号 ID。 */
    account_id: string;
    /** 重登时的原 Bot ID。 */
    expected_bot_id?: string;
    /** 仅宿主可读取的凭据。 */
    credentials: NonNullable<LoginEntry["credentials"]>;
  }) => Promise<MessengerAccountView>): Promise<MessengerAccountView> {
    const entry = this.require_entry(login_id);
    if (entry.commit) return await entry.commit;
    this.assert_active(entry);
    if (entry.view.state !== "ready" || !entry.credentials) throw new Error("请先完成微信扫码确认");
    const operation = save({ account_id: entry.account_id, expected_bot_id: entry.expected_bot_id, credentials: entry.credentials });
    entry.commit = operation;
    try {
      const result = await operation;
      entry.credentials = undefined;
      entry.qrcode = "";
      entry.verify_code = undefined;
      clearTimeout(entry.timer);
      entry.timer = setTimeout(() => this.entries.delete(login_id), 5 * 60_000);
      entry.timer.unref?.();
      return result;
    } catch (error) {
      entry.commit = undefined;
      if (Date.now() >= entry.view.expires_at) this.expire(entry);
      throw error;
    }
  }

  /** 取消也清除已确认但未保存的凭据；提交中的原子保存等待结束。 */
  cancel(login_id: string): void {
    const entry = this.require_entry(login_id);
    if (entry.commit) return;
    entry.controller.abort();
    entry.credentials = undefined;
    entry.verify_code = undefined;
    entry.qrcode = "";
    entry.view.state = "cancelled";
    entry.view.qr_data_url = "";
  }

  /** 中断网络并等待全部在途扫码与保存任务，防止 Power 卸载后迟到写入。 */
  async dispose(): Promise<void> {
    this.disposed = true;
    for (const entry of this.entries.values()) { entry.controller.abort(); clearTimeout(entry.timer); }
    await Promise.allSettled([...this.entries.values()].flatMap((entry) => [entry.task, entry.commit].filter((task) => task !== undefined)));
    this.entries.clear();
  }

  /** 平台长轮询；每次 await 后检查取消，确认只写回当前有效会话。 */
  private async poll(entry: LoginEntry): Promise<void> {
    const signal = entry.controller.signal;
    try {
      while (!signal.aborted && Date.now() < entry.view.expires_at) {
        if (entry.view.state === "verify_code") { await delay(500, undefined, { signal }); continue; }
        let response: Record<string, unknown>;
        try {
          response = await wechat_request({ base_url: entry.base_url,
            endpoint: `ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(entry.qrcode)}${entry.verify_code ? `&verify_code=${encodeURIComponent(entry.verify_code)}` : ""}`,
            signal, timeout_ms: 35_000 });
        } catch (error) {
          this.assert_active(entry);
          if (error instanceof WechatApiError && !error.login_required) { await delay(1_500, undefined, { signal }); continue; }
          throw error;
        }
        this.assert_active(entry);
        switch (response.status) {
          case "wait": break;
          case "scaned": entry.view.state = "scanned"; entry.verify_code = undefined; break;
          case "need_verifycode": entry.view.state = "verify_code"; entry.verify_code = undefined; break;
          case "scaned_but_redirect":
            entry.base_url = validate_wechat_base_url(`https://${required_text(response.redirect_host)}`);
            entry.view.state = "scanned";
            break;
          case "confirmed": {
            const bot_id = required_text(response.ilink_bot_id);
            if (entry.expected_bot_id && bot_id !== entry.expected_bot_id) throw new Error("重新登录需要扫描原微信账号");
            entry.credentials = { bot_id, bot_token: required_text(response.bot_token),
              base_url: validate_wechat_base_url(required_text(response.baseurl)),
              ...(typeof response.ilink_user_id === "string" ? { user_id: response.ilink_user_id } : {}) };
            entry.view.bot_id = bot_id;
            entry.view.state = "ready";
            entry.view.qr_data_url = "";
            return;
          }
          case "expired": this.expire(entry); return;
          case "binded_redirect": this.fail(entry, "该微信已绑定其他连接，请在手机管理连接后重新扫码"); return;
          case "verify_code_blocked": this.fail(entry, "配对数字验证已被阻止，请重新扫码"); return;
          default: this.fail(entry, "微信返回了无法识别的登录状态，请重新扫码"); return;
        }
        await delay(1_000, undefined, { signal });
      }
    } catch {
      if (!signal.aborted) this.fail(entry, entry.expected_bot_id ? "微信登录失败，请确认使用原账号扫码并检查网络" : "微信登录失败，请重新扫码");
    }
  }

  /** 过期只作用于未提交条目；稍后回收安全终态。 */
  private expire(entry: LoginEntry): void {
    if (entry.commit) return;
    entry.controller.abort(); entry.credentials = undefined; entry.verify_code = undefined; entry.qrcode = "";
    if (entry.view.state !== "cancelled" && entry.view.state !== "failed") entry.view.state = "expired";
    entry.view.qr_data_url = "";
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => this.entries.delete(entry.view.login_id), 5 * 60_000);
    entry.timer.unref?.();
  }

  /** 失败时清除平台私密信息，保留可展示原因。 */
  private fail(entry: LoginEntry, message: string): void {
    entry.view.state = "failed"; entry.view.error = message;
    entry.view.qr_data_url = ""; entry.credentials = undefined; entry.qrcode = ""; entry.verify_code = undefined; entry.controller.abort();
  }

  /** 生命周期及 TTL 是凭据消费与网络结果写回的共同边界。 */
  private assert_active(entry: LoginEntry): void {
    if (this.disposed || entry.controller.signal.aborted || Date.now() >= entry.view.expires_at) throw new Error("微信扫码已取消或过期");
  }

  /** 查找本进程创建的登录条目。 */
  private require_entry(login_id: string): LoginEntry {
    const entry = this.entries.get(login_id);
    if (!entry) throw new Error("微信扫码会话不存在，请重新扫码");
    return entry;
  }
}

/** 不信任平台缺失、空白或异常长的凭据字段。 */
function required_text(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 16_384) throw new Error("微信登录响应字段无效");
  return value.trim();
}
