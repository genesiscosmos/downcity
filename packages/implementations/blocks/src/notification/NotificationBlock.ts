/**
 * Notification Block：用户Inbox。聚合原Interaction并保存普通更新，不拥有执行或审批状态。
 * Desktop 默认装配唯一实例；用户动作只注册宿主入口，不编译为模型工具。
 */
import type { BlockDefinition } from "@downcity/city/block";
import type { BlockLifecycleContext, BlockSessionHooks, BlockJsonValue, BlockInteractionResponse, BlockNotificationTarget, BlockNotificationFact, BlockNotificationInput, BlockNotificationSource } from "@downcity/city/block";
import type { SessionTurnCommittedHookValue } from "@downcity/type";
import { z } from "zod";
import { NotificationStore } from "./NotificationStore.js";
import type { NotificationBlockOptions } from "./types/NotificationOptions.js";
import type { NotificationListResult } from "./types/NotificationRenderer.js";
import { NotificationQuery } from "./NotificationQuery.js";
import { notification_target_key, notification_target_matches, notification_target_schema as target_schema } from "./NotificationIdentity.js";
import { session_notification, notification_session_title } from "./NotificationPolicy.js";

/** 来源引用由宿主校验，模型没有审批入口。 */
const reference_schema = z.object({ session_type: z.enum(["chat", "work"]), session_id: z.string().min(1),
  turn_id: z.string().min(1), interaction_id: z.string().min(1) }).strict();
const response_schema = z.object({ agent_id: z.string().min(1), reference: reference_schema,
  response: z.object({ type: z.string(), outcome: z.string(), payload: z.json() }).passthrough() }).strict();

/** 普通更新动作只接收明确的快照引用，不能按主题或当前全部记录模糊操作。 */
const update_reference_schema = z.object({ notification_id: z.string().min(1), created_at: z.number().finite() }).strict();
const update_snapshot_schema = z.object({ updates: z.array(update_reference_schema) }).strict();

/** 一个City中的通知插件；每条更新保留发布Agent与Block归属。 */
export class NotificationBlock implements BlockDefinition {
  readonly name = "notification";
  readonly title = "Inbox";
  /** 当前 Block 的中英文展示标题，宿主按界面语言选择。 */
  readonly title_locales = { zh: "通知", en: "Notification" };
  readonly description = "User inbox for pending interactions and work updates.";
  private context?: BlockLifecycleContext;
  private store?: NotificationStore;
  private unregister?: () => void;
  private query?: NotificationQuery;
  private revision = 0;
  private snapshot?: NotificationListResult;
  /** 最后交付快照用于识别未知来源恢复，向所有消费者发布同一版本。 */
  private last_snapshot?: NotificationListResult;
  private in_flight?: Promise<NotificationListResult>;
  private readonly visible_targets = new Map<string, BlockNotificationTarget>();

  constructor(private readonly options: NotificationBlockOptions = {}) {}

  /** 宿主刷新失败只影响展示，不改变已经提交的业务事实。 */
  private changed(): void {
    this.revision += 1;
    this.snapshot = undefined;
    void Promise.resolve().then(() => this.options.on_changed?.()).catch((error: unknown) => {
      this.context?.logger.warn("Inbox refresh failed", { error: String(error) });
    });
  }

  readonly session_hooks: BlockSessionHooks = { effect: { "session.turn_committed": [Object.assign(async ({ context, value }) => {
    const event = value as unknown as SessionTurnCommittedHookValue;
    const input = session_notification(context.agent.id, context.session, event);
    if (input) await this.publish({ source_kind: "session", block_id: this.name, agent_id: context.agent.id }, input);
  }, { handler_id: "work_update" })] } };

  async initialize(context: BlockLifecycleContext): Promise<void> {
    this.context = context;
    this.store = new NotificationStore(context.storage);
    this.query = new NotificationQuery(context, this.store);
    this.unregister = context.system.register_notification_receiver({
      interactions_changed: () => this.changed(),
      sources_changed: () => this.changed(),
      fact_changed: async (fact) => await this.handle_fact(fact),
      publish: async (source, input) => await this.publish(source, { ...input,
        target: { kind: "block", block_id: source.block_id, route: input.route ?? {} } }),
      dismiss: async (source, input) => { if (await this.require_store().dismiss(source, input.topic_key)) this.changed(); },
    });
    context.block.action({ id: "notification.list", run: async () => await this.read_snapshot() as unknown as BlockJsonValue });
    context.block.action({ id: "notification.refresh", run: async () => {
      this.changed();
      return { status: "refreshed" };
    } });
    context.block.action({ id: "notification.view", run: async (input) => {
      const value = z.object({ view_id: z.string().min(1), visible: z.boolean(), target: target_schema.optional() }).strict().parse(input);
      await this.observe_view(value.view_id, value.visible ? value.target as BlockNotificationTarget | undefined : undefined);
      return { status: "observed" };
    } });
    context.block.action({ id: "notification.read", run: async (input) => {
      const { notification_id, created_at } = z.object({ notification_id: z.string().min(1), created_at: z.number() }).parse(input);
      if (await this.require_store().mark_read(notification_id, created_at)) this.changed();
      return { status: "read", snapshot: await this.read_snapshot() as unknown as BlockJsonValue };
    } });
    context.block.action({ id: "notification.read_updates", run: async (input) => {
      const { updates } = update_snapshot_schema.parse(input);
      if (await this.require_store().update_inbox(updates, "read")) this.changed();
      return { status: "read", snapshot: await this.read_snapshot() as unknown as BlockJsonValue };
    } });
    context.block.action({ id: "notification.clear_update", run: async (input) => {
      const update = update_reference_schema.parse(input);
      if (await this.require_store().update_inbox([update], "clear")) this.changed();
      return { status: "cleared", snapshot: await this.read_snapshot() as unknown as BlockJsonValue };
    } });
    context.block.action({ id: "notification.clear_read_updates", run: async (input) => {
      const { updates } = update_snapshot_schema.parse(input);
      if (await this.require_store().update_inbox(updates, "clear_read")) this.changed();
      return { status: "cleared", snapshot: await this.read_snapshot() as unknown as BlockJsonValue };
    } });
    context.block.action({ id: "notification.respond", run: async (input) => {
      const value = response_schema.parse(input) as unknown as BlockInteractionResponse;
      const result = await context.system.respond_agent_interaction(value);
      this.changed();
      return result;
    } });
    this.changed();
  }

  dispose(): void {
    this.unregister?.();
    this.unregister = undefined;
    this.context = undefined;
    this.store = undefined;
    this.query = undefined;
    this.snapshot = undefined;
    this.last_snapshot = undefined;
    this.in_flight = undefined;
    this.visible_targets.clear();
  }

  /** 受信宿主同步撤销失焦窗口，再异步持久化可见原会话的普通更新已读。 */
  observe_view(view_id: string, target?: BlockNotificationTarget): Promise<void> {
    if (!target || target.kind === "block") { this.visible_targets.delete(view_id); return Promise.resolve(); }
    const parsed = target_schema.parse(target) as BlockNotificationTarget;
    this.visible_targets.set(view_id, parsed);
    return this.require_store().mark_target_read(parsed, () => this.visible_targets.get(view_id) === parsed).then((changed) => { if (changed) this.changed(); });
  }

  /** 所有消费者共用一份版本快照，变更发生在读取中时重读，不丢失在途事件。 */
  private async read_snapshot(): Promise<NotificationListResult> {
    if (this.snapshot) return this.snapshot;
    if (this.in_flight) return await this.in_flight;
    const query = this.query;
    if (!query) throw new Error("Notification Block is not initialized");
    const operation = (async () => {
      for (;;) {
        const revision = this.revision;
        const snapshot = await query.snapshot(revision);
        if (query !== this.query) throw new Error("Notification Block was disposed");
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
  private async publish(source: BlockNotificationSource, input: BlockNotificationInput): Promise<void> {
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
    if (!this.store || !this.context) throw new Error("Notification Block is not initialized");
    return this.store;
  }
}
