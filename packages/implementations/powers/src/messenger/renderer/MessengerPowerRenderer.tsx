/** Messenger 完整账号资源列表与独立管理视图。 */

import { is_messenger_access_mode } from "@/messenger/types/MessengerAccess.js";
import { useEffect, useRef, useState } from "react";
import { Group_participation_settings } from "./GroupParticipationSettings.js";
import { Qq_login_panel, use_qq_login } from "./QqLoginPanel.js";
import { Wechat_login_panel } from "./WechatLoginPanel.js";
import { Messenger_interaction_management } from "./MessengerInteractionManagement.js";
import type { PowerMainviewComponentProps, PowerViewComponentProps } from "@downcity/city/power/react";
import type { PowerJsonValue } from "@downcity/city/power";
import { define_power_renderer } from "@downcity/city/power/react";
import { MESSENGER_ACTIVITY_RENDERER } from "@/builtin/renderer/BuiltinActivity.js";
import type { MessengerAccountDraft, MessengerAccountView, MessengerProvider } from "@/messenger/types/MessengerAccount.js";
import type { MessengerAccountDetailSnapshot, MessengerDesktopSnapshot } from "@/messenger/types/MessengerDesktop.js";
import type { FeishuAppRegistrationView } from "@/messenger/types/FeishuAppRegistration.js";

/** 新建按平台去重；已保存账号始终按账号身份打开。 */
export const MESSENGER_POWER_RENDERER = define_power_renderer({
  activity: MESSENGER_ACTIVITY_RENDERER,
  mainview: Messenger_accounts,
  views: [
    { id: "account", label: "Bot Account", component: Messenger_account },
    { id: "create_account", label: "添加 Bot Account", component: Messenger_create },
  ],
});

/** 每个群独立查询；账号详情定时更新时复用本行，避免重复请求 QQ。 */
function Qq_group_permission({ power, ui, account_id, conversation_id, enabled }: Pick<PowerViewComponentProps, "power" | "ui"> & {
  /** 已保存的 QQ 机器人账号，用于校验会话归属。 */
  account_id: string;
  /** 当前群聊的本地会话标识，群 OpenID 由宿主解析。 */
  conversation_id: string;
  /** 账号停用时没有可复用的连接，不发起查询。 */
  enabled: boolean;
}) {
  const { Row, Inline, Status, Button } = ui.components;
  const zh = chinese_ui();
  const [revision, set_revision] = useState(0);
  const [state, set_state] = useState<"loading" | "allowed" | "blocked" | "failed">("loading");
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    set_state("loading");
    void power.invoke<boolean>("qq.group.proactive_allowed", { account_id, conversation_id })
      .then(allowed => { if (!disposed) set_state(allowed ? "allowed" : "blocked"); })
      .catch(() => { if (!disposed) set_state("failed"); });
    return () => { disposed = true; };
  }, [power, account_id, conversation_id, enabled, revision]);

  const label = zh ? "主动消息" : "Proactive messages";
  if (!enabled) return <Row label={label} trailing={zh ? "账号已停用" : "Account disabled"} />;
  const text = zh
    ? { loading: "查询中…", allowed: "已开启", blocked: "未开启", failed: "查询失败" }
    : { loading: "Checking…", allowed: "On", blocked: "Off", failed: "Check failed" };
  const hint = zh ? "请群主在手机 QQ 的群成员列表中点击机器人，开启群主动消息。"
    : "Ask the group owner to select the bot in the member list on QQ mobile and enable proactive messages.";
  return <Row label={label} description={state === "blocked" ? hint : undefined} trailing={<Inline>
    <Status tone={state === "allowed" ? "success" : state === "failed" ? "danger" : "muted"}>{text[state]}</Status>
    <Button disabled={state === "loading"} on_click={() => set_revision(value => value + 1)}>
      {state === "failed" ? (zh ? "重试" : "Retry") : (zh ? "刷新" : "Refresh")}
    </Button>
  </Inline>} />;
}

/** 传给宿主的快照只包含账号身份。 */
function open_account(ui: PowerViewComponentProps["ui"], account: MessengerAccountView) {
  ui.open_view({ view_id: "account", resource_key: account.account_id, title: account.name || account.account_id,
    input: { account_id: account.account_id } });
}

/** 平台筛选、列表与刷新周期独立于右侧标签。 */
function Messenger_accounts({ power, ui }: PowerMainviewComponentProps) {
    const zh = chinese_ui();
    const [provider_filter, set_provider_filter] = useState("all");
    const { Callout, EmptyState, LoadingState, Page, List, CreateMenu, ListItem, ListSection, Status } = ui.components;
    const [snapshot, set_snapshot] = useState<MessengerDesktopSnapshot>();
    const [error, set_error] = useState("");
    const { Tabs } = ui.components;
    useEffect(() => {
      let disposed = false;
      set_error("");
      const refresh = () => void power.invoke<MessengerDesktopSnapshot>("accounts.snapshot")
        .then((value) => { if (!disposed) set_snapshot(value); })
        .catch((reason) => { if (!disposed) set_error(to_error_message(reason)); });
      refresh();
      const timer = setInterval(refresh, 5_000);
      return () => { disposed = true; clearInterval(timer); };
    }, [power, ui.revision]);

    const create_menu = <CreateMenu label={zh ? "添加 Bot Account" : "Add Bot Account"} actions={provider_options().map((provider) => ({
      action_id: provider.value,
      label: provider.label,
      on_select: () => ui.open_view({ view_id: "create_account", resource_key: provider.value, title: `${zh ? "添加" : "Add"} ${provider.label}`, input: { provider: provider.value } }),
    }))} />;

    const accounts = snapshot?.accounts.filter(account => provider_filter === "all" || account.provider === provider_filter);
    return <Page><List
      toolbar={<Tabs variant="segmented" label={zh ? "平台" : "Platform"} value={provider_filter}
        items={[{ value: "all", label: zh ? "全部" : "All" }, ...provider_options()]} on_value_change={set_provider_filter} />}
      actions={create_menu}
    >
      <ListSection>
        {accounts?.map((account) => <ListItem
          key={account.account_id}
          label={account.name}
          description={account_identity(account)}
          trailing={<Status tone={status_tone(account.connection_state)}>{status_label(account.connection_state)}</Status>}
          on_select={() => open_account(ui, account)}
        />)}
        {!snapshot ? <LoadingState label={zh ? "正在读取 Messengers…" : "Loading Messengers…"} /> : null}
        {accounts?.length === 0 ? <EmptyState size="compact" title={zh ? "还没有 Bot Account" : "No Bot Accounts yet"} /> : null}
      </ListSection>
      {error ? <Callout tone="danger">{error}</Callout> : null}
    </List></Page>;
}

/** 创建表单与已保存账号不会复用同一标签。 */
function Messenger_create(props: PowerViewComponentProps) {
  return <Messenger_account {...props} create_provider={read_provider(props.input.provider)} />;
}

/** 管理分区是账号内的局部状态，不改变首页或标签身份。 */
function Messenger_account({ power, input, ui, visible = true, create_provider }: PowerViewComponentProps & {
  /** 仅创建标签提供；已保存的账号从 input 读取稳定 ID。 */ create_provider?: MessengerProvider;
}) {
    const { Button, Callout, EmptyState, Group, Inline, Input, LoadingState, Page, Row, Section, Select, Stack, Status, Switch, Tabs, Toolbar } = ui.components;
    const account_id = create_provider ? "" : read_text(input.account_id);
    const zh = chinese_ui();
    const qq_login = use_qq_login(power, account_id);
    const qq_active = qq_login.state === "pending" || qq_login.state === "ready";
    const [pairing_code, set_pairing_code] = useState("");
    const [user_id, set_user_id] = useState("");
    const [view, set_view] = useState<string>();
    const [snapshot, set_snapshot] = useState<MessengerDesktopSnapshot>();
    const [detail, set_detail] = useState<MessengerAccountDetailSnapshot>();
    const [draft, set_draft] = useState<MessengerAccountDraft>(() => empty_draft(create_provider));
    const [edit_draft, set_edit_draft] = useState<MessengerAccountDraft>();
    const [busy, set_busy] = useState(false);
    const [error, set_error] = useState("");
    const [feishu_registration, set_feishu_registration] = useState<FeishuAppRegistrationView>();
    const [manual_credential_mode, set_manual_credential_mode] = useState(false);
    const committed_registration_id = useRef("");

    const committed = useRef(false);
    const [baseline, set_baseline] = useState<MessengerAccountDraft>();
    const dirty = qq_active || (create_provider
      ? JSON.stringify(draft) !== JSON.stringify(empty_draft(create_provider)) || feishu_registration?.state === "pending"
      : JSON.stringify(edit_draft) !== JSON.stringify(baseline));
    useEffect(() => ui.register_close_guard?.(() => {
      if (committed.current) return true;
      if (busy) return false;
      return !dirty || ui.confirm({ title: zh ? "放弃未保存的账号修改？" : "Discard unsaved account changes?", action: zh ? "放弃并关闭" : "Discard and close", destructive: true });
    }), [ui, busy, dirty, zh]);

    const finish_create = (created: MessengerAccountView) => {
      committed.current = true;
      open_account(ui, created);
      void ui.close_view?.();
    };

    useEffect(() => {
      if (!visible) return;
      let disposed = false;
      set_error("");
      const refresh = () => void power.invoke<MessengerDesktopSnapshot>("accounts.snapshot")
        .then((value) => { if (!disposed) set_snapshot(value); })
        .catch((reason) => { if (!disposed) set_error(to_error_message(reason)); });
      refresh();
      const timer = setInterval(refresh, 5_000);
      return () => { disposed = true; clearInterval(timer); };
    }, [power, ui.revision, visible]);

    useEffect(() => {
      if (!account_id) {
        set_detail(undefined);
        return;
      }
      if (!visible) return;
      let disposed = false;
      const refresh = () => void power.invoke<MessengerAccountDetailSnapshot>("accounts.detail", { account_id })
        .then((value) => { if (!disposed) set_detail(value); })
        .catch((reason) => { if (!disposed) set_error(to_error_message(reason)); });
      refresh();
      const timer = setInterval(refresh, 5_000);
      return () => { disposed = true; clearInterval(timer); };
    }, [account_id, power, ui.revision, visible]);

    // 轮询只刷新只读状态，切回标签时不覆盖编辑中的表单。
    useEffect(() => {
      if (!detail || baseline) return;
      const initial = account_view_to_draft(detail.account);
      set_baseline(initial);
      set_edit_draft(initial);
    }, [detail, baseline]);

    const mutate = async <TResult,>(action_id: string, input: object, message: string): Promise<TResult | undefined> => {
      set_busy(true);
      set_error("");
      try {
        const result = await power.invoke<TResult>(action_id, input as PowerJsonValue);
        ui.invalidate();
        ui.toast({ type: "success", message });
        return result;
      } catch (reason) {
        const message_value = to_error_message(reason);
        set_error(message_value);
        ui.toast({ type: "error", message: message_value });
        return undefined;
      } finally {
        set_busy(false);
      }
    };

    /** 扫码提交只传安全字段，手动输入过的密钥不会随登录会话提交。 */
    const save_qq_login = async (login_id: string) => {
      const saved = await mutate<MessengerAccountView>("qq.login.commit", {
        login_id,
        ...(create_provider ? { draft: { provider: "qq", name: draft.name, enabled: draft.enabled, agent_id: draft.agent_id } } : {}),
      }, create_provider ? (zh ? "QQ Bot 已创建" : "QQ Bot created") : (zh ? "QQ Bot 密钥已更新" : "QQ Bot secret updated"));
      if (!saved) return;
      qq_login.cancel();
      if (create_provider) finish_create(saved);
    };

    /** 轮询待完成的飞书扫码注册会话。 */
    useEffect(() => {
      if (feishu_registration?.state !== "pending") return;
      const registration_id = feishu_registration.registration_id;
      let disposed = false;
      const timer = setInterval(() => {
        void power.invoke<FeishuAppRegistrationView>("feishu.register.status", { registration_id })
          .then((value) => { if (!disposed) set_feishu_registration(value); })
          .catch((reason) => {
            if (disposed) return;
            set_feishu_registration(undefined);
            set_error(to_error_message(reason));
          });
      }, 3_000);
      return () => { disposed = true; clearInterval(timer); };
    }, [power, feishu_registration?.registration_id, feishu_registration?.state]);

    /** 扫码完成后的唯一一次建号提交，避免 React 重复执行导致重复创建。 */
    useEffect(() => {
      if (feishu_registration?.state !== "ready") return;
      const registration_id = feishu_registration.registration_id;
      const app_id = feishu_registration.app_id;
      const app_secret = feishu_registration.app_secret;
      if (!app_id || !app_secret) return;
      if (committed_registration_id.current === registration_id) return;
      committed_registration_id.current = registration_id;
      void (async () => {
        const created = await mutate<MessengerAccountView>("accounts.create", {
          ...draft,
          name: draft.name.trim() || "飞书机器人",
          app_id,
          app_secret,
          ...(feishu_registration.domain ? { domain: feishu_registration.domain } : {}),
        }, "飞书 Bot Account 已创建");
        if (created) finish_create(created);
      })();
    }, [feishu_registration?.state]);

    /** 开始一次飞书扫码创建。 */
    const start_feishu_registration = async () => {
      committed_registration_id.current = "";
      const started = await mutate<FeishuAppRegistrationView>(
        "feishu.register.begin",
        {},
        "二维码已生成，请用飞书扫码确认",
      );
      if (started) set_feishu_registration(started);
    };

    /** 取消当前扫码会话，并立刻回到未开始状态。 */
    const cancel_feishu_registration = async () => {
      const current = feishu_registration;
      if (!current) return;
      set_feishu_registration(undefined);
      await power
        .invoke("feishu.register.cancel", { registration_id: current.registration_id })
        .catch(() => undefined);
    };

    if (!snapshot) return error ? <Page><Callout tone="danger">{error}</Callout></Page> : <LoadingState label="正在读取 Messenger 工作区…" />;
    const agent_options = snapshot.agents.map((agent) => ({ value: agent.agent_id, label: agent.name }));
    if (create_provider) {
      const qq_scan = draft.provider === "qq" && !manual_credential_mode;
      const qq_manual_incomplete = draft.provider === "qq" && (!draft.name.trim() || !draft.app_id?.trim() || !draft.app_secret?.trim());
      const qq_mode = draft.provider === "qq" ? <Row label={zh ? "手动填写凭据" : "Enter credentials manually"} trailing={
        <Switch checked={manual_credential_mode} disabled={busy} aria_label={zh ? "手动填写 QQ 凭据" : "Enter QQ credentials manually"}
          on_checked_change={(manual) => {
            qq_login.cancel();
            if (!manual) set_draft({ ...draft, app_id: "", app_secret: "" });
            set_error("");
            set_manual_credential_mode(manual);
          }} />
      } /> : null;
      const save = async () => {
        const created = await mutate<MessengerAccountView>("accounts.create", draft, zh ? "Bot Account 已创建" : "Bot Account created");
        if (created) finish_create(created);
      };
      return <Page>
        <Toolbar title={zh ? "添加 Bot Account" : "Add Bot Account"} actions={draft.provider === "wechat" || qq_scan ? undefined : <Button variant="primary" disabled={busy || qq_manual_incomplete || (draft.provider === "feishu" && !manual_credential_mode)} on_click={() => void save()}>{draft.enabled ? (zh ? "创建并启动" : "Create and start") : (zh ? "创建" : "Create")}</Button>} />
        {error ? <Callout tone="danger">{error}</Callout> : null}
        <Section title="Account" description={zh ? "一个 Account 对应一个真实的平台 Bot/App。" : "Each account represents one platform bot or app."}>
          <Group>
            <Row label="Platform" trailing={provider_label(draft.provider)} />
            <Row label="Name" trailing={<Input value={draft.name} placeholder="Support Bot" on_value_change={(name) => set_draft({ ...draft, name })} />} />
            <Row label="Enabled" trailing={<Switch checked={draft.enabled} on_checked_change={(enabled) => set_draft({ ...draft, enabled })} aria_label="启用 Bot Account" />} />
          </Group>
        </Section>
        <Section title="Credentials" description={draft.provider === "feishu" && !manual_credential_mode ? "扫码后凭据自动写入并立即启用，不需要手动复制 App ID 与 App Secret。" : undefined}>
          {qq_scan ? <Group>
            <Qq_login_panel ui={ui} login={qq_login} zh={zh} editing={false} busy={busy} can_save={Boolean(draft.name.trim())} on_save={save_qq_login} />
            {qq_mode}
          </Group> : draft.provider === "wechat" ? <Wechat_login_panel power={power} ui={ui} draft={draft} on_saved={finish_create} /> : draft.provider === "feishu" && !manual_credential_mode
            ? feishu_registration?.state === "pending"
              ? <Group>
                <div className="flex flex-col items-center gap-3 py-5">
                  <img
                    src={feishu_registration.qr_data_url}
                    alt="飞书扫码创建应用"
                    className="size-44 shrink-0 rounded-item bg-white p-2 object-contain"
                  />
                  <div className="text-xs text-foreground">用飞书扫描二维码，并在手机上确认创建</div>
                  <div className="max-w-md break-all text-center text-2xs leading-4 text-muted-foreground">{feishu_registration.verification_url}</div>
                </div>
                <Row label="操作" trailing={<Inline><Button disabled={busy} on_click={() => void cancel_feishu_registration()}>取消</Button><Button disabled={busy} on_click={() => void start_feishu_registration()}>重新生成</Button></Inline>} />
              </Group>
              : feishu_registration?.state === "ready"
                ? <Group>
                  <Row label="飞书应用" description="凭据已获取，正在创建并启动 Bot Account。" trailing={<Status tone="success">已授权</Status>} />
                </Group>
                : <Stack>
                {feishu_registration?.error ? <Callout tone="danger">{feishu_registration.error}</Callout> : null}
                <Group>
                  <Row label="飞书应用" description="扫码即可自动创建应用，无需手动到开放平台复制凭据。" trailing={<Button variant="primary" disabled={busy} on_click={() => void start_feishu_registration()}>扫码创建</Button>} />
                  <Row label="手动填写凭据" description="仅在无法扫码，或需要复用已有应用时使用。" trailing={<Switch checked={false} on_checked_change={() => set_manual_credential_mode(true)} aria_label="手动填写飞书凭据" />} />
                </Group>
              </Stack>
            : <Group>
              {draft.provider === "telegram"
                ? <Row label="Bot Token" trailing={<Input type="password" value={draft.bot_token ?? ""} on_value_change={(bot_token) => set_draft({ ...draft, bot_token })} />} />
                : <>
                  <Row label="App ID" trailing={<Input value={draft.app_id ?? ""} on_value_change={(app_id) => set_draft({ ...draft, app_id })} />} />
                  <Row label="App Secret" trailing={<Input type="password" value={draft.app_secret ?? ""} on_value_change={(app_secret) => set_draft({ ...draft, app_secret })} />} />
                </>}
              {draft.provider === "feishu" ? <Row label="API Domain" trailing={<Input value={draft.domain ?? ""} placeholder="https://open.feishu.cn" on_value_change={(domain) => set_draft({ ...draft, domain })} />} /> : null}
              {qq_mode}
              {draft.provider === "feishu" && manual_credential_mode ? <Row label="扫码创建" description="返回扫码方式，由飞书自动颁发凭据。" trailing={<Button on_click={() => set_manual_credential_mode(false)}>返回扫码</Button>} /> : null}
            </Group>}
        </Section>
        <Section title="Default routing" description={zh ? "为每个新外部聊天创建独立的 Channel Session。留空时仅在 City 中 Agent 唯一时自动选用。" : "Each new chat gets a separate Channel Session. Leave blank to use the only Agent in this City."}>
          <Group>
            <Row label="Agent" trailing={<Select value={draft.agent_id ?? ""} options={agent_options} on_value_change={(agent_id) => set_draft({ ...draft, agent_id })} />} />
          </Group>
        </Section>
      </Page>;
    }

    if (!account_id || !detail) {
      return <Page>{error ? <Callout tone="danger">{error}</Callout> : snapshot.accounts.some(item => item.account_id === account_id)
        ? <LoadingState label="正在读取 Bot Account…" /> : <EmptyState title="Bot Account 已不存在" />}</Page>;
    }

    const save_changes = async (message: string) => {
      if (!edit_draft) return;
      const saved = await mutate<MessengerAccountView>("accounts.update", edit_draft, message);
      if (!saved) return;
      const next = account_view_to_draft(saved);
      set_baseline(next);
      set_edit_draft(current => current === edit_draft ? next : current);
    };
    const { account, access } = detail;
    const active_view = view ?? (access.owner_id ? "overview" : "access");
    const configure = async (patch: Partial<Omit<typeof access, "owner_id" | "group_decision">> & { /** null 明确关闭智能参与，省略时保留。 */ group_decision?: typeof access.group_decision | null }) => {
      const { direct_mode, group_mode, user_ids } = access;
      const next = await mutate<typeof access>("access.configure", { account_id, direct_mode, group_mode, user_ids, ...patch },
        zh ? "访问权限已更新" : "Access updated");
      if (next) {
        set_detail(current => current && { ...current, access: next });
        if (patch.user_ids) set_user_id("");
      }
    };
    const pair = async () => {
      const next = await mutate<typeof access>("access.pair", { account_id, code: pairing_code.trim() },
        zh ? "已绑定，可在私聊中发送消息" : "Paired. Send a new message to start chatting.");
      if (next) {
        set_detail(current => current && { ...current, access: next });
        set_view("access");
        set_pairing_code("");
      }
    };
    const access_options = [
      { value: "owner", label: zh ? "仅自己" : "Only me" },
      { value: "selected", label: zh ? "指定用户" : "Selected users" },
      { value: "everyone", label: zh ? "所有人" : "Everyone" },
    ];
    const tabs = [
      { value: "overview", label: zh ? "概览" : "Overview" },
      { value: "settings", label: zh ? "设置" : "Settings" },
      { value: "routing", label: zh ? "路由" : "Routing" },
      { value: "access", label: zh ? "访问权限" : "Access" },
      { value: "conversations", label: zh ? "会话" : "Conversations", count: detail.conversations.length || undefined },
      { value: "reliability", label: zh ? "可靠性" : "Reliability", count: detail.reliability_failures.length || undefined },
      { value: "activity", label: zh ? "活动" : "Activity", count: detail.activity.length || undefined },
    ];
    const remove = async () => {
      const confirmed = await ui.confirm({ title: `删除 ${account.name}？`, description: "Connector 和凭据将被删除，Conversation 数据默认保留。", action: "删除", destructive: true });
      if (!confirmed) return;
      const result = await mutate("accounts.delete", { account_id }, "Bot Account 已删除");
      if (result) { committed.current = true; await ui.close_view?.(); }
    };

    return <Page>
      <Toolbar
        title={account.name}
        description={account_identity(account)}
        leading={<Status tone={status_tone(account.connection_state)}>{status_label(account.connection_state)}</Status>}
        actions={<><Button disabled={busy || !account.enabled} on_click={() => void mutate("accounts.test", { account_id }, "连接测试已完成")}>测试连接</Button><Button disabled={busy || !account.enabled} on_click={() => void mutate("accounts.restart", { account_id }, "Bot 已重连")}>重连</Button><Button variant="destructive" disabled={busy} on_click={() => void remove()}>删除</Button></>}
      />
      <Tabs variant="segmented" value={active_view} label="Bot Account 管理页面" items={tabs} on_value_change={set_view} />
      {error ? <Callout tone="danger">{error}</Callout> : null}
      {account.last_error ? <Callout tone="danger">{account.last_error}</Callout> : null}
      {active_view === "overview" ? <Stack>
        {!access.owner_id ? <Group><Row label={zh ? "尚未绑定本人" : "Not paired"}
          trailing={<Button on_click={() => set_view("access")}>{zh ? "绑定本人" : "Pair account"}</Button>} /></Group> : null}
        <Section title="Connection"><Group>
          <Row label="Status" trailing={<Status tone={status_tone(account.connection_state)}>{status_label(account.connection_state)}</Status>} />
          <Row label="Platform" trailing={provider_label(account.provider)} />
          <Row label="Credentials" trailing={account.credential_configured ? (zh ? "已配置" : "Configured") : (zh ? "未配置" : "Not configured")} />
          {account.app_id ? <Row label="App ID" trailing={account.app_id} /> : null}
          {account.bot_id ? <Row label="微信 Bot" trailing={account.bot_id} /> : null}
          {account.provider === "wechat" ? <Row label="登录" trailing={<Button on_click={() => set_view("settings")}>重新登录</Button>} /> : null}
        </Group></Section>
        <Section title="Default routing"><Group>
          <Row label="Agent" trailing={display_agent(snapshot, account.agent_id)} />
          <Row label="Conversations" trailing={String(detail.conversations.length)} />
        </Group></Section>
      </Stack> : null}
      {active_view === "settings" && edit_draft ? <Stack>
        <Section title="Account" description={zh ? "保存后只重启当前 Bot Connector，其他 Account 不受影响。" : "Saving restarts only this bot's connector."}><Group>
          <Row label="Name" trailing={<Input value={edit_draft.name} on_value_change={(name) => set_edit_draft({ ...edit_draft, name })} />} />
          <Row label="Enabled" trailing={<Switch checked={edit_draft.enabled} on_checked_change={(enabled) => set_edit_draft({ ...edit_draft, enabled })} aria_label="启用 Bot Account" />} />
        </Group></Section>
        <Section title="Credentials" description={account.provider === "wechat" ? undefined : zh ? "密钥不会回显；留空表示保留当前密钥。" : "Secrets are hidden. Leave blank to keep the current secret."}>
          {account.provider === "qq" ? <Group>
            <Row label="App ID" trailing={account.app_id} />
            {!qq_active ? <Row label="App Secret" trailing={<Input type="password" value={edit_draft.app_secret ?? ""} disabled={busy}
              placeholder={zh ? "留空保留当前密钥" : "Leave blank to keep current secret"}
              on_value_change={(app_secret) => set_edit_draft({ ...edit_draft, app_secret })} />} /> : null}
            <Qq_login_panel ui={ui} login={qq_login} zh={zh} editing busy={busy} can_save={!edit_draft.app_secret?.trim()} on_save={save_qq_login} />
          </Group> : account.provider === "wechat" ? <Wechat_login_panel power={power} ui={ui} account_id={account_id} on_saved={() => ui.invalidate()} /> : <Group>
          {edit_draft.provider === "telegram"
            ? <Row label="Bot Token" trailing={<Input type="password" value={edit_draft.bot_token ?? ""} placeholder="留空保留当前 Token" on_value_change={(bot_token) => set_edit_draft({ ...edit_draft, bot_token })} />} />
            : <>
              <Row label="App ID" trailing={<Input value={edit_draft.app_id ?? ""} on_value_change={(app_id) => set_edit_draft({ ...edit_draft, app_id })} />} />
              <Row label="App Secret" trailing={<Input type="password" value={edit_draft.app_secret ?? ""} placeholder="留空保留当前 Secret" on_value_change={(app_secret) => set_edit_draft({ ...edit_draft, app_secret })} />} />
            </>}
          {edit_draft.provider === "feishu" ? <Row label="API Domain" trailing={<Input value={edit_draft.domain ?? ""} placeholder="https://open.feishu.cn" on_value_change={(domain) => set_edit_draft({ ...edit_draft, domain })} />} /> : null}
        </Group>}</Section>
        <div><Button variant="primary" disabled={busy || qq_active} on_click={() => void save_changes(zh ? "Bot Account 已更新" : "Bot Account updated")}>{zh ? "保存并应用" : "Save and apply"}</Button></div>
      </Stack> : null}
      {active_view === "routing" ? <Section title="Default routing" description="只影响之后首次建立的 Conversation；已有 Conversation 保持自己的路由。"><Group>
        <Row label="Agent" trailing={<Select value={edit_draft?.agent_id ?? account.agent_id ?? ""} options={agent_options} on_value_change={(agent_id) => set_edit_draft({ ...(edit_draft ?? account_view_to_draft(account)), agent_id })} />} />
        <Row label="Apply" trailing={<Button variant="primary" disabled={busy || !edit_draft} on_click={() => void save_changes("默认路由已更新")}>保存默认路由</Button>} />
      </Group></Section> : null}
      {active_view === "access" ? <Stack>
        <Section title={zh ? "访问权限" : "Access"}>
          <Group>
            {access.owner_id ? <Row label={zh ? "本人" : "Owner"} trailing={access.owner_id} /> : <Row
              label={zh ? "绑定本人" : "Pair account"}
              description={zh ? "私聊 Bot 发送 /pair，输入自己收到的配对码。" : "Send /pair to the bot in private and enter your own code."}
              trailing={<Inline>
                <Input value={pairing_code} placeholder={zh ? "配对码" : "Pairing code"} on_value_change={set_pairing_code} />
                <Button variant="primary" disabled={busy || !pairing_code.trim()} on_click={() => void pair()}>{zh ? "绑定" : "Pair"}</Button>
              </Inline>} />}
            <Row label={zh ? "私聊权限" : "Private chats"} trailing={<Select value={access.direct_mode}
              disabled={busy} options={access_options} on_value_change={direct_mode => {
                if (is_messenger_access_mode(direct_mode)) void configure({ direct_mode });
              }} />} />
            {account.provider !== "wechat" ? <Row label={zh ? "群聊权限" : "Group chats"} trailing={<Select
              value={access.group_mode} disabled={busy} options={[{ value: "disabled", label: zh ? "关闭" : "Off" }, ...access_options]}
              on_value_change={group_mode => {
                if (group_mode === "disabled" || is_messenger_access_mode(group_mode)) void configure({ group_mode });
              }} />} /> : null}
            {account.provider === "qq" && access.group_mode !== "disabled" ? <Group_participation_settings
              key={account.account_id} power={power} ui={ui} zh={zh} busy={busy} selected={access.group_decision}
              change={group_decision => configure({ group_decision })} /> : null}
            {access.direct_mode === "selected" || access.group_mode === "selected" ? <>
              {access.user_ids.map(id => <Row key={id} label={id} trailing={<Button disabled={busy}
                on_click={() => void configure({ user_ids: access.user_ids.filter(item => item !== id) })}>{zh ? "移除" : "Remove"}</Button>} />)}
              <Row label={zh ? "添加用户" : "Add user"}
                description={access.direct_mode === "selected" && access.group_mode === "selected"
                  ? (zh ? "私聊和群聊共用此名单。" : "Private and group chats share this list.") : undefined}
                trailing={<Inline>
                <Input value={user_id} placeholder={zh ? "平台用户 ID" : "Platform user ID"} on_value_change={set_user_id} />
                <Button disabled={busy || !user_id.trim() || user_id.trim() === access.owner_id || access.user_ids.includes(user_id.trim())}
                  on_click={() => void configure({ user_ids: [...access.user_ids, user_id.trim()] })}>{zh ? "添加" : "Add"}</Button>
              </Inline>} />
            </> : null}
          </Group>
        </Section>
        <Messenger_interaction_management zh={zh} power={power} ui={ui} detail={detail} agents={snapshot.agents} />
      </Stack> : null}
      {active_view === "conversations" ? <Section title="Conversations" description="每个外部聊天及话题拥有独立的 Channel Session，历史与 Agent 主对话分开。">
        {detail.conversations.length ? <Stack>{detail.conversations.map((conversation) => <Group key={conversation.conversation_id} label={conversation.title || conversation.external_chat_id}>
          <Row label="Type" trailing={conversation.chat_type} />
          {visible && account.provider === "qq" && conversation.chat_type === "group" ?
            <Qq_group_permission power={power} ui={ui} account_id={account.account_id}
              conversation_id={conversation.conversation_id} enabled={account.enabled} /> : null}
          <Row label="Agent" trailing={<Select value={conversation.agent_id} options={agent_options} on_value_change={(agent_id) => void mutate("conversations.update_route", { conversation_id: conversation.conversation_id, agent_id }, "Conversation Agent 已更新")} />} />
          <Row label="Session" trailing={conversation.session_id} />
          <Row label="Status" trailing={<Switch checked={conversation.status === "active"} on_checked_change={(active) => void mutate("conversations.set_status", { conversation_id: conversation.conversation_id, status: active ? "active" : "paused" }, active ? "Conversation 已恢复" : "Conversation 已暂停")} aria_label="Conversation active" />} />
          <Row label="Session actions" trailing={<Button disabled={busy} on_click={() => void mutate("conversations.reset_session", { conversation_id: conversation.conversation_id }, "Conversation Session 已重置")}>新建 Session</Button>} />
        </Group>)}</Stack> : <EmptyState title="还没有 Conversation" description="Bot 收到第一条允许访问的消息后会自动创建。" />}
      </Section> : null}
      {active_view === "reliability" ? <Section title="Failed messages" description={account.provider === "wechat" || account.provider === "qq"
        ? (zh ? "投递未确认时请先核对对端是否收到，再决定是否重试。" : "Check with the recipient before retrying an unconfirmed delivery.")
        : (zh ? "达到自动重试上限的 Inbox/Outbox 会停在这里，确认后可以人工重试。" : "You can retry messages here after automatic retries stop.")}>
        {detail.reliability_failures.length ? <Group>{detail.reliability_failures.map((failure) => <Row
          key={`${failure.direction}:${failure.item_id}`}
          label={`${failure.direction.toUpperCase()} · ${failure.item_id}`}
          description={`${failure.error} · 已尝试 ${failure.attempt_count} 次 · ${new Date(failure.updated_at).toLocaleString()}`}
          trailing={<Button disabled={busy} on_click={() => void mutate("reliability.retry", { account_id, direction: failure.direction, item_id: failure.item_id }, "消息已重新加入队列")}>重试</Button>}
        />)}</Group> : <EmptyState title="没有失败任务" description="当前可靠消息队列运行正常。" />}
      </Section> : null}
      {active_view === "activity" ? <Section title="Activity" description="这里只展示运行诊断，不复制完整 Session 对话。">
        {detail.activity.length ? <Group>{detail.activity.map((activity) => <Row key={activity.activity_id} label={activity.type} description={new Date(activity.created_at).toLocaleString()} />)}</Group> : <EmptyState title="暂无 Activity" />}
      </Section> : null}
    </Page>;
}


/** 返回一个新建 Account 的空草稿。 */
function empty_draft(provider: MessengerProvider = "telegram"): MessengerAccountDraft {
  return {
    name: "",
    provider,
    enabled: true,
    agent_id: "",
    ...(provider === "telegram" ? { bot_token: "" } : provider === "feishu" || provider === "qq" ? { app_id: "", app_secret: "" } : {}),
    ...(provider === "feishu" ? { domain: "" } : {}),
  };
}

/** 把不含密钥的 Account View 转成安全编辑草稿。 */
function account_view_to_draft(account: MessengerAccountView): MessengerAccountDraft {
  return {
    account_id: account.account_id,
    name: account.name,
    provider: account.provider,
    enabled: account.enabled,
    agent_id: account.agent_id,
    ...(account.provider === "telegram" ? { bot_token: "" } : account.provider === "feishu" || account.provider === "qq" ? {
      app_id: account.app_id ?? "",
      app_secret: "",
    } : {}),
    ...(account.provider === "feishu" ? { domain: account.domain ?? "" } : {}),
  };
}

/** 平台下拉选项。 */
function provider_options(): Array<{ readonly value: MessengerProvider; readonly label: string }> {
  return [
    { value: "telegram", label: "Telegram" },
    { value: "feishu", label: chinese_ui() ? "飞书" : "Feishu" },
    { value: "wechat", label: chinese_ui() ? "微信" : "WeChat" },
    { value: "qq", label: "QQ" },
  ];
}

/** 从创建标签读取受支持的平台，未知值回退到 Telegram。 */
function read_provider(value: PowerJsonValue | undefined): MessengerProvider {
  const provider = read_text(value);
  return provider === "feishu" || provider === "wechat" || provider === "qq" ? provider : "telegram";
}

/** 平台用户可见名称。 */
function provider_label(provider: MessengerProvider): string {
  if (provider === "telegram") return "Telegram";
  if (provider === "qq") return "QQ";
  return provider === "wechat" ? (chinese_ui() ? "微信" : "WeChat") : "Feishu / Lark";
}

/** 同名 QQ 机器人通过公开 App ID 区分。 */
function account_identity(account: MessengerAccountView): string {
  return account.provider === "qq" && account.app_id ? `QQ · ${account.app_id}` : provider_label(account.provider);
}

/** Desktop 将用户选定的界面语言同步到根文档；独立视图没有 locale 属性。 */
function chinese_ui(): boolean {
  return typeof document === "undefined" || /^zh(?:-|$)/i.test(document.documentElement.lang || "zh");
}

/** 状态用户可见名称。 */
function status_label(state: MessengerAccountView["connection_state"]): string {
  const zh = chinese_ui();
  if (state === "connected") return zh ? "已连接" : "Connected";
  if (state === "connecting") return zh ? "连接中" : "Connecting";
  if (state === "error") return zh ? "错误" : "Error";
  if (state === "disabled") return zh ? "已停用" : "Disabled";
  return zh ? "未连接" : "Disconnected";
}

/** 把连接状态映射到宿主 Status 语义。 */
function status_tone(state: MessengerAccountView["connection_state"]): "success" | "warning" | "danger" | "muted" {
  if (state === "connected") return "success";
  if (state === "connecting") return "warning";
  if (state === "error") return "danger";
  return "muted";
}

/**
 * 显示 Agent 名称并保留稳定 ID。
 *
 * 说明（中文）
 * - 未配置时返回显式文案，避免界面出现空白而让人误以为已绑定。
 */
function display_agent(snapshot: MessengerDesktopSnapshot, agent_id: string | undefined): string {
  const value = String(agent_id ?? "").trim();
  if (!value) return chinese_ui() ? "未配置 · 仅唯一 Agent 时自动选用" : "Not configured · Auto-selects a single Agent";
  const agent = snapshot.agents.find((item) => item.agent_id === value);
  return agent ? `${agent.name} · ${value}` : value;
}

/** 读取 Power 路由字符串。 */
function read_text(value: PowerJsonValue | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

/** 把未知错误转成用户可见文本。 */
function to_error_message(reason: unknown): string {
  const message = reason instanceof Error ? reason.message : String(reason);
  if (chinese_ui()) {
    if (message.includes("QQ Bot already exists")) return "此 QQ 机器人已绑定，请在原账号中更新密钥";
    if (message.includes("QQ App ID must be numeric")) return "QQ App ID 只能包含数字";
    if (message.includes("QQ login expired")) return "扫码已过期，请重新扫码";
    if (message.includes("QQ Bot changed or removed")) return "原 QQ 账号已更改或删除";
  }
  return message;
}
