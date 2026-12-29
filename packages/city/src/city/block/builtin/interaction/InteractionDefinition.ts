/** Interaction 的唯一注册定义：拥有 Inbox 通知、确认和同版本快照，管理操作不暴露给模型。 */
import { randomUUID } from 'node:crypto';
import type { BlockRequests } from './BlockRequests.js';
import type { BlockStorage } from '@/block/index.js';
import { hook, type HookInput } from "@/block/authoring/Hook.js";
import type { BlockDefinition } from "@/block/index.js";
import type { BlockLifecycleContext, BlockSessionHooks, BlockJsonValue, BlockInteractionResponse, BlockNotificationTarget, BlockNotificationFact, BlockNotificationInput, BlockNotificationSource } from "@/block/index.js";
import { z } from "zod";
import { update_reference_schema } from "./InteractionSchema.js";
import { filters } from "./NoticeRecords.js";
import { NotificationStore } from "./NotificationStore.js";

import type { NotificationListResult } from "./types/NotificationRenderer.js";
import { NotificationQuery } from "./NotificationQuery.js";
import { notification_target_key, notification_target_matches, notification_target_schema as target_schema } from "./NotificationIdentity.js";
import { session_notification, notification_session_title } from "./NotificationPolicy.js";

/** 来源引用由宿主校验，模型没有审批入口。 */
const reference_schema = z.object({ session_type: z.enum(["chat", "work"]), session_id: z.string().min(1),
  turn_id: z.string().min(1), interaction_id: z.string().min(1) }).strict();
const response_schema = z.object({ agent_id: z.string().min(1), reference: reference_schema,
  response: z.object({ type: z.string(), outcome: z.string(), payload: z.json() }).passthrough() }).strict();

/** 批量更新与单条更新使用相同的快照引用。 */
const update_snapshot_schema = z.object({ updates: z.array(update_reference_schema) }).strict();

/** 详情按稳定 ID 查找；列表游标只在对应筛选内使用。 */
const page_schema = z.strictObject({ filter: filters.default('all'), cursor: z.string().min(1).optional(),
  limit: z.int().min(1).max(100).default(30), entry_key: z.string().min(1).optional() });
const bulk_schema = z.strictObject({ page: page_schema, operation: z.enum(['read', 'clear_read']), storage_revision: z.int().nonnegative() });

/** City 的统一交互入口；每条更新保留发布Agent与Block归属。 */
export class InteractionDefinition implements BlockDefinition {
  readonly name = "interaction";
  readonly title = "Inbox";
  /** 当前 Block 的中英文展示标题，宿主按界面语言选择。 */
  readonly title_locales = { zh: "收件箱", en: "Inbox" };
  readonly description = "User inbox for pending interactions and work updates.";
  private context?: BlockLifecycleContext;
  private store?: NotificationStore;
  private unregister?: () => void;
  private query?: NotificationQuery;
  private revision = 0;
  private readonly instance_id = randomUUID();
  private facts?: ReturnType<NotificationQuery["load"]>;
  private snapshot?: NotificationListResult;
  /** 最后交付快照用于识别未知来源恢复，向所有消费者发布同一版本。 */
  private last_snapshot?: NotificationListResult;
  private in_flight?: Promise<NotificationListResult>;
  private readonly visible_targets = new Map<string, BlockNotificationTarget>();

  constructor(private readonly requests: BlockRequests, private readonly emit: () => void,
    private readonly history?: () => BlockStorage["files"],
    private readonly notice_records?: () => BlockStorage["records"]) {}

  /** 宿主刷新失败只影响展示，不改变已经提交的业务事实。 */
  changed(): void {
    this.revision += 1;
    this.facts = undefined;
    this.snapshot = undefined;
    this.emit();
  }

  declare readonly session_hooks: BlockSessionHooks;

  @hook("session.turn_committed", { handler_id: "work_update" })
  async notify({ context, value }: HookInput<"session.turn_committed">) {
    const input = session_notification(context.agent.id, context.session, value);
    if (input) await this.publish({ source_kind: "session", block_id: this.name, agent_id: context.agent.id }, input);
  }

  async initialize(context: BlockLifecycleContext): Promise<void> {
    this.context = context;
    this.store = new NotificationStore(context.storage, this.history);
    await this.store.initialize(context.storage.records ?? this.notice_records?.());
    this.query = new NotificationQuery(context, this.store);
    this.unregister = context.system.register_notification_receiver({
      interactions_changed: () => this.changed(),
      sources_changed: () => this.changed(),
      fact_changed: async (fact) => await this.handle_fact(fact),
      publish: async (source, input) => await this.publish(source, { ...input,
        target: { kind: "block", block_id: source.block_id, route: input.route ?? {} } }),
      dismiss: async (source, input) => { if (await this.require_store().dismiss(source, input.topic_key)) this.changed(); },
    });
    await this.requests.initialize(context.storage);
    context.block.action({ id: "interaction.decide_confirmation", run: async input => {
      const decision = z.strictObject({ interaction_id: z.string().uuid(), outcome: z.enum(["resolved", "denied"]) }).parse(input);
      await this.requests.finish(decision.interaction_id, decision.outcome);
      return { status: decision.outcome };
    } });
    context.block.action({ id: "interaction.list", run: async input => {
      const { attention, version } = z.strictObject({ attention: z.boolean().optional(), version: z.string().optional() }).parse(input ?? {});
      if (attention) return this.read_attention(version);
      return await this.read_snapshot() as unknown as BlockJsonValue;
    } });
    context.block.action({ id: "interaction.page", run: input => this.read_page(page_schema.parse(input)) });
    context.block.action({ id: "interaction.bulk", run: async input => {
      const { operation, storage_revision, page } = bulk_schema.parse(input);
      if (await this.require_store().bulk(operation, storage_revision)) this.changed();
      return { status: "updated", snapshot: await this.read_page(page) };
    } });
    context.block.action({ id: "interaction.update", run: async input => {
      const { operation, update, page } = z.strictObject({ page: page_schema, operation: z.enum(["read", "clear"]), update: update_reference_schema }).parse(input);
      if (operation === "read") await this.mark_read(update);
      else await this.dismiss(update);
      return { status: "updated", snapshot: await this.read_page(page) };
    } });
    context.block.action({ id: "interaction.refresh", run: async () => {
      this.changed();
      return { status: "refreshed" };
    } });
    context.block.action({ id: "interaction.view", run: async (input) => {
      const value = z.object({ view_id: z.string().min(1), visible: z.boolean(), target: target_schema.optional() }).strict().parse(input);
      await this.observe_view(value.view_id, value.visible ? value.target as BlockNotificationTarget | undefined : undefined);
      return { status: "observed" };
    } });
    context.block.action({ id: "interaction.read", run: async (input) => {
      const { notification_id, created_at } = z.object({ notification_id: z.string().min(1), created_at: z.number() }).parse(input);
      await this.mark_read({ notification_id, created_at });
      return { status: "read", snapshot: await this.read_snapshot() as unknown as BlockJsonValue };
    } });
    context.block.action({ id: "interaction.read_updates", run: async (input) => {
      const { updates } = update_snapshot_schema.parse(input);
      if (await this.require_store().update_inbox(updates, "read")) this.changed();
      return { status: "read", snapshot: await this.read_snapshot() as unknown as BlockJsonValue };
    } });
    context.block.action({ id: "interaction.clear_update", run: async (input) => {
      const update = update_reference_schema.parse(input);
      await this.dismiss(update);
      return { status: "cleared", snapshot: await this.read_snapshot() as unknown as BlockJsonValue };
    } });
    context.block.action({ id: "interaction.clear_read_updates", run: async (input) => {
      const { updates } = update_snapshot_schema.parse(input);
      if (await this.require_store().update_inbox(updates, "clear_read")) this.changed();
      return { status: "cleared", snapshot: await this.read_snapshot() as unknown as BlockJsonValue };
    } });
    context.block.action({ id: "interaction.respond", run: async (input) => {
      const value = response_schema.parse(input) as unknown as BlockInteractionResponse;
      const result = await context.system.respond_agent_interaction(value);
      this.changed();
      return result;
    } });
    this.changed();
  }

  async mark_read(input: z.infer<typeof update_reference_schema>) {
    const { notification_id, created_at } = update_reference_schema.parse(input);
    const changed = await this.require_store().mark_read(notification_id, created_at);
    if (changed) this.changed();
    return changed;
  }

  async dismiss(input: z.infer<typeof update_reference_schema>) {
    const changed = await this.require_store().update_inbox([update_reference_schema.parse(input)], "clear");
    if (changed) this.changed();
    return changed;
  }

  async dispose(): Promise<void> {
    this.unregister?.();
    this.unregister = undefined;
    this.context = undefined;
    this.store = undefined;
    this.query = undefined;
    this.facts = undefined;
    this.snapshot = undefined;
    this.last_snapshot = undefined;
    this.in_flight = undefined;
    this.visible_targets.clear();
    await this.requests.dispose();
  }

  /** 受信宿主同步撤销失焦窗口，再异步持久化可见原会话的普通更新已读。 */
  observe_view(view_id: string, target?: BlockNotificationTarget): Promise<void> {
    if (!target || target.kind === "block") { this.visible_targets.delete(view_id); return Promise.resolve(); }
    const parsed = target_schema.parse(target) as BlockNotificationTarget;
    this.visible_targets.set(view_id, parsed);
    return this.require_store().mark_target_read(parsed, () => this.visible_targets.get(view_id) === parsed).then((changed) => { if (changed) this.changed(); });
  }

  /** 同一版本的角标和 Inbox 共用一次在途读取；失败和部分结果允许重试。 */
  private async read_facts() {
    for (;;) {
      const query = this.query;
      if (!query) throw new Error("Interaction Block is not initialized");
      const revision = this.revision;
      const operation = this.facts ??= this.requests.pending().then(items => query.load(revision, items));
      try {
        const facts = await operation;
        if (this.query !== query) throw new Error("Interaction Block was disposed");
        if (revision !== this.revision) continue;
        if (facts.unavailable_agents.size && this.facts === operation) this.facts = undefined;
        return facts;
      } catch (error) {
        if (this.facts === operation) this.facts = undefined;
        throw error;
      }
    }
  }

  /** 统计只返回值类型，调用方无法改写内部记录。 */
  async summary() { return { ...(await this.read_facts()).summary }; }

  /** 请求仍由原 Session 管理；普通更新先按分类分页，再解析当前页引用。 */
  private async read_page(input: z.output<typeof page_schema>): Promise<BlockJsonValue> {
    const store = this.require_store();
    const query = this.query;
    if (!query) throw Error("Interaction Block is not initialized");
    for (let attempt = 0; attempt < 5; attempt++) {
      const facts = await this.read_facts();
      const page = input.entry_key ? await store.page("pending", undefined, 2)
        : await store.page(input.filter, input.cursor, input.limit);
      if (input.entry_key) {
        const item = await store.get(input.entry_key);
        if (item?.scope === "inbox" && !page.items.some(row => row.notification_id === item.notification_id)) page.items.push(item);
      }
      const data = await query.snapshot(facts, page.items);
      if (query !== this.query) throw Error("Interaction Block was disposed");
      if (data.revision !== this.revision) continue;
      if ((await store.counts()).revision !== facts.storage_revision) {
        if (data.revision === this.revision) this.changed();
        continue;
      }
      if (data.revision !== this.revision) continue;
      return { ...data, instance_id: this.instance_id, notifications: [], next: input.entry_key ? null : page.next,
        storage_revision: facts.storage_revision, read_count: facts.read_count } as unknown as BlockJsonValue;
    }
    throw Error("notification_read_conflict");
  }

  /** 侧栏只解析未读目标。部分失败时不缓存版本，恢复后即使版本相同也会交付最新结果。 */
  private async read_attention(version?: string): Promise<BlockJsonValue> {
    for (;;) {
      const facts = await this.read_facts();
      const query = this.query;
      if (!query) throw new Error("Interaction Block is not initialized");
      const current = `${this.instance_id}:${facts.summary.revision}`;
      if (facts.summary.revision !== this.revision) continue;
      if (version === current && !facts.unavailable_agents.size) return null;
      const snapshot = await query.snapshot(facts, await this.require_store().unread());
      if (query !== this.query) throw new Error("Interaction Block was disposed");
      if (snapshot.revision !== this.revision) continue;
      const complete = !snapshot.unavailable_agents.length && !snapshot.unavailable_groups.length;
      const notifications = snapshot.notifications.map(item => {
        if (item.target?.kind === "block") return item;
        const { body, ...index } = item;
        return index;
      });
      return { ...snapshot, instance_id: this.instance_id, version: complete ? current : "", notifications, items: [], confirmations: [] } as unknown as BlockJsonValue;
    }
  }

  /** Inbox 首页与详情共用完整快照，变更发生在读取中时重读。 */
  async read_snapshot(): Promise<NotificationListResult> {
    if (this.snapshot) return this.snapshot;
    if (this.in_flight) return await this.in_flight;
    const query = this.query;
    if (!query) throw new Error("Interaction Block is not initialized");
    const operation = (async () => {
      for (;;) {
        const revision = this.revision;
        const snapshot = await query.snapshot(await this.read_facts(), await this.require_store().list());
        if (query !== this.query) throw new Error("Interaction Block was disposed");
        if (revision !== this.revision) continue;
        if (this.last_snapshot?.revision === revision && JSON.stringify(this.last_snapshot) !== JSON.stringify(snapshot)) {
          this.changed();
          snapshot.revision = this.revision;
        }
        this.last_snapshot = snapshot;
        // 未知主体允许显式重试；恢复变化通过同一变更通道刷新其他消费者。
        if (!snapshot.unavailable_agents.length && !snapshot.unavailable_groups.length) this.snapshot = snapshot;
        return snapshot;
      }
    })();
    this.in_flight = operation;
    try { return await operation; } finally { if (this.in_flight === operation) this.in_flight = undefined; }
  }

  /** 写入、可见目标规则和版本变更均属于 Block。 */
  async publish(source: BlockNotificationSource, input: BlockNotificationInput): Promise<void> {
    const is_visible = () => !!input.target && [...this.visible_targets.values()].some((target) => notification_target_matches(target, input.target!));
    let title: string | undefined;
    if (input.target && input.target.kind !== "block") {
      try { title = notification_session_title((await this.context!.system.resolve_notification_targets([input.target]))[0]); }
      catch { /* 展示元数据失败不阻止原结果通知持久化。 */ }
    }
    if (await this.require_store().publish(source, title ? { ...input, title } : input, is_visible)) this.changed();
  }

  /** 群聊失败发布一条结果通知；交互变化只失效展示，不维护来源生命周期。 */
  private async handle_fact(fact: BlockNotificationFact): Promise<void> {
    const event = fact.event;
    if (event.type === "status" && event.phase === "failed") {
      const target: BlockNotificationTarget = { kind: "group_session", group_id: fact.group_id, session_id: fact.session_id };
      await this.publish({ source_kind: "group", block_id: this.name }, {
        topic_key: notification_target_key(target), event_id: event.turn_id ?? event.message_id, target,
        kind: "update", scope: "inbox", outcome: "failure", title: "未命名会话" });
    } else if (event.type === "interaction") this.changed();
  }

  private require_store(): NotificationStore {
    if (!this.store || !this.context) throw new Error("Interaction Block is not initialized");
    return this.store;
  }
}
