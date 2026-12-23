/**
 * Messenger 只发布已经接纳的消息。账号运行时独占连接，观察者共享入站记录，
 * 各自推进持久游标。只有接收未确认才重试，不等待或重试 Agent 的执行。
 */
import type { BlockWatch, BlockWatchEvent, BlockWatchSource } from "@downcity/city/block";
import type { MessengerStore } from "../storage/MessengerStore.js";

export class MessengerReceived {
  private readonly listeners = new Map<() => void, () => void>();
  private closed = false;

  constructor(private readonly store: MessengerStore) {}

  position(): number { return this.store.received_position(); }

  /** 通过 Inbox ID 还原事实，不暴露凭据、回复令牌或 Session 路由。 */
  read(id: string): BlockWatchEvent | undefined {
    const row = this.store.get_inbound(id);
    if (!row) return undefined;
    const message = row.message;
    return { id, occurred_at: message.received_at, fields: {
      account_id: row.account_id, provider: message.provider, message_id: row.external_message_id,
      chat_id: message.external_chat_id, chat_type: message.chat_type, sender_id: message.sender_id,
      ...(message.thread_id ? { thread_id: message.thread_id } : {}), text: message.text,
    } };
  }

  /** 通知仅用于唤醒；进程在提交和通知之间退出时，重启仍按游标读取。 */
  notify(): void { for (const wake of this.listeners.keys()) wake(); }

  start(source: BlockWatchSource): () => void {
    if (this.closed) throw new Error("messenger_watch_closed");
    source.abort_signal.throwIfAborted();
    const account_id = source.input.account_id;
    if (account_id !== undefined && (typeof account_id !== "string" || !account_id.trim())) {
      throw new Error("messenger_watch_account_invalid");
    }
    let cursor = source.after ?? this.position();
    if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > this.position()) throw new Error("messenger_watch_cursor_invalid");
    let stopped = false;
    let busy = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let delay = 500;
    const drain = async () => {
      try {
        while (!stopped) {
          const next = this.store.next_received(cursor, account_id);
          if (!next) return;
          const event = this.read(next.id);
          if (event) await source.emit({ ...event, cursor: next.cursor });
          cursor = next.cursor;
          delay = 500;
        }
      } catch {
        if (!stopped) {
          retry = setTimeout(() => { retry = undefined; wake(); }, delay);
          retry.unref();
          delay = Math.min(30_000, delay * 2);
        }
      } finally { busy = false; }
    };
    const wake = () => {
      if (busy || stopped || retry) return;
      busy = true;
      queueMicrotask(() => { void drain(); });
    };
    const stop = () => {
      stopped = true;
      clearTimeout(retry);
      source.abort_signal.removeEventListener("abort", stop);
      this.listeners.delete(wake);
    };
    source.abort_signal.addEventListener("abort", stop, { once: true });
    this.listeners.set(wake, stop);
    wake();
    return stop;
  }

  close(): void {
    this.closed = true;
    for (const stop of this.listeners.values()) stop();
  }
}

/** 读取目录时不装配账号；执行时才解析活动实例。 */
export function received_watch(current: () => MessengerReceived): BlockWatch {
  return {
    description: "Accepted inbound messages across all connected accounts, optionally limited to one account_id. Observing does not change the reply route.",
    input: { type: "object", properties: { account_id: { type: "string", minLength: 1, maxLength: 512, pattern: "^\\S(?:.*\\S)?$" } }, additionalProperties: false },
    output: { type: "object", properties: Object.fromEntries([
      "account_id", "provider", "message_id", "chat_id", "chat_type", "thread_id", "sender_id", "text",
    ].map(key => [key, { type: "string" }])) },
    matches: (input, event) => input.account_id === undefined || event.fields.account_id === input.account_id,
    journal: { position: () => current().position(), read: id => current().read(id) },
    start: source => current().start(source),
  };
}
