/**
 * Email Block 工作区入口。完整账号列表打开独立邮件与设置视图。
 * 所有业务动作显式使用用户选择的 Agent；Desktop 通过工厂注入原生 Chat 导航。
 */
import { useEffect, useState } from "react";
import { define_block_renderer } from "@downcity/city/block/react";
import type {
  BlockMainviewComponentProps,
  BlockRendererUi,
  BlockViewComponentProps,
} from "@downcity/city/block/react";
import type {
  EmailAgentSnapshot,
  EmailConfigSnapshot,
  EmailRendererOptions,
  EmailMessageView,
} from "../types/EmailDesktop.js";
import { EmailCompose } from "./EmailCompose.js";
import { EmailMessage, EmailReader } from "./EmailMessage.js";
import { EmailTabs, use_email_scope } from "./EmailTabs.js";
import { EmailInbox } from "./EmailInbox.js";
import { EmailSettings } from "./EmailSettings.js";
import { email_error } from "./EmailShared.js";
import { EMAIL_ACTIVITY_RENDERER } from "./EmailActivity.js";

/** 账号是收件箱的稳定身份，Agent 选择与文件夹筛选留在这个标签里。 */
function open_account(ui: BlockRendererUi, account_id: string, title: string) {
  ui.open_view({
    view_id: "email_account",
    resource_key: account_id,
    title,
    input: { account_id },
  });
}

/** 新建表单使用独立的单例身份，不与任意账号的设置冲突。 */
function open_create(ui: BlockRendererUi) {
  ui.open_view({
    view_id: "email_create",
    resource_key: "create",
    title: "添加邮箱",
    input: {},
  });
}

/** 账号列表只展示配置，不触发联网收取，也不自行推断连接状态。 */
function Email_accounts({ block, ui }: BlockMainviewComponentProps) {
  const {
    Button,
    Callout,
    EmptyState,
    LoadingState,
    Page,
    List,
    CreateMenu,
    ListItem,
    ListSection,
  } = ui.components;
  const [snapshot, set_snapshot] = useState<EmailConfigSnapshot>();
  const [error, set_error] = useState("");
  const [revision, set_revision] = useState(0);
  useEffect(() => {
    let disposed = false;
    set_error("");
    void block
      .invoke<EmailConfigSnapshot>("email.config.read")
      .then((next) => {
        if (!disposed) set_snapshot(next);
      })
      .catch((reason) => {
        if (!disposed) set_error(email_error(reason));
      });
    return () => {
      disposed = true;
    };
  }, [block, ui.revision, revision]);
  return (
    <Page>
      <List
        actions={
          <CreateMenu
            label="添加邮箱"
            actions={[
              {
                action_id: "create",
                label: "添加邮箱",
                on_select: () => open_create(ui),
              },
            ]}
          />
        }
      >
        <ListSection label="邮箱账号">
          {snapshot?.accounts.map((account) => (
            <ListItem
              key={account.id}
              label={account.label}
              description={account.address}
              on_select={() => open_account(ui, account.id, account.label)}
            />
          ))}
          {!snapshot && !error ? (
            <LoadingState label="正在读取邮箱账号…" />
          ) : null}
          {snapshot && !snapshot.accounts.length ? (
            <EmptyState size="compact" title="还没有邮箱账号" />
          ) : null}
        </ListSection>
        {error ? (
          <Callout tone="danger">
            {error}
            <Button on_click={() => set_revision((value) => value + 1)}>
              重试
            </Button>
          </Callout>
        ) : null}
      </List>
    </Page>
  );
}

/** 独立账号视图先选执行身份，再挂载该身份和账号拥有的邮箱工作区。 */
function Email_account({
  block,
  input,
  ui,
  tabs,
}: BlockViewComponentProps & {
  /** 收件箱与独立详情、写信标签共用的临时下载和标记。 */
  tabs: EmailTabs;
}) {
  const [agent_id, set_agent_id] = useState("");
  const {
    Button,
    Callout,
    EmptyState,
    Field,
    Inline,
    LoadingState,
    Page,
    Select,
  } = ui.components;
  const [snapshot, set_snapshot] = useState<EmailConfigSnapshot>();
  const [agents, set_agents] = useState<EmailAgentSnapshot>();
  const [error, set_error] = useState("");
  const [revision, set_revision] = useState(0);
  useEffect(() => {
    let disposed = false;
    set_error("");
    void Promise.all([
      block.invoke<EmailConfigSnapshot>("email.config.read"),
      block.invoke<EmailAgentSnapshot["agents"]>("email.agents"),
    ])
      .then(([config, agent_snapshot]) => {
        if (disposed) return;
        set_snapshot(config);
        set_agents({ agents: agent_snapshot });
      })
      .catch((reason) => {
        if (!disposed) set_error(email_error(reason));
      });
    return () => {
      disposed = true;
    };
  }, [block, ui.revision, revision]);
  const account = snapshot?.accounts.find(
    (item) => item.id === input.account_id,
  );
  if (error)
    return (
      <Page>
        <Callout tone="danger">{error}</Callout>
        <Button on_click={() => set_revision((value) => value + 1)}>
          重试
        </Button>
      </Page>
    );
  if (!snapshot || !agents)
    return <LoadingState label="正在读取 Email 工作区…" />;
  if (!account)
    return (
      <Page>
        <EmptyState title="邮箱账号已被移除" />
      </Page>
    );
  const selected_agent = agents.agents.some(
    (agent) => agent.agent_id === agent_id,
  );
  const scope_control = (
    <Inline>
      <Button
        on_click={() =>
          ui.open_view({
            view_id: "email_settings",
            resource_key: account.id,
            title: "邮箱设置",
            input: { account_id: account.id },
          })
        }
      >
        邮箱设置
      </Button>
      <Field label="执行 Agent">
        <Select
          value={selected_agent ? agent_id : ""}
          options={[
            { value: "", label: "选择执行邮件操作的 Agent", disabled: true },
            ...agents.agents.map((agent) => ({
              value: agent.agent_id,
              label: agent.name,
            })),
          ]}
          on_value_change={set_agent_id}
        />
      </Field>
    </Inline>
  );
  return selected_agent ? (
    <EmailInbox
      key={JSON.stringify([account.id, agent_id])}
      block={block}
      ui={ui}
      agent_id={agent_id}
      account={account}
      scope_control={scope_control}
      tabs={tabs}
    />
  ) : (
    <Page>
      {scope_control}
      <EmptyState
        title={
          agents.agents.length
            ? "选择 Agent 后读取邮件"
            : "请先为 Agent 启用 Email Block"
        }
      />
    </Page>
  );
}

/** 草稿只在首次加载时读取发件账号；普通标签切换和其他账号的保存不会重建表单。 */
function Email_draft({
  block,
  input,
  ui,
  tabs,
  reply,
  options,
}: BlockViewComponentProps & {
  /** 同一账号和 Agent 标签之间共享下载记录。 */
  tabs: EmailTabs;
  /** 回复标签自行读取的原邮件，写新邮件时没有该值。 */
  reply?: EmailMessageView;
  /** Desktop 在工厂注入的真实会话导航。 */
  options?: EmailRendererOptions;
}) {
  const { Button, Callout, LoadingState, Page } = ui.components;
  const account_id =
    typeof input.account_id === "string" ? input.account_id : "";
  const agent_id = typeof input.agent_id === "string" ? input.agent_id : "";
  const scope = use_email_scope(tabs, account_id, agent_id);
  const [account, set_account] =
    useState<EmailConfigSnapshot["accounts"][number]>();
  const [error, set_error] = useState("");
  const [revision, set_revision] = useState(0);
  useEffect(() => {
    if (account) return;
    let disposed = false;
    set_error("");
    void block
      .invoke<EmailConfigSnapshot>("email.config.read")
      .then((snapshot) => {
        if (disposed) return;
        const current = snapshot.accounts.find(
          (entry) => entry.id === account_id,
        );
        if (!current || !agent_id) throw new Error("发件账号或 Agent 不可用");
        set_account(current);
      })
      .catch((reason) => {
        if (!disposed) set_error(email_error(reason));
      });
    return () => {
      disposed = true;
    };
  }, [account, account_id, agent_id, block, revision]);
  if (error)
    return (
      <Page>
        <Callout tone="danger">{error}</Callout>
        <Button on_click={() => set_revision((value) => value + 1)}>
          重试
        </Button>
      </Page>
    );
  if (!account) return <LoadingState label="正在读取发件账号…" />;
  return (
    <EmailCompose
      block={block}
      ui={ui}
      agent_id={agent_id}
      account={account}
      reply={reply}
      attachments={scope?.downloads ?? []}
      open_session={options?.open_session}
      on_close={() => void ui.close_view?.()}
    />
  );
}

/** Desktop 使用该工厂注入会话导航，保持 Block 与具体宿主解耦。 */
export function create_email_block_renderer(options?: EmailRendererOptions) {
  const tabs = new EmailTabs();
  return define_block_renderer({
    activity: EMAIL_ACTIVITY_RENDERER,
    mainview: Email_accounts,
    views: [
      {
        id: "email_account",
        label: "邮箱",
        component: (props) => <Email_account {...props} tabs={tabs} />,
      },
      {
        id: "email_message",
        label: "邮件",
        component: (props) => (
          <EmailReader {...props}>
            {(message) => (
              <EmailMessage
                block={props.block}
                ui={props.ui}
                agent_id={String(props.input.agent_id)}
                message={message}
                tabs={tabs}
              />
            )}
          </EmailReader>
        ),
      },
      {
        id: "email_compose",
        label: "写邮件",
        component: (props) => (
          <Email_draft {...props} tabs={tabs} options={options} />
        ),
      },
      {
        id: "email_reply",
        label: "回复邮件",
        component: (props) => (
          <EmailReader {...props}>
            {(reply) => (
              <Email_draft
                {...props}
                tabs={tabs}
                options={options}
                reply={reply}
              />
            )}
          </EmailReader>
        ),
      },
      {
        id: "email_settings",
        label: "邮箱设置",
        component: ({ block, ui, input }) =>
          typeof input.account_id === "string" && input.account_id ? (
            <EmailSettings
              block={block}
              ui={ui}
              account_id={input.account_id}
              on_saved={() => ui.close_view?.()}
            />
          ) : (
            <ui.components.EmptyState title="邮箱账号不可用" />
          ),
      },
      {
        id: "email_create",
        label: "添加邮箱",
        component: ({ block, ui }) => (
          <EmailSettings
            block={block}
            ui={ui}
            account_id=""
            on_saved={async (account_id) => {
              await ui.close_view?.();
              if (account_id) open_account(ui, account_id, "邮箱");
            }}
          />
        ),
      },
    ],
  });
}

/** 浏览器安全的默认 Renderer，仅依赖宿主统一组件。 */
export const EMAIL_BLOCK_RENDERER = create_email_block_renderer();
