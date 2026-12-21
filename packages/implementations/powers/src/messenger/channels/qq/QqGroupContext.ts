/**
 * 单个 QQ Bot 的群观察窗口。普通发言只留在内存，不创建会话或下载附件。
 * 网关按序交付；仅在唤起消息成功入队后消费背景，失败重投仍可用同一段上下文。
 */
import type { QqInboundMessage } from "./QqInbound.js";

const window_ms = 30 * 60_000;
const max_groups = 100;
const max_messages = 20;

/** 原始 QQ 事件不入缓存；消费后只保留短期去重所需的 ID 和时间。 */
interface GroupEntry {
  /** 本地接收时间，决定记录何时过期。 */
  received_at: number;
  /** 只有真正提交过的问题才阻止后续同 ID 的专用 @ 事件。 */
  submitted?: boolean;
  /** 同群引用索引，不向模型暴露平台扩展字段。 */
  index?: string;
  /** 尚未交给模型的普通发言。已提交的问题和已消费的记录不含此字段。 */
  observation?: {
    /** 截短的显示名称，不用于授权。 */
    sender: string;
    /** 截短的文字和附件类型，不保留下载链接。 */
    text: string;
  };
}

/** 限制单条文字大小，不截断 UTF-16 代理对。 */
function clip(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "")}…`;
}

/** 普通附件只记类型，不保留文件名、语音转写或媒体地址。 */
function describe(items: QqInboundMessage["attachments"]): string {
  return items.slice(0, 4).map(item => {
    const kind = item.content_type ?? "";
    if (kind.startsWith("image/")) return "[图片]";
    if (kind === "voice" || kind.startsWith("audio/")) return "[语音]";
    if (kind.startsWith("video/")) return "[视频]";
    return "[文件]";
  }).join("");
}

/** 按群隔离近期发言与重复投递；停用、离群和接收范围变化时可立即清空。 */
export class QqGroupContext {
  private readonly groups = new Map<string, Map<string, GroupEntry>>();
  private timer?: ReturnType<typeof setInterval>;

  reset(chat_id?: string): void {
    if (chat_id) this.groups.delete(chat_id);
    else this.groups.clear();
    if (!this.groups.size && this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  private recent(chat_id: string) {
    const group = this.groups.get(chat_id);
    if (!group) return;
    const cutoff = Date.now() - window_ms;
    for (const [id, item] of group) {
      if (item.received_at > cutoff) break;
      group.delete(id);
    }
    if (group.size) return group;
    this.reset(chat_id);
  }

  private remember(message: QqInboundMessage, entry: GroupEntry): void {
    const { chatId, message_id } = message.route;
    const group = this.groups.get(chatId) ?? new Map<string, GroupEntry>();
    this.groups.delete(chatId);
    this.groups.set(chatId, group);
    if (this.groups.size > max_groups) this.reset(this.groups.keys().next().value!);
    group.delete(message_id);
    group.set(message_id, entry);
    if (group.size > max_messages) group.delete(group.keys().next().value!);
    if (!this.timer) {
      this.timer = setInterval(() => {
        for (const key of this.groups.keys()) this.recent(key);
      }, 60_000);
      this.timer.unref();
    }
  }

  observe(message: QqInboundMessage): string | undefined {
    const { chatId, message_id, username, user_id } = message.route;
    if (message.text === "/pair" || this.recent(chatId)?.has(message_id)) return;
    const text = [clip(message.text, 300), describe(message.attachments)].filter(Boolean).join(" ");
    if (text) this.remember(message, { received_at: Date.now(), index: message.index,
      observation: { sender: clip(username || user_id, 64), text } });
    if (!text) return;
    const quote = message.quote?.content?.trim() || (message.reference && [...(this.recent(chatId)?.values() ?? [])]
      .find(entry => entry.index === message.reference)?.observation?.text);
    return quote ? `${text} [引用: ${clip(quote, 180)}]` : text;
  }

  /** 窗口被清空、提及已消费该条发言或发言已淘汰时，迟到的自动判断不能重新唤起。 */
  pending(message: QqInboundMessage): boolean {
    return !!this.recent(message.route.chatId)?.get(message.route.message_id)?.observation;
  }

  /** 若同 ID 先按普通消息送达，后到的专用 @ 事件仍能唤起一次。 */
  delivered(message: QqInboundMessage): boolean {
    const entry = this.recent(message.route.chatId)?.get(message.route.message_id);
    return entry?.submitted === true;
  }

  /** 引用优先取平台提供的原文，缺失时仅在同群近期记录内按引用索引查找。 */
  render(message: QqInboundMessage, quoted_files: number, quote_notes: string[]): string | undefined {
    const { chatId, message_id } = message.route;
    const all = [...(this.recent(chatId) ?? [])];
    // 异步决策期间到达的后续消息留给下一次判断，不能把未来发言算作这条消息的历史。
    const position = message.observe ? all.findIndex(([id]) => id === message_id) : -1;
    const entries = position < 0 ? all.filter(([id]) => id !== message_id) : all.slice(0, position);
    const match = message.reference ? entries.find(([, item]) => item.index === message.reference)?.[1] : undefined;
    const history = entries.flatMap(([, item]) => item !== match && item.observation ? [item.observation] : []);
    const quote = message.quote || message.reference ? {
      sender: match?.observation?.sender,
      text: clip(message.quote?.content?.trim() || match?.observation?.text || "", 2400),
      attachments: describe(message.quote?.attachments ?? []),
      quoted_files, notes: quote_notes.map(note => clip(note, 500)),
    } : undefined;
    if (!history.length && !quote) return;
    return JSON.stringify({ history, quote });
  }

  commit(message: QqInboundMessage): void {
    const group = this.groups.get(message.route.chatId);
    if (message.observe && !group?.has(message.route.message_id)) return;
    if (group) for (const [id, item] of group) {
      delete item.observation;
      delete item.index;
      if (message.observe && id === message.route.message_id) {
        item.submitted = true;
        return;
      }
    }
    this.remember(message, { received_at: Date.now(), submitted: true });
  }
}
