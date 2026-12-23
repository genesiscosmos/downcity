/** QQ 扫码面板。标签持有会话状态，组件只接收安全投影，切换手填或关闭时释放扫码。 */
import { useEffect, useState } from "react";
import type { BlockViewComponentProps } from "@downcity/city/block/react";
import type { QqLoginView } from "../types/QqLogin.js";

/** 每次扫码独占一个 effect；重新生成和取消都会使之前尚未返回的 begin/status 作废。 */
export function use_qq_login(block: BlockViewComponentProps["block"], account_id: string) {
  const [attempt, set_attempt] = useState(0);
  const [view, set_view] = useState<QqLoginView>();
  const [failed, set_failed] = useState(false);
  useEffect(() => {
    if (!attempt) return;
    let disposed = false;
    let login_id: string | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const release = () => {
      if (login_id) void block.invoke("qq.login.cancel", { login_id }).catch(() => undefined);
    };
    const refresh = async () => {
      try {
        const next = login_id
          ? await block.invoke<QqLoginView>("qq.login.status", { login_id })
          : await block.invoke<QqLoginView>("qq.login.begin", account_id ? { account_id } : {});
        if (disposed) {
          if (!login_id) { login_id = next.login_id; release(); }
          return;
        }
        login_id = next.login_id;
        set_view(next);
        if (next.state === "pending") timer = setTimeout(refresh, 1_000);
        if (next.state === "ready") {
          timer = setTimeout(() => set_view({ ...next, state: "expired" }), Math.max(0, next.expires_at - Date.now()));
        }
      } catch {
        if (!disposed) { set_failed(true); release(); }
      }
    };
    void refresh();
    return () => { disposed = true; clearTimeout(timer); release(); };
  }, [block, account_id, attempt]);

  const reset = (start: boolean) => {
    set_view(undefined);
    set_failed(false);
    set_attempt(current => start ? current + 1 : 0);
  };
  return {
    view,
    state: failed ? "failed" : view?.state ?? (attempt ? "pending" : "idle"),
    start: () => reset(true),
    cancel: () => reset(false),
  } as const;
}

/** 用户确认前可核对 App ID，重新绑定只更新原机器人的密钥。 */
export function Qq_login_panel({ ui, login, zh, editing, busy, can_save, on_save }: {
  /** Desktop 注入的统一界面组件。 */
  ui: BlockViewComponentProps["ui"];
  /** 当前账号标签的扫码状态及操作。 */
  login: ReturnType<typeof use_qq_login>;
  /** 当前 Desktop 文档是否使用中文。 */
  zh: boolean;
  /** 是否在已有账号中重新获取密钥。 */
  editing: boolean;
  /** 账号保存期间锁定扫码操作。 */
  busy: boolean;
  /** 新建账号需先填写名称；手动输入新密钥时不允许再扫码。 */
  can_save: boolean;
  /** 由账号页提交会话 ID 和当前安全草稿。 */
  on_save: (login_id: string) => void;
}) {
  const { Button, Inline, Row, Status } = ui.components;
  const { state, view } = login;
  const hint = state === "mismatch" ? (zh ? "请扫码选择原机器人" : "Scan again and select the original bot")
    : state === "failed" ? (zh ? "扫码失败，请重试" : "Could not connect. Please try again.")
    : state === "expired" ? (zh ? "扫码已过期，请重新生成" : "Scan expired. Generate a new code.")
    : undefined;
  const cancel = <Button disabled={busy} on_click={login.cancel}>{zh ? "取消" : "Cancel"}</Button>;
  if (state === "ready" && view) return <Row label={zh ? "扫码已确认" : "Scan confirmed"}
    description={editing ? undefined : `App ID: ${view.app_id}${can_save ? "" : zh ? " · 请填写账号名称" : " · Enter an account name"}`}
    trailing={<Inline>{cancel}<Button variant="primary" disabled={busy || !can_save} on_click={() => on_save(view.login_id)}>
      {editing ? (zh ? "更新密钥" : "Update secret") : (zh ? "保存账号" : "Save account")}
    </Button></Inline>} />;
  return <>
    {state === "pending" && view?.qr_data_url ? <div className="flex flex-col items-center gap-3 py-5">
      <img src={view.qr_data_url} alt={zh ? "QQ 机器人绑定二维码" : "QQ Bot pairing code"} className="size-44 shrink-0 rounded-item bg-white p-2 object-contain" />
      <div className="text-xs text-foreground">{zh ? "用手机 QQ 扫码，选择机器人并确认" : "Scan with mobile QQ, select the bot and confirm."}</div>
    </div> : null}
    <Row label="QQ Bot" description={hint} trailing={<Inline>
      {state === "pending" ? <>
        {!view?.qr_data_url ? <Status tone="muted">{zh ? "正在获取二维码…" : "Getting QR code…"}</Status> : null}
        {cancel}
      </> : null}
      <Button disabled={busy || (editing && !can_save) || (state === "pending" && !view?.qr_data_url)} variant={editing ? "default" : "primary"} on_click={login.start}>
        {state !== "idle" ? (zh ? "重新扫码" : "Scan again") : editing ? (zh ? "扫码更新密钥" : "Scan to update secret") : (zh ? "扫码绑定" : "Connect by QR code")}
      </Button>
    </Inline>} />
  </>;
}
