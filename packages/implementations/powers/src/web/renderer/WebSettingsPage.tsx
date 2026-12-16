/** Web 设置：能力分组各自选择服务商与测试，页面工具栏统一保存和刷新整份配置。 */
import { useId } from "react";
import type { PowerMainviewComponentProps } from "@downcity/city/power/react";
import type { WebCredentialTarget, WebConfigTestResult } from "../types/WebPowerConfig.js";
import { WebSecretRow } from "./WebCapabilityParts.js";
import { WebProviderRow } from "./WebProviderRow.js";
import { WebBrowserProviderRow } from "./WebBrowserProviderRow.js";
import { use_web_settings, type WebRendererOptions } from "./use_web_settings.js";
import { web_capabilities, PROVIDER_OPTIONS } from "./WebSettingsOptions.js";
import type { WebSecretKey, WebSettingsDraft } from "./WebSettingsModel.js";

/** 页面只调用受信宿主配置 actions，不执行搜索、打开网页或启动浏览器。 */
export function WebSettingsPage(props: PowerMainviewComponentProps & {
  /** 宿主导航保护，缺省宿主仍保留刷新关闭的浏览器提示。 */ options: WebRendererOptions;
}) {
  const { power, ui } = props;
  const { Page, Section, Group, Row, Switch, Select, Input, Button, Callout, ItemMenu, LoadingState, Status, Stack } = ui.components;
  const form_id = useId();
  const form = use_web_settings(props, props.options);
  const { snapshot, draft, busy, dirty } = form;
  const locked = !!busy;
  const open_console = async (target: WebCredentialTarget) => {
    try {
      const result = await power.invoke<WebConfigTestResult>("web.config.open_console", { target });
      if (!result.success) ui.toast({ type: "error", message: "暂时无法打开服务商控制台" });
    }
    catch { ui.toast({ type: "error", message: "暂时无法打开服务商控制台" }); }
  };
  const reveal_config = async () => {
    try {
      const result = await power.invoke<WebConfigTestResult>("web.config.reveal_file");
      ui.toast({ type: result.success ? "success" : "error", message: result.success ? "已打开配置目录" : "暂时无法打开配置目录" });
    }
    catch { ui.toast({ type: "error", message: "暂时无法打开配置目录" }); }
  };
  const update_text = (key: "cdp_url" | "browser_executable_path" | "default_url" | "timeout_ms" | "max_observation_chars", value: string) => {
    if (draft) form.update({ ...draft, [key]: value });
  };
  const update_secret = (key: WebSecretKey, patch: Partial<WebSettingsDraft["secrets"][WebSecretKey]>) => {
    if (draft) form.update({ ...draft, secrets: { ...draft.secrets, [key]: { ...draft.secrets[key], ...patch } } });
  };
  const content_style = { width: "100%", maxWidth: "48rem", minWidth: 0, marginInline: "auto", padding: "1.5rem clamp(1rem, 4%, 2rem) 3rem", boxSizing: "border-box" as const };
  if (!snapshot || !draft) return <Page layout="detail"><div style={content_style}>
    {form.error ? <Callout tone="danger">{form.error}<Button on_click={form.refresh}>重新读取</Button></Callout> : <LoadingState label="正在读取 Web 配置…" />}
  </div></Page>;
  const header_actions = <>
    {dirty && <Button variant="primary" disabled={locked || form.loading} on_click={() => void form.save()}>{form.saving ? "保存中…" : "保存"}</Button>}
    <ItemMenu label="联网设置操作" actions={[{ action_id: "refresh", label: "刷新", disabled: locked || form.loading, on_select: form.refresh }]} />
  </>;
  return <Page layout="detail" header_actions={header_actions}><div style={{ ...content_style, display: "flex", flexDirection: "column", gap: "1.25rem" }}>
    {form.error ? <Callout tone="danger">{form.error}</Callout> : null}
    {snapshot.warnings.length ? <Callout tone="warning">{snapshot.warnings.join("；")}</Callout> : null}
    {web_capabilities.map(({ key, label }) => {
      const capability = draft.capabilities[key];
      const provider_group = `${form_id}-${key}`;
      const result = form.test_results[key];
      const test_label = busy === key && !form.saving ? "测试中…" : dirty ? "保存全部并测试" : "测试连接";
      return <Section key={key} surface={false} title={label} action={<>
        {busy === key && !form.saving ? <Status>测试中…</Status> : null}
        {capability.enabled && <ItemMenu label={`${label}操作`} reveal_on_hover actions={[
          { action_id: "test", label: test_label, disabled: locked || form.loading, on_select: () => form.test(key) },
        ]} />}
        <Switch aria_label={`启用${label}`} checked={capability.enabled} disabled={locked}
          on_checked_change={(enabled) => form.update({ ...draft, capabilities: { ...draft.capabilities, [key]: { ...capability, enabled } } })} />
      </>}>
        <Stack>
          <div role="radiogroup" aria-label={`${label}服务商`}><Group>
            {PROVIDER_OPTIONS[key].map((provider) => {
              const select = () => form.update({ ...draft, capabilities: { ...draft.capabilities, [key]: { ...capability, provider: provider.value } } });
              const row = { label: provider.label, group_name: provider_group, selected: capability.provider === provider.value, disabled: locked, components: ui.components };
              if (key === "browser" && (provider.value === "local" || provider.value === "cdp")) {
                const input = provider.value === "local" ? "browser_executable_path" : "cdp_url";
                return <WebBrowserProviderRow key={provider.value} {...row} value={provider.value} on_select={select}
                  input_value={draft[input]} saved_value={snapshot.config[input]} on_value_change={(value) => update_text(input, value)} />;
              }
              const secret = provider.credential;
              if (!secret) return <WebProviderRow key={provider.value} {...row} value={provider.value} on_select={select}
                description={provider.value === "auto" && row.selected ? "按 Tavily、Exa、DeepSeek、Context.dev 顺序选择已配置的服务商。" : undefined} />;
              const { value, clear } = draft.secrets[secret];
              return <WebSecretRow key={provider.value} {...row} provider_value={provider.value} select={select}
                configured={snapshot.config[`${secret}_configured`]} value={value} cleared={clear}
                saving={form.saving && (!!value || clear)} commit_revision={form.secret_commits[secret] ?? 0}
                cancel={() => update_secret(secret, { value: "", clear: false })} set_value={(value) => update_secret(secret, { value })} clear={() => update_secret(secret, { clear: true })} restore={() => update_secret(secret, { clear: false })}
                target={secret} on_open_console={open_console} />;
            })}
          </Group></div>
          {result ? <p role="status" style={{ margin: 0, fontSize: "var(--text-xs, .75rem)", color: result.success ? "var(--muted-foreground)" : "var(--destructive)" }}>{result.message}</p> : null}
          {key === "browser" ? <>
            <Group>
              <Row label="默认 URL" trailing={<Input fill value={draft.default_url} disabled={locked} placeholder="about:blank" on_value_change={(value) => update_text("default_url", value)} />} />
            </Group>
            {capability.provider === "kernel" ? <Group label="Kernel">
              <Row label="无头模式" trailing={<Switch aria_label="Kernel 无头模式" checked={draft.kernel_headless} disabled={locked}
                on_checked_change={(kernel_headless) => form.update({ ...draft, kernel_headless })} />} />
              <Row label="自动验证码" trailing={<Switch aria_label="Kernel 自动验证码" checked={draft.kernel_captcha_solver} disabled={locked}
                on_checked_change={(kernel_captcha_solver) => form.update({ ...draft, kernel_captcha_solver, kernel_proxy_mode: kernel_captcha_solver ? draft.kernel_proxy_mode : "direct" })} />} />
              <Row label="代理" description="默认 ISP 代理需开启自动验证码。" trailing={<Select value={draft.kernel_proxy_mode} disabled={locked || !draft.kernel_captcha_solver}
                options={[{ value: "direct", label: "直连" }, { value: "default", label: "默认 ISP" }]}
                on_value_change={(value) => form.update({ ...draft, kernel_proxy_mode: value === "default" ? "default" : "direct" })} />} />
            </Group> : null}
            {form.sessions?.sessions.length ? <Group label="浏览器会话">
              {form.sessions.sessions.map((session) => <Row key={session.session_id} label={session.title || "未命名页面"} description={session.url} />)}
            </Group> : null}
            {form.session_error ? <Status>{form.session_error}</Status> : null}
          </> : null}
        </Stack>
      </Section>;
    })}
    <Section title="通用" surface={false}>
      <Group>
        <Row label="操作超时（ms）" trailing={<Input type="number" minimum={1000} maximum={60000} value={draft.timeout_ms} disabled={locked} on_value_change={(value) => update_text("timeout_ms", value)} />} />
        <Row label="观察字符上限" trailing={<Input type="number" minimum={1} maximum={100000} value={draft.max_observation_chars} disabled={locked} on_value_change={(value) => update_text("max_observation_chars", value)} />} />
        {snapshot.config_path ? <Row label="配置文件" description={snapshot.config_path} trailing={<Button disabled={locked} on_click={() => void reveal_config()}>打开所在目录</Button>} /> : null}
      </Group>
    </Section>
  </div></Page>;
}
