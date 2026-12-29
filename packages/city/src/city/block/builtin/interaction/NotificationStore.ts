/** Notification存储：更新按来源稳定键幂等保存，已读由用户控制；原执行结果不复制到这里。 */
import { decode_utf8 } from "@downcity/type/workspace";
import { z } from "zod";
import { createHash } from "node:crypto";
import type { BlockStorage, BlockNotificationInput, BlockNotificationSource, BlockNotificationTarget } from "@/block/index.js";
import type { NotificationRecord, NotificationUpdateReference } from "./types/Notification.js";
import { notification_target_matches } from "./NotificationIdentity.js";

import { category, filters, item_schema, NoticeRecords, order_key } from "./NoticeRecords.js";

function notice_id(source: BlockNotificationSource, topic: string) {
  const namespace = source.source_kind === "block" ? "power" : source.source_kind;
  return createHash("sha256").update(JSON.stringify([namespace, source.source_kind === "block" ? source.block_id : "notification", source.agent_id ?? null, topic])).digest("hex");
}

/** 对象键顺序不影响重复发布判断。 */
function canonical_json(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical_json).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => left.localeCompare(right)).map(([key, item]) => `${JSON.stringify(key)}:${canonical_json(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

/** 存储后端在初始化时确定。已迁移的作用域禁止重新使用历史文件。 */
export class NotificationStore {
  /** 同一存储实例中的版本时钟，清除后立即重发也不能复用已交付版本。 */
  private last_created_at = 0;

  constructor(private readonly storage: BlockStorage, private readonly history?: () => BlockStorage["files"]) {}

  private records?: NoticeRecords;

  async initialize(records: BlockStorage["records"]) {
    const files = this.storage.files;
    const marker = "notices.migrated";
    await files.ensure_directory(this.storage.path);
    await files.with_file_lock("notifications.lock", async () => {
      const marked = await files.path_exists(marker);
      if (!records?.atomic_if) {
        if (marked) throw Error("notification_records_required");
        return;
      }
      const store = new NoticeRecords(records);
      await store.initialize(() => this.read_file(), marked);
      if (!marked) await files.write_file_atomically(marker, "1");
      this.records = store;
    });
  }

  async list() { return this.records ? this.records.all() : this.read_file(); }
  async unread() { return this.records ? this.records.unread() : (await this.list()).filter(item => !item.read); }
  async get(id: string) { return this.records ? this.records.get(id) : (await this.list()).find(item => item.notification_id === id); }

  async counts() {
    if (this.records) return this.records.state();
    const items = (await this.list()).filter(item => item.scope === "inbox");
    const unread = items.filter(item => !item.read);
    return { revision: this.last_created_at, read_count: items.length - unread.length,
      unread_update_count: unread.length, unread_failure_count: unread.filter(item => item.outcome === "failure").length };
  }

  async page(filter: z.infer<typeof filters>, after: string | undefined, limit: number) {
    if (this.records) return this.records.page(filter, after, limit);
    const rows = (await this.list()).filter(item => item.scope === "inbox" && (filter === "all" || category(item) === filter)
      && (!after || order_key(item) > after)).sort((a,b) => order_key(a).localeCompare(order_key(b)));
    return { items: rows.slice(0, limit), next: rows.length > limit ? order_key(rows[limit-1]) : null };
  }

  async bulk(operation: "read" | "clear_read", revision: number) {
    const refs = this.records ? await this.records.bulk(operation, revision)
      : (await this.list()).filter(item => item.scope === "inbox" && item.created_at <= revision && item.read === (operation === "clear_read"));
    return this.update_inbox(refs, operation);
  }

  async publish(source: BlockNotificationSource, input: BlockNotificationInput, is_visible: () => boolean = () => false): Promise<boolean> {
    // 通知 ID 的命名空间是持久身份的一部分，改名后重投也要命中同一条已读记录。
    const notification_id = notice_id(source, input.topic_key);
    const target = input.target ?? { kind: "block" as const, block_id: source.block_id, route: input.route ?? {} };
    const { kind, scope, outcome } = input;
    return await this.mutate([notification_id], (items, clock) => {
      const previous = items.find((item) => item.notification_id === notification_id);
      if (previous && input.event_id && previous.event_id === input.event_id) return items;
      if (previous && canonical_json([previous.title, previous.body, previous.target, previous.kind, previous.scope, previous.outcome, previous.event_id])
        === canonical_json([input.title, input.body || undefined, target, kind, scope, outcome, input.event_id])) return items;
      const created_at = Math.max(Date.now(), clock + 1);
      if (!this.records) this.last_created_at = created_at;
      return [{ notification_id, ...source, topic_key: input.topic_key,
        title: input.title, ...(input.body ? { body: input.body } : {}), ...(input.event_id ? { event_id: input.event_id } : {}),
        target, kind, scope, outcome, created_at, read: is_visible() }, ...items.filter((item) => item.notification_id !== notification_id)];
    });
  }

  private async read_file(): Promise<NotificationRecord[]> {
    // 新文件（即使为空）一旦存在即为唯一来源。首次用户写入在同一锁内连同历史发布。
    const path = "notifications.json";
    const current = this.storage.files;
    const files = await current.path_exists(path) ? current : this.history?.();
    if (!files || (files !== current && !await files.path_exists(path))) return [];
    const items = z.array(item_schema).parse(JSON.parse(decode_utf8(await files.read_file(path))));
    for (const item of items) {
      if (item.source_kind !== "block" && item.block_id === "notification") item.block_id = "interaction";
      this.last_created_at = Math.max(this.last_created_at, item.created_at);
    }
    return items;
  }

  async mark_read(notification_id: string, created_at: number): Promise<boolean> {
    return await this.mutate([notification_id], (items) => items.map((item) => item.notification_id === notification_id
      && item.created_at === created_at && !item.read ? { ...item, read: true } : item));
  }

  /** 快照操作在同一文件锁内核对范围、身份与版本；批量清除还须当前仍已读。 */
  async update_inbox(updates: readonly NotificationUpdateReference[], operation: "read" | "clear" | "clear_read"): Promise<boolean> {
    const versions = new Map(updates.map((item) => [item.notification_id, item.created_at]));
    return await this.mutate([...versions.keys()], (items) => items.flatMap((item) => {
      if (item.scope !== "inbox" || versions.get(item.notification_id) !== item.created_at) return [item];
      if (operation === "read") return [item.read ? item : { ...item, read: true }];
      return operation === "clear_read" && !item.read ? [item] : [];
    }));
  }

  async dismiss(source: BlockNotificationSource, topic_key: string): Promise<boolean> {
    return await this.mutate([notice_id(source, topic_key)], (items) => items.filter((item) => !(item.source_kind === source.source_kind && item.block_id === source.block_id
      && item.agent_id === source.agent_id && item.topic_key === topic_key)));
  }

  /** 可见目标只确认普通更新，绝不修改原 Interaction。 */
  async mark_target_read(target: BlockNotificationTarget, is_visible: () => boolean = () => true): Promise<boolean> {
    const matches = (await this.unread()).filter(item => notification_target_matches(item.target, target));
    if (!matches.length) return false;
    return await this.mutate(matches.map(item => item.notification_id), (items) => !is_visible() ? items
      : items.map((item) => notification_target_matches(item.target, target) ? { ...item, read: true } : item));
  }

  private async mutate(ids: string[], change: (items: NotificationRecord[], clock: number) => NotificationRecord[]): Promise<boolean> {
    if (this.records) return this.records.mutate(ids, change);
    await this.storage.files.ensure_directory(this.storage.path);
    return await this.storage.files.with_file_lock("notifications.lock", async () => {
      const previous = await this.list();
      for (const item of previous) this.last_created_at = Math.max(this.last_created_at, item.created_at);
      const items = change(previous, this.last_created_at);
      if (JSON.stringify(previous) === JSON.stringify(items)) return false;
      await this.storage.files.write_file_atomically("notifications.json", JSON.stringify(z.array(item_schema).parse(items)));
      return true;
    });
  }
}
