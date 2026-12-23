/**
 * 已读标记仅来自列表，已下载附件没有枚举接口。在同一 Renderer 的账号与 Agent 范围内
 * 共享这两项临时数据，最后一个标签卸载即释放。正文、配置和草稿留在组件内。
 */
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import type { BlockRendererUi } from "@downcity/city/block/react";
import type { EmailIdentity } from "../types/Email.js";
import type {
  EmailDownloadedAttachment,
  EmailMessagePage,
} from "../types/EmailDesktop.js";

/** 在账号与执行身份已经确定的范围内，文件夹、代次、UID 共同标识一封邮件。 */
export function message_key(
  mailbox: string,
  uid_validity: string,
  uid: number,
) {
  return JSON.stringify([mailbox, uid_validity, uid]);
}

/** 显式投影身份，不能把含正文的 EmailMessageView 展开到标签请求中。 */
export function open_message(
  ui: BlockRendererUi,
  agent_id: string,
  { account_id, mailbox, uid_validity, uid }: EmailIdentity,
  reply = false,
) {
  ui.open_view({
    view_id: reply ? "email_reply" : "email_message",
    resource_key: JSON.stringify([
      account_id,
      agent_id,
      mailbox,
      uid_validity,
      uid,
    ]),
    title: `${reply ? "回复邮件" : "邮件"} #${uid}`,
    input: { account_id, agent_id, mailbox, uid_validity, uid },
  });
}

/** 每组标签只保存用户打开过的消息标记与本次下载记录。 */
class MailboxState {
  readonly listeners = new Set<() => void>();
  readonly flags = new Map<string, boolean>();
  readonly downloads: EmailDownloadedAttachment[] = [];
  revision = 0;
  private changed() {
    this.revision++;
    this.listeners.forEach((listener) => listener());
  }
  add_download(attachment: EmailDownloadedAttachment) {
    this.downloads.push(attachment);
    this.changed();
  }
  set_read(key: string, read: boolean) {
    if (this.flags.get(key) === read) return;
    this.flags.set(key, read);
    this.changed();
  }
  /** 刷新以服务端为准，仅同步打开过的邮件，不缓存所有分页结果。 */
  sync_page(mailbox: string, page: EmailMessagePage) {
    for (const item of page.messages) {
      const key = message_key(mailbox, page.uid_validity, item.uid);
      if (this.flags.has(key)) this.set_read(key, item.read);
    }
  }
}

/** 每个 Renderer 工厂实例持有自己的索引，避免在独立宿主之间共享账号信息。 */
export class EmailTabs {
  private readonly scopes = new Map<string, MailboxState>();
  get(key: string) {
    return this.scopes.get(key);
  }
  subscribe(key: string, listener: () => void) {
    const state = this.get(key) ?? new MailboxState();
    this.scopes.set(key, state);
    state.listeners.add(listener);
    return () => {
      state.listeners.delete(listener);
      if (!state.listeners.size) this.scopes.delete(key);
    };
  }
}

/** 生命周期跟随挂载而非标签可见性，切换标签保留附件选择。 */
export function use_email_scope(
  tabs: EmailTabs,
  account_id: string,
  agent_id: string,
) {
  const key = JSON.stringify([account_id, agent_id]);
  const subscribe = useCallback(
    (listener: () => void) => tabs.subscribe(key, listener),
    [tabs, key],
  );
  const version = () => tabs.get(key)?.revision ?? -1;
  useSyncExternalStore(subscribe, version, version);
  return tabs.get(key);
}

/** 提交中禁止关闭；只有明确关闭时才确认放弃草稿。成功保存可立即解除保护再请求宿主关闭。 */
export function use_draft_guard(
  ui: BlockRendererUi,
  dirty: boolean,
  busy: boolean,
  title: string,
) {
  const release = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    if (!dirty && !busy) return;
    release.current = ui.register_close_guard?.(
      () => !busy && ui.confirm({ title, action: "放弃", destructive: true }),
    );
    return () => {
      release.current?.();
      release.current = undefined;
    };
  }, [ui, busy, dirty, title]);
  return () => {
    release.current?.();
    release.current = undefined;
  };
}
