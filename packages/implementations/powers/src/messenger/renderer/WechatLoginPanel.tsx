/** 微信扫码与重新登录面板；复用 Messenger 共享组件，Renderer 始终只持有安全扫码视图。 */
import { useEffect, useRef, useState } from "react";
import type { PowerMainviewComponentProps } from "@downcity/city/power/react";
import type { PowerJsonValue } from "@downcity/city/power";
import type { WechatLoginView } from "../types/WechatLogin.js";
import type { MessengerAccountDraft, MessengerAccountView } from "../types/MessengerAccount.js";

/** 当前面板需要的安全宿主入口与完成回调。 */
interface WechatLoginPanelProps {
  /** 当前 Power 的 UI 动作端口。 */
  power: PowerMainviewComponentProps["power"];
  /** 已有 Desktop UI 组件、提示与失效刷新。 */
  ui: PowerMainviewComponentProps["ui"];
  /** 原账号 ID；提供时只允许原微信身份重新登录。 */
  account_id?: string;
  /** 创建时的名称、启用状态与默认 Agent，不含微信凭据。 */
  draft?: MessengerAccountDraft;
  /** 宿主完成保存后导航或刷新账号详情。 */
  on_saved: (account: MessengerAccountView) => void;
}

/** 扫码确认后由用户显式保存，避免创建中途修改路由造成意外提交。 */
export function Wechat_login_panel({ power, ui, account_id, draft, on_saved }: WechatLoginPanelProps) {
  const { Button, Callout, Group, Inline, Input, Row, Stack, Status } = ui.components;
  const [login, set_login] = useState<WechatLoginView>();
  const [code, set_code] = useState("");
  const [busy, set_busy] = useState(false);
  const [error, set_error] = useState("");
  const login_ref = useRef<WechatLoginView | undefined>(undefined);
  const generation = useRef(0);

  useEffect(() => {
    generation.current += 1;
    set_login(undefined); login_ref.current = undefined; set_code(""); set_error(""); set_busy(false);
    return () => {
      generation.current += 1;
      const current = login_ref.current;
      if (current) void power.invoke("wechat.login.cancel", { login_id: current.login_id }).catch(() => undefined);
      login_ref.current = undefined;
    };
  }, [power, account_id]);

  const apply_view = (view: WechatLoginView) => { login_ref.current = view; set_login(view); };

  useEffect(() => {
    if (!login || !["pending", "scanned", "verify_code"].includes(login.state)) return;
    let disposed = false;
    let pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const view = await power.invoke<WechatLoginView>("wechat.login.status", { login_id: login.login_id });
        if (!disposed) apply_view(view);
      } catch {
        if (!disposed) set_error("无法读取微信扫码状态，请重试");
      } finally { pending = false; }
    };
    const timer = setInterval(() => void refresh(), 1_000);
    return () => { disposed = true; clearInterval(timer); };
  }, [power, login?.login_id, login?.state]);

  const invoke = async <T,>(action: string, input: object): Promise<T | undefined> => {
    const current_generation = generation.current;
    set_busy(true); set_error("");
    try {
      const result = await power.invoke<T>(action, input as PowerJsonValue);
      if (generation.current !== current_generation) {
        if (action === "wechat.login.begin") {
          const late_view = result as WechatLoginView;
          void power.invoke("wechat.login.cancel", { login_id: late_view.login_id }).catch(() => undefined);
        }
        return undefined;
      }
      return result;
    } catch (reason) {
      if (generation.current === current_generation) set_error(reason instanceof Error ? reason.message : "微信操作失败，请重试");
      return undefined;
    } finally { if (generation.current === current_generation) set_busy(false); }
  };

  const begin = async () => {
    const view = await invoke<WechatLoginView>("wechat.login.begin", account_id ? { account_id } : {});
    if (view) { set_code(""); apply_view(view); }
  };
  const cancel = async () => {
    if (!login) return;
    await invoke("wechat.login.cancel", { login_id: login.login_id });
    login_ref.current = undefined; set_login(undefined); set_code("");
  };
  const save = async () => {
    if (!login) return;
    const saved = await invoke<MessengerAccountView>("wechat.login.commit", { login_id: login.login_id, ...(draft ? { draft } : {}) });
    if (saved) {
      login_ref.current = undefined; set_login(undefined);
      ui.invalidate(); ui.toast({ type: "success", message: account_id ? "微信已重新登录" : "微信 Bot Account 已创建" });
      on_saved(saved);
    }
  };
  const verify = async () => {
    if (!login) return;
    const view = await invoke<WechatLoginView>("wechat.login.verify", { login_id: login.login_id, code });
    set_code("");
    if (view) apply_view(view);
  };

  return <Stack>
    {error || login?.error ? <Callout tone="danger">{error || login?.error}</Callout> : null}
    <Group>
      {login?.qr_data_url ? <div className="flex flex-col items-center gap-3 py-5">
        <img src={login.qr_data_url} alt="微信 ClawBot 登录二维码" className="size-44 shrink-0 rounded-item bg-white p-2 object-contain" />
        <div className="text-xs text-foreground">用微信扫码，并在手机上确认连接</div>
      </div> : null}
      {login?.state === "verify_code" ? <Row label="配对数字" description="输入手机微信显示的数字" trailing={<Inline>
        <Input value={code} on_value_change={set_code} placeholder="手机显示的数字" />
        <Button disabled={busy || !/^\d{1,12}$/.test(code)} on_click={() => void verify()}>确认</Button>
      </Inline>} /> : null}
      {login?.state === "ready" ? <Row label="扫码已确认" description={login.bot_id} trailing={<Button variant="primary" disabled={busy || (!account_id && !draft?.name.trim())} on_click={() => void save()}>{account_id ? "保存登录" : "保存账号"}</Button>} />
        : <Row label={account_id ? "微信登录" : "个人微信"} description={login?.state === "expired" ? "二维码已过期，请重新生成" : "ClawBot / iLink · 私聊文本"} trailing={<Inline>
          {login?.state === "scanned" ? <Status tone="warning">等待手机确认</Status> : null}
          <Button variant="primary" disabled={busy} on_click={() => void begin()}>{login ? "重新扫码" : account_id ? "重新登录" : "扫码登录"}</Button>
        </Inline>} />}
      {login ? <Row label="操作" trailing={<Button disabled={busy} on_click={() => void cancel()}>取消</Button>} /> : null}
    </Group>
  </Stack>;
}
