/** Web 分类设置：每页集中展示当前类别的全部 Provider，页面切换保留草稿，保存仅影响当前分类。 */
import { useId } from "react";
import type { PowerMainviewComponentProps } from "@downcity/city/power/react";
import type { WebCredentialTarget, WebConfigTestResult } from "../types/WebPowerConfig.js";
import { WebSecretRow } from "./WebCapabilityParts.js";
import { WebProviderRow } from "./WebProviderRow.js";
import { WebBrowserProviderRow } from "./WebBrowserProviderRow.js";
import { use_web_settings, type WebRendererOptions } from "./use_web_settings.js";
import { read_web_category, web_categories, web_console_input, PROVIDER_OPTIONS } from "./WebSettingsOptions.js";
import { web_credentials, type WebSecretKey, type WebSettingsDraft } from "./WebSettingsModel.js";

/** 页面只调用受信宿主配置 actions，不执行搜索、打开网页或启动浏览器。 */
export function WebSettingsPage(props: PowerMainviewComponentProps & {
  /** 宿主导航保护，缺省宿主仍保留刷新关闭的浏览器提示。 */ options: WebRendererOptions;
}) {
  const { power, ui } = props;
  const { Page, Section, Group, Row, Switch, Select, Input, Button, Callout, Inline, ItemMenu, LoadingState } = ui.components;
  const provider_group = useId();
  const category = read_web_category(props.navigation.route.capability);
  const form = use_web_settings(props, props.options, category);
  const { snapshot, draft, busy, dirty } = form;
  const locked = !!busy;
  const open_console = async (target: WebCredentialTarget) => {
    try {
      const result = await power.invoke<WebConfigTestResult>("web.config.open_console", web_console_input(target));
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
  const content_style = { width: "100%", maxWidth: "48rem", minWidth: 0, marginInline: "auto", padding: "2.5rem 2rem 3rem", boxSizing: "border-box" as const };
  if (!snapshot || !draft) return <Page layout="detail"><div style={content_style}>
    {form.error ? <Callout tone="danger">{form.error}<Button on_click={form.refresh}>重新读取</Button></Callout> : <LoadingState label="正在读取 Web 配置…" />}
  </div></Page>;
  const label = web_categories.find((item) => item.key === category)!.label;
  const capability = category !== "general" ? draft.capabilities[category] : undefined;
  return <Page layout="detail"><div style={{ ...content_style, display: "flex", flexDirection: "column", gap: "1.25rem" }}>
    <header style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: ".75rem" }}>
      <Inline><h1 style={{ margin: 0, fontSize: "var(--text-lg, 1.125rem)", fontWeight: 600 }}>{label}</h1>
        {category !== "general" && capability ? <Switch aria_label={`启用${label}`} checked={capability.enabled} disabled={locked}
          on_checked_change={(enabled) => form.update({ ...draft, capabilities: { ...draft.capabilities, [category]: { ...capability, enabled } } })} /> : null}
      </Inline>
      <Inline>{dirty ? <Button variant="primary" disabled={locked || form.loading} on_click={() => void form.save()}>{form.saving ? "保存中…" : "保存"}</Button> : null}
        <ItemMenu label="Web 设置操作" actions={[
          ...(category !== "general" ? [{ action_id: "test", label: busy === category ? "测试中…" : dirty ? "保存并测试" : "测试连接", disabled: locked || !capability?.enabled || form.loading, on_select: () => void form.test(category) }] : []),
          { action_id: "refresh", label: "刷新", disabled: locked, on_select: form.refresh },
        ]} />
      </Inline>
    </header>
    {form.error ? <Callout tone="danger">{form.error}</Callout> : null}
    {snapshot.warnings.length ? <Callout tone="warning">{snapshot.warnings.join("；")}</Callout> : null}
    {category !== "general" && capability ? <>
      <div role="radiogroup" aria-label={`${label}服务商`}><Group>
        {PROVIDER_OPTIONS[category].map((provider) => {
          const select = () => form.update({ ...draft, capabilities: { ...draft.capabilities, [category]: { ...capability, provider: provider.value } } });
          if (category === "browser" && (provider.value === "local" || provider.value === "cdp")) return <WebBrowserProviderRow key={`${category}:${provider.value}`} value={provider.value === "local" ? "local" : "cdp"} label={provider.label}
            group_name={provider_group} selected={capability.provider === provider.value} disabled={locked} on_select={select} components={ui.components}
            input_value={provider.value === "local" ? draft.browser_executable_path : draft.cdp_url}
            on_value_change={(value) => update_text(provider.value === "local" ? "browser_executable_path" : "cdp_url", value)} />;
          const secret = provider.credential;
          if (!secret) return <WebProviderRow key={`${category}:${provider.value}`} value={provider.value} label={provider.label} group_name={provider_group}
            selected={capability.provider === provider.value} disabled={locked} on_select={select} components={ui.components}
            description={provider.value === "auto" && capability.provider === "auto" ? "按 Tavily、Exa、DeepSeek、Context.dev 顺序选择已配置的服务商。" : undefined} />;
          const field = web_credentials.find((item) => item.key === secret)!;
          return <WebSecretRow key={`${category}:${provider.value}`} label={provider.label} provider_value={provider.value} group_name={provider_group}
            selected={capability.provider === provider.value} select={select} configured={snapshot.config[field.configured]} value={draft.secrets[secret].value} cleared={draft.secrets[secret].clear} disabled={locked}
            saving={form.saving && (!!draft.secrets[secret].value || draft.secrets[secret].clear)} commit_revision={form.secret_commits[secret] ?? 0}
            cancel={() => update_secret(secret, { value: "", clear: false })} set_value={(value) => update_secret(secret, { value })} clear={() => update_secret(secret, { clear: true })} restore={() => update_secret(secret, { clear: false })}
            target={secret} on_open_console={(target) => void open_console(target)} components={ui.components} />;
        })}
        {category === "browser" ? <Row label="默认 URL" trailing={<Input fill value={draft.default_url} disabled={locked} placeholder="about:blank" on_value_change={(value) => update_text("default_url", value)} />} /> : null}
      </Group></div>
      {form.test_results[category] ? <p role="status" style={{ margin: 0, fontSize: "var(--text-xs, .75rem)", color: form.test_results[category]!.success ? "var(--muted-foreground)" : "var(--destructive)" }}>{form.test_results[category]!.message}</p> : null}
    </> : <>
      <Section title="参数" surface={false}><Group>
        <Row label="操作超时（ms）" trailing={<Input type="number" minimum={1000} maximum={60000} value={draft.timeout_ms} disabled={locked} on_value_change={(value) => update_text("timeout_ms", value)} />} />
        <Row label="观察字符上限" trailing={<Input type="number" minimum={1} maximum={100000} value={draft.max_observation_chars} disabled={locked} on_value_change={(value) => update_text("max_observation_chars", value)} />} />
      </Group></Section>
      {snapshot.config_path ? <Section title="配置文件" surface={false}><Group><Row label="配置文件" description={snapshot.config_path} trailing={<Button disabled={locked} on_click={() => void reveal_config()}>打开所在目录</Button>} /></Group></Section> : null}
    </>}
    {category === "browser" && capability?.provider === "kernel" ? <Section title="Kernel" surface={false}><Group>
      <Row label="无头模式" trailing={<Switch aria_label="Kernel 无头模式" checked={draft.kernel_headless} disabled={locked}
        on_checked_change={(kernel_headless) => form.update({ ...draft, kernel_headless })} />} />
      <Row label="自动验证码" trailing={<Switch aria_label="Kernel 自动验证码" checked={draft.kernel_captcha_solver} disabled={locked}
        on_checked_change={(kernel_captcha_solver) => form.update({ ...draft, kernel_captcha_solver, kernel_proxy_mode: kernel_captcha_solver ? draft.kernel_proxy_mode : "direct" })} />} />
      <Row label="代理" description="默认 ISP 代理需开启自动验证码。" trailing={<Select value={draft.kernel_proxy_mode} disabled={locked || !draft.kernel_captcha_solver}
        options={[{ value: "direct", label: "直连" }, { value: "default", label: "默认 ISP" }]}
        on_value_change={(value) => form.update({ ...draft, kernel_proxy_mode: value === "default" ? "default" : "direct" })} />} />
    </Group></Section> : null}
    {category === "browser" && form.sessions?.sessions.length ? <Section title="浏览器会话" surface={false}><Group>
      {form.sessions.sessions.map((session) => <Row key={session.session_id} label={session.title || "未命名页面"} description={session.url} />)}
    </Group>{form.session_error ? <p role="status" style={{ margin: 0, fontSize: "var(--text-xs, .75rem)", color: "var(--muted-foreground)" }}>{form.session_error}</p> : null}</Section> : null}
  </div></Page>;
}
