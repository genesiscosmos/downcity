/**
 * 邮箱的手动读取工作区。搜索和分页保留在当前账号标签，详情和草稿单独打开。
 * 请求切换时丢弃过期结果，切换标签不重置查询。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { EmailListInput } from "../types/Email.js";
import type {
  EmailInboxProps,
  EmailMailboxSnapshot,
  EmailMessagePage,
} from "../types/EmailDesktop.js";
import {
  type EmailTabs,
  message_key,
  open_message,
  use_email_scope,
} from "./EmailTabs.js";
import { email_date, email_error, invoke_email } from "./EmailShared.js";

/** 手动浏览、搜索和操作当前邮箱；写信转交真实 Agent 会话。 */
export function EmailInbox({
  power,
  ui,
  agent_id,
  account,
  scope_control,
  tabs,
}: EmailInboxProps & {
  /** 当前 Renderer 内各邮箱标签共享的已读标记和下载记录。 */
  tabs: EmailTabs;
}) {
  const {
    Button,
    Callout,
    EmptyState,
    Field,
    Group,
    Inline,
    Input,
    LoadingState,
    Page,
    Row,
    Section,
    Select,
    Switch,
    Toolbar,
  } = ui.components;
  const [mailboxes, set_mailboxes] = useState<EmailMailboxSnapshot>();
  const [mailbox, set_mailbox] = useState("");
  const [page, set_page] = useState<EmailMessagePage>();
  const [search_text, set_search_text] = useState("");
  const [search_from, set_search_from] = useState("");
  const [search_subject, set_search_subject] = useState("");
  const [unseen, set_unseen] = useState(false);
  const [query, set_query] = useState<EmailListInput["query"]>({});
  const scope = use_email_scope(tabs, account.id, agent_id);
  const [loading, set_loading] = useState(false);
  const [error, set_error] = useState("");
  const [mailbox_error, set_mailbox_error] = useState("");
  const list_generation = useRef(0);
  const [mailbox_revision, set_mailbox_revision] = useState(0);

  useEffect(() => {
    let disposed = false;
    set_mailbox_error("");
    void invoke_email<EmailMailboxSnapshot>(power, "mailboxes", agent_id, {
      account_id: account.id,
    })
      .then((snapshot) => {
        if (disposed) return;
        set_mailboxes(snapshot);
        const boxes = snapshot.mailboxes.filter((box) => box.selectable);
        set_mailbox((current) =>
          boxes.some((box) => box.path === current)
            ? current
            : (boxes.find((box) => box.path.toUpperCase() === "INBOX")?.path ??
              boxes[0]?.path ??
              ""),
        );
      })
      .catch((reason) => {
        if (!disposed) set_mailbox_error(email_error(reason));
      });
    return () => {
      disposed = true;
    };
  }, [power, agent_id, account.id, mailbox_revision]);

  const load = useCallback(
    async (cursor?: string) => {
      if (!mailbox) return;
      const generation = ++list_generation.current;
      set_loading(true);
      set_error("");
      if (!cursor) set_page(undefined);
      try {
        const next = await invoke_email<EmailMessagePage>(
          power,
          "list",
          agent_id,
          {
            account_id: account.id,
            mailbox,
            query,
            ...(cursor ? { cursor } : {}),
          },
        );
        if (generation !== list_generation.current) return;
        scope?.sync_page(mailbox, next);
        set_page((current) =>
          cursor && current?.uid_validity === next.uid_validity
            ? {
                ...next,
                messages: [
                  ...current.messages,
                  ...next.messages.filter(
                    (item) =>
                      !current.messages.some((old) => old.uid === item.uid),
                  ),
                ],
              }
            : next,
        );
      } catch (reason) {
        if (generation === list_generation.current)
          set_error(email_error(reason));
      } finally {
        if (generation === list_generation.current) set_loading(false);
      }
    },
    [power, agent_id, account.id, mailbox, query, scope],
  );
  useEffect(() => {
    void load();
    return () => {
      list_generation.current++;
    };
  }, [load]);
  return (
    <Page>
      {scope_control}
      <Toolbar
        title={account.label}
        description={account.address}
        actions={
          <Inline>
            <Button disabled={loading || !mailbox} on_click={() => void load()}>
              刷新
            </Button>
            <Button
              variant="primary"
              on_click={() =>
                ui.open_view({
                  view_id: "email_compose",
                  resource_key: JSON.stringify([account.id, agent_id]),
                  title: "写邮件",
                  input: { account_id: account.id, agent_id },
                })
              }
            >
              写邮件
            </Button>
          </Inline>
        }
      />
      {mailbox_error ? (
        <Callout tone="danger">
          {mailbox_error}
          <Button on_click={() => set_mailbox_revision((value) => value + 1)}>
            重试
          </Button>
        </Callout>
      ) : null}
      {error ? <Callout tone="danger">{error}</Callout> : null}
      {!mailboxes && !mailbox_error ? (
        <LoadingState label="正在读取邮箱文件夹…" />
      ) : null}
      {mailboxes && !mailbox ? (
        <EmptyState title="没有可读取的邮箱文件夹" />
      ) : null}
      {mailbox ? (
        <>
          <Section>
            <Field label="文件夹">
              <Select
                value={mailbox}
                disabled={loading}
                options={(mailboxes?.mailboxes ?? [])
                  .filter((box) => box.selectable)
                  .map((box) => ({
                    value: box.path,
                    label: box.name || box.path,
                  }))}
                on_value_change={set_mailbox}
              />
            </Field>
          </Section>
          <Section title="搜索">
            <Group>
              <Row
                label="关键词"
                trailing={
                  <Input
                    type="search"
                    value={search_text}
                    on_value_change={set_search_text}
                  />
                }
              />
              <Row
                label="发件人"
                trailing={
                  <Input
                    value={search_from}
                    on_value_change={set_search_from}
                  />
                }
              />
              <Row
                label="主题"
                trailing={
                  <Input
                    value={search_subject}
                    on_value_change={set_search_subject}
                  />
                }
              />
              <Row
                label="仅未读"
                trailing={
                  <Switch
                    checked={unseen}
                    aria_label="仅搜索未读邮件"
                    on_checked_change={set_unseen}
                  />
                }
              />
            </Group>
            <Inline>
              <Button
                disabled={loading}
                on_click={() =>
                  set_query({
                    text: search_text.trim(),
                    from: search_from.trim(),
                    subject: search_subject.trim(),
                    unseen,
                  })
                }
              >
                搜索
              </Button>
            </Inline>
          </Section>
          <Section title="邮件">
            <Group>
              {page?.messages.map((item) => {
                const key = message_key(mailbox, page.uid_validity, item.uid);
                const read = scope?.flags.get(key) ?? item.read;
                return (
                  <Row
                    key={item.uid}
                    label={
                      read ? (
                        item.subject || "（无主题）"
                      ) : (
                        <strong>{item.subject || "（无主题）"}</strong>
                      )
                    }
                    description={`${item.from
                      .map((sender) => sender.name || sender.address || "")
                      .filter(Boolean)
                      .join(", ")} · ${email_date(item.date)}`}
                    trailing={read ? undefined : "未读"}
                    on_click={() => {
                      scope?.set_read(key, read);
                      open_message(ui, agent_id, {
                        account_id: account.id,
                        mailbox,
                        uid: item.uid,
                        uid_validity: page.uid_validity,
                      });
                    }}
                  />
                );
              })}
            </Group>
            {loading ? <LoadingState label="正在读取邮件…" /> : null}
            {page && !page.messages.length && !loading ? (
              <EmptyState title="没有符合条件的邮件" />
            ) : null}
            {page?.next_cursor ? (
              <Button
                disabled={loading}
                on_click={() => void load(page.next_cursor ?? undefined)}
              >
                加载更多
              </Button>
            ) : null}
          </Section>
        </>
      ) : null}
    </Page>
  );
}
