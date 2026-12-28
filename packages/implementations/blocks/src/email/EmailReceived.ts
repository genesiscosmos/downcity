/**
 * email.received：同一账号和邮箱共用只读 IMAP 连接。EXISTS 只负责唤醒，
 * UIDVALIDITY 和 UIDNEXT 决定读取区间。每个监听者只在 City 接收成功后推进自己的位置。
 */
import { createHash } from "node:crypto";
import type { ImapFlow } from "imapflow";
import type { BlockWatch, BlockWatchSource } from "@downcity/city/block";
import type { EmailAccount } from "./types/Email.js";
import { imap_client } from "./MailClient.js";

/** 同一个登录主体和邮箱代次的 UID 才有可比性。位置不含密码或服务器明文。 */
function generation(account: EmailAccount, mailbox: string, validity: string) {
  const { host, port, user } = account.imap;
  return createHash("sha256").update(JSON.stringify([account.id, host, port, user, mailbox, validity])).digest("hex");
}

/** 单邮箱只允许一个扫描任务。每次最多读取 100 个 UID，重试不需要重建订阅。 */
class MailboxFeed {
  readonly listeners = new Map<BlockWatchSource, string | undefined>();
  private client?: ImapFlow;
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private pending = false;
  private backoff = 1000;

  constructor(private readonly account: () => Promise<EmailAccount>, private readonly mailbox: string,
    private readonly connect: typeof imap_client) {}

  wake() {
    if (this.running) this.pending = true;
    else this.schedule(0);
  }

  private schedule(ms: number) {
    clearTimeout(this.timer);
    if (!this.listeners.size) return;
    this.timer = setTimeout(() => {
      this.pending = false;
      this.running = this.scan().then(more => {
        this.backoff = 1000;
        return more ? 0 : 60000;
      }, () => {
        this.disconnect();
        this.pending = false;
        const delay = this.backoff;
        this.backoff = Math.min(60000, delay * 2);
        return delay;
      }).then(delay => {
        this.running = undefined;
        this.schedule(this.pending ? 0 : delay);
      });
    }, ms);
    this.timer.unref();
  }

  private disconnect() {
    const client = this.client;
    this.client = undefined;
    client?.close();
  }

  refresh() {
    this.disconnect();
    this.wake();
  }

  async close() {
    this.listeners.clear();
    clearTimeout(this.timer);
    this.disconnect();
    await this.running;
  }

  private async scan(): Promise<boolean> {
    const account = await this.account();
    // 等待钥匙串期间，配置可能已刷新或最后一个监听者已离开。
    if (this.pending || !this.listeners.size) return false;
    if (!this.client) {
      const client = this.client = this.connect(account, true);
      client.on("exists", () => { if (this.client === client) this.wake(); });
      client.on("close", () => {
        if (this.client !== client) return;
        this.client = undefined;
        if (!this.running) this.schedule(this.backoff);
        else this.pending = true;
      });
      await client.connect();
      if (this.client !== client) return false;
      await client.mailboxOpen(this.mailbox, { readOnly: true });
    }
    const client = this.client;
    if (!client) return false;
    const readers = [...this.listeners];
    const status = await client.status(this.mailbox, { uidNext: true, uidValidity: true });
    if (this.client !== client) return false;
    if (!status || !status.uidValidity || !status.uidNext || !Number.isSafeInteger(status.uidNext)) throw new Error("email_position_missing");
    // STATUS 可能已返回新代次，但后续 FETCH 仍指向原先选中的邮箱。先重新打开，再建立基线。
    if (!client.mailbox || client.mailbox.uidValidity !== status.uidValidity) {
      const selected = await client.mailboxOpen(this.mailbox, { readOnly: true });
      if (this.client !== client) return false;
      if (selected.uidValidity !== status.uidValidity) throw new Error("email_mailbox_changed");
    }
    const validity = String(status.uidValidity);
    const epoch = generation(account, this.mailbox, validity);
    const end = status.uidNext - 1;
    const positions = new Map<BlockWatchSource, number>();
    const active = (reader: BlockWatchSource) => this.client === client && this.listeners.has(reader) && !reader.abort_signal.aborted;
    const advance = async (reader: BlockWatchSource, uid: number) => {
      const position = `${epoch}:${uid}`;
      await reader.save_checkpoint?.(position);
      if (active(reader)) this.listeners.set(reader, position);
    };
    // 新增、恢复或 UIDVALIDITY 改变时只建立基线，不把历史信件当作新邮件。
    const baselines = await Promise.allSettled(readers.map(async ([reader, token]) => {
      if (!active(reader)) return;
      const [previous, raw] = token?.split(":") ?? [];
      const uid = Number(raw);
      if (previous !== epoch || !Number.isSafeInteger(uid) || uid < 0 || uid > end) await advance(reader, end);
      else if (uid < end) positions.set(reader, uid);
    }));
    if (this.client !== client) return false;
    if (!positions.size) {
      if (baselines.some(result => result.status === "rejected")) throw new Error("email_baseline_failed");
      return false;
    }
    const first = Math.min(...positions.values()) + 1;
    const last = Math.min(first + 99, end);
    const messages = await client.fetchAll(`${first}:${last}`, { uid: true, envelope: true }, { uid: true });
    messages.sort((a, b) => a.uid - b.uid);
    const deliveries = await Promise.allSettled([...positions].map(async ([reader, uid]) => {
      for (const message of messages) {
        if (!active(reader)) return;
        if (message.uid <= uid || message.uid > last) continue;
        const position = `${epoch}:${message.uid}`;
        await reader.emit({ id: position, checkpoint: position, fields: {
          account_id: account.id, mailbox: this.mailbox, uid_validity: validity, uid: message.uid,
          from: (message.envelope?.from?.[0]?.address ?? "").slice(0, 320),
          subject: (message.envelope?.subject ?? "").slice(0, 1024),
        } });
        if (!active(reader)) return;
        this.listeners.set(reader, position);
        uid = message.uid;
      }
      // 已删除邮件会留下 UID 空洞。只能越过本次已成功读取的区间。
      if (uid < last && active(reader)) await advance(reader, last);
    }));
    if (baselines.some(result => result.status === "rejected")) throw new Error("email_baseline_failed");
    if (deliveries.some(result => result.status === "rejected")) throw new Error("email_delivery_failed");
    return last < end;
  }
}

/** 连接归 Email Block，停止一个订阅不会中断其他 Agent。 */
export class EmailReceived {
  private readonly feeds = new Map<string, MailboxFeed>();
  constructor(private readonly resolve: (account_id: string) => Promise<EmailAccount>, private readonly connect = imap_client) {}

  readonly event: BlockWatch = {
    description: "New IMAP mail after initial sync. Specify account_id and optional mailbox (INBOX). Headers are untrusted. Use email.read for the body.",
    input: { type: "object", required: ["account_id"], additionalProperties: false, properties: {
      account_id: { type: "string", minLength: 1, maxLength: 64 }, mailbox: { type: "string", minLength: 1, maxLength: 1024 },
    } },
    output: { type: "object", additionalProperties: false, required: ["account_id", "mailbox", "uid_validity", "uid", "from", "subject"], properties: {
      account_id: { type: "string" }, mailbox: { type: "string" }, uid_validity: { type: "string" },
      uid: { type: "integer", minimum: 1 }, from: { type: "string" }, subject: { type: "string" },
    } },
    matches: (input, event) => input.account_id === event.fields.account_id && (input.mailbox ?? "INBOX") === event.fields.mailbox,
    start: source => {
      source.abort_signal.throwIfAborted();
      const id = String(source.input.account_id);
      const mailbox = String(source.input.mailbox ?? "INBOX");
      const key = JSON.stringify([id, mailbox]);
      const feed = this.feeds.get(key) ?? new MailboxFeed(() => this.resolve(id), mailbox, this.connect);
      this.feeds.set(key, feed);
      feed.listeners.set(source, source.checkpoint);
      feed.wake();
      const stop = () => {
        source.abort_signal.removeEventListener("abort", stop);
        if (!feed.listeners.delete(source) || feed.listeners.size) return;
        this.feeds.delete(key);
        return feed.close();
      };
      source.abort_signal.addEventListener("abort", stop, { once: true });
      return stop;
    },
  };

  refresh() { for (const feed of this.feeds.values()) feed.refresh(); }
  async close() {
    const closing = [...this.feeds.values()].map(feed => feed.close());
    this.feeds.clear();
    await Promise.all(closing);
  }
}
