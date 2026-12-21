/** QQ Bot v2：账号内共享短期凭据，所有业务请求固定发往官方 HTTPS 地址。 */
import { outbound_http_fetch } from "@downcity/city/http";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { randomInt } from "node:crypto";
import type { QqAccountConfig } from "../../types/MessengerAccount.js";
import { setTimeout as delay } from "node:timers/promises";
import { QQ_UPLOAD_LIMIT, qq_target } from "./QqTarget.js";

/** HTTP 错误和平台错误只保留数字码，不把响应正文或签名地址交给日志。 */
export class QqApi {
  private access_token = "";
  private refresh_at = 0;
  private refreshing?: Promise<string>;
  private next_group_query = 0;

  constructor(private readonly account: QqAccountConfig, private readonly signal: AbortSignal) {}

  /** 并发握手、上传和发送合并为同一个换票请求。 */
  async token(): Promise<string> {
    this.signal.throwIfAborted();
    if (this.access_token && Date.now() < this.refresh_at) return this.access_token;
    this.refreshing ??= this.refresh().finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }

  private async refresh(): Promise<string> {
    const result = await this.request("/app/getAppAccessToken", {
      appId: this.account.app_id, clientSecret: this.account.app_secret,
    });
    const seconds = Number(result.expires_in);
    if (typeof result.access_token !== "string" || !result.access_token || !Number.isFinite(seconds) || seconds <= 0) {
      throw new Error("QQ Bot authentication failed");
    }
    this.access_token = result.access_token;
    this.refresh_at = Date.now() + Math.max(1, seconds - 60) * 1000;
    return this.access_token;
  }

  /** 由网关客户端在连接时校验 WSS 目标。 */
  async gateway(): Promise<string> {
    const result = await this.request("/gateway");
    if (typeof result.url !== "string" || !result.url) throw new Error("QQ Bot gateway unavailable");
    return result.url;
  }

  /** 群状态接口限 30 QPS。按账号错开查询，避免打开会话列表时集中请求。 */
  async group_proactive_allowed(chat_id: string): Promise<boolean> {
    if (!chat_id.startsWith("group:")) throw new Error("QQ group required");
    const endpoint = `${qq_target(chat_id)}/bot_state`;
    const now = performance.now();
    const start = Math.max(now, this.next_group_query);
    this.next_group_query = start + 40;
    if (start > now) await delay(start - now, undefined, { signal: this.signal });
    const { allow_proactive_msg } = await this.request(endpoint);
    if (typeof allow_proactive_msg !== "boolean") throw new Error("QQ group permission unavailable");
    return allow_proactive_msg;
  }

  /** 单聊与群聊的 file_info 不可互用，按实际接收目标上传。 */
  async upload(target: string, source: string, image: boolean): Promise<string> {
    const data = await readFile(source, { signal: this.signal });
    if (!data.length || data.length > QQ_UPLOAD_LIMIT) throw new Error("QQ file must be nonempty and at most 5 MiB");
    const result = await this.request(`${target}/files`, {
      file_type: image ? 1 : 4, srv_send_msg: false,
      file_name: basename(source).replace(/^\d+-/, ""), file_data: data.toString("base64"),
    });
    if (typeof result.file_info !== "string" || !result.file_info) throw new Error("QQ Bot upload not confirmed");
    return result.file_info;
  }

  /** msg_seq 在同一 msg_id 下区分多段回复、输入提示和后续执行。主动消息不附带引用。 */
  async send(target: string, payload: Record<string, unknown>, message_id?: string): Promise<void> {
    const result = await this.request(`${target}/messages`, {
      ...payload, ...(message_id ? { msg_id: message_id, msg_seq: randomInt(1, 2 ** 31) } : {}),
    });
    if (payload.msg_type !== 6 && !result.id) throw new Error("QQ Bot delivery not confirmed");
  }

  /** 关闭重定向和隐式重试，避免带凭据跨域及重复发信。 */
  private async request(endpoint: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
    const token = endpoint === "/app/getAppAccessToken" ? undefined : await this.token();
    const response = await outbound_http_fetch(`https://api.bot.qq.com${endpoint}`, {
      method: body ? "POST" : "GET", redirect: "manual", signal: this.signal, timeout_ms: 25_000,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `QQBot ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }).catch(() => { throw new Error("QQ Bot network request failed"); });
    const result: unknown = await response.json().catch(() => null);
    if (response.status === 401 && this.access_token === token) this.refresh_at = 0;
    if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error(`QQ Bot invalid response (HTTP ${response.status})`);
    const record = result as Record<string, unknown>;
    const code = Number(record.err_code ?? record.code ?? 0);
    if (!response.ok || code !== 0) throw new Error(`QQ Bot request failed (HTTP ${response.status}, code ${code})`);
    return record;
  }
}
