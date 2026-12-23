/**
 * 邮件详情与回复分别按完整 IMAP 身份读取原邮件。读取不隐式标为已读，
 * 详情只展示纯文本，标记和下载均通过用户选定的 Agent 发起。
 */
import { useEffect, useState, type ReactNode } from "react";
import type { BlockViewComponentProps } from "@downcity/city/block/react";
import type { EmailIdentity } from "../types/Email.js";
import type {
  EmailDownloadedAttachment,
  EmailMessageView,
  EmailViewProps,
} from "../types/EmailDesktop.js";
import {
  email_date,
  email_error,
  email_size,
  invoke_email,
} from "./EmailShared.js";
import {
  type EmailTabs,
  message_key,
  open_message,
  use_email_scope,
} from "./EmailTabs.js";

/** 只有身份完整时才读取邮件；失败后可以在原标签重试。 */
export function EmailReader({
  input,
  block,
  ui,
  children,
}: BlockViewComponentProps & {
  /** 读取完成后在本标签内呈现详情或回复表单。 */
  children(message: EmailMessageView): ReactNode;
}) {
  const { Button, Callout, LoadingState, Page } = ui.components;
  const { account_id, agent_id, mailbox, uid_validity, uid } = input;
  const [message, set_message] = useState<EmailMessageView>();
  const [revision, set_revision] = useState(0);
  const [error, set_error] = useState("");
  useEffect(() => {
    if (message) return;
    if (
      typeof account_id !== "string" ||
      !account_id ||
      typeof agent_id !== "string" ||
      !agent_id ||
      typeof mailbox !== "string" ||
      !mailbox ||
      typeof uid_validity !== "string" ||
      !/^\d+$/.test(uid_validity) ||
      typeof uid !== "number" ||
      !Number.isSafeInteger(uid) ||
      uid <= 0
    ) {
      set_error("邮件标识不完整");
      return;
    }
    let disposed = false;
    set_error("");
    void invoke_email<EmailMessageView>(block, "read", agent_id, {
      account_id,
      mailbox,
      uid_validity,
      uid,
    })
      .then((next) => {
        if (!disposed) set_message(next);
      })
      .catch((reason) => {
        if (!disposed) set_error(email_error(reason));
      });
    return () => {
      disposed = true;
    };
  }, [
    block,
    agent_id,
    account_id,
    mailbox,
    uid_validity,
    uid,
    revision,
    message,
  ]);
  if (message) return children(message);
  if (!error) return <LoadingState label="正在读取邮件…" />;
  return (
    <Page>
      <Callout tone="danger">{error}</Callout>
      <Button on_click={() => set_revision((value) => value + 1)}>
        重新读取
      </Button>
    </Page>
  );
}

/** 单封邮件的操作始终绑定原账号、执行身份和 UID 代次。 */
export function EmailMessage({
  block,
  ui,
  agent_id,
  message,
  tabs,
}: EmailViewProps & {
  /** 打开详情时选定的 Agent，与源邮箱后续的 Agent 选择无关。 */
  agent_id: string;
  /** 当前标签按身份读取的邮件。 */
  message: EmailMessageView;
  /** 当前 Renderer 持有的已读标记和下载记录。 */
  tabs: EmailTabs;
}) {
  const {
    Button,
    Callout,
    CodeBlock,
    Group,
    Inline,
    Page,
    Row,
    Section,
    Toolbar,
  } = ui.components;
  const { account_id, mailbox, uid_validity, uid } = message;
  const selected: EmailIdentity = { account_id, mailbox, uid_validity, uid };
  const scope = use_email_scope(tabs, account_id, agent_id);
  const key = message_key(mailbox, uid_validity, uid);
  const read = scope?.flags.get(key);
  const [downloaded, set_downloaded] = useState<EmailDownloadedAttachment>();
  const [busy, set_busy] = useState(false);
  const [error, set_error] = useState("");

  const mark_read = async (read: boolean) => {
    set_busy(true);
    set_error("");
    try {
      await invoke_email(block, "mark_read", agent_id, { ...selected, read });
      scope?.set_read(key, read);
      ui.toast({
        type: "success",
        message: read ? "已标为已读" : "已标为未读",
      });
    } catch (reason) {
      set_error(email_error(reason));
    } finally {
      set_busy(false);
    }
  };
  const download = async (attachment_index: number) => {
    set_busy(true);
    set_error("");
    try {
      const result = await invoke_email<EmailDownloadedAttachment>(
        block,
        "download_attachment",
        agent_id,
        { ...selected, attachment_index },
      );
      set_downloaded(result);
      scope?.add_download(result);
      ui.toast({ type: "success", message: "附件已保存到 Email" });
    } catch (reason) {
      set_error(email_error(reason));
    } finally {
      set_busy(false);
    }
  };
  return (
    <Page>
      <Toolbar
        title={message.subject || "邮件"}
        actions={
          <Inline>
            <Button
              disabled={busy}
              on_click={() => open_message(ui, agent_id, selected, true)}
            >
              回复
            </Button>
            {read !== true ? (
              <Button disabled={busy} on_click={() => void mark_read(true)}>
                标为已读
              </Button>
            ) : null}
            {read !== false ? (
              <Button disabled={busy} on_click={() => void mark_read(false)}>
                标为未读
              </Button>
            ) : null}
          </Inline>
        }
      />
      {error ? <Callout tone="danger">{error}</Callout> : null}
      <Section>
        <Group>
          <Row label="发件人" trailing={message.from.join(", ")} />
          <Row label="收件人" trailing={message.to.join(", ")} />
          {message.cc.length ? (
            <Row label="抄送" trailing={message.cc.join(", ")} />
          ) : null}
          <Row label="日期" trailing={email_date(message.date)} />
        </Group>
      </Section>
      <Section>
        <CodeBlock>{message.text || "（无纯文本正文）"}</CodeBlock>
        {message.truncated ? (
          <Callout tone="warning">正文已达到展示上限。</Callout>
        ) : null}
      </Section>
      {message.attachments.length ? (
        <Section title="附件">
          <Group>
            {message.attachments.map((attachment) => (
              <Row
                key={attachment.attachment_index}
                label={attachment.filename}
                description={`${email_size(attachment.size)} · ${attachment.content_type}`}
                trailing={
                  <Button
                    disabled={busy || attachment.size > 20 * 1024 * 1024}
                    on_click={() => void download(attachment.attachment_index)}
                  >
                    下载
                  </Button>
                }
              />
            ))}
          </Group>
        </Section>
      ) : null}
      {downloaded ? (
        <Section title="已下载">
          <Group>
            <Row
              label={downloaded.filename}
              description={downloaded.file_path}
            />
          </Group>
        </Section>
      ) : null}
    </Page>
  );
}
