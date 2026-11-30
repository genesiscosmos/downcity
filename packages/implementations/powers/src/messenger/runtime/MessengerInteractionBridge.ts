/**
 * Messenger 与原 Session Interaction 的唯一桥接。
 * 先订阅再查询，按原请求完整身份持久绑定；每次回答重读 canonical 状态和 Access。
 * 只有明确来源 Turn 的唯一发送者可以回答，群成员资格不授予代答或宿主审批权限。
 * 创建消息发生不确定失败时保留记录且不重发；更新既有消息可在后续刷新中安全重试。
 */
import { resolve_interaction_sources } from "./MessengerInteractionSources.js";
import { randomBytes } from "node:crypto";
import type { SessionDescriptor } from "@downcity/type";
import type { MessengerAgentInteraction, MessengerInteractionInput } from "@/messenger/types/MessengerInteraction.js";
import type { MessengerInteractionBinding } from "@/messenger/types/MessengerInteractionBinding.js";
import type { MessengerInteractionBridgeOptions } from "@/messenger/types/MessengerInteractionBridge.js";
import { interaction_view, public_questions } from "./MessengerInteractionView.js";
import { FEISHU_CARD_CALLBACK_AVAILABLE } from "@/messenger/channels/feishu/FeishuInteraction.js";

/** 生命周期由 MessengerRuntime 持有；串行链同时防止双击、并行回复与订阅更新竞争。 */
export class MessengerInteractionBridge {
  private readonly subscriptions = new Map<string, () => void>();
  private chain: Promise<unknown> = Promise.resolve();
  /** 慢网络下合并周期刷新，避免在串行链积累无界扫描。 */
  private refresh_promise?: Promise<void>;
  private timer?: ReturnType<typeof setInterval>;
  private stopped = false;

  constructor(private readonly options: MessengerInteractionBridgeOptions) {}

  /** 建立订阅；周期补齐动态 Agent 与连接恢复后的未展示请求。 */
  async initialize(): Promise<void> {
    await this.refresh();
    this.timer = setInterval(() => { void this.refresh(); }, 3000);
    this.timer.unref?.();
  }

  /** 撤销订阅并等待已接收动作落盘，Store 由 Runtime 最后关闭。 */
  async dispose(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    for (const release of this.subscriptions.values()) release();
    this.subscriptions.clear();
    await this.chain;
  }

  /** 原始 Turn 路由持久化之后重新扫描，覆盖 prompt 返回前已产生的交互。 */
  refresh(): Promise<void> {
    if (this.refresh_promise) return this.refresh_promise;
    const operation = this.serial(async () => {
      if (this.stopped) return;
      const agents = await this.options.context.system.list_agents();
      if (this.stopped) return;
      const ids = new Set(agents.map((agent) => agent.agent_id));
      for (const [id, release] of this.subscriptions) {
        if (!ids.has(id)) { release(); this.subscriptions.delete(id); }
      }
      for (const agent_id of ids) {
        if (this.stopped) return;
        if (!this.subscriptions.has(agent_id)) {
          this.subscriptions.set(agent_id, this.options.context.system.subscribe_agent_interactions({ agent_id,
            listener: (change) => {
              const event = change as unknown as { /** 变化类型。 */ type: string; /** 原请求快照。 */ item?: MessengerAgentInteraction };
              if (event.type === "updated" && event.item) void this.serial(async () => {
                if (!this.stopped) await this.project(agent_id, event.item!);
              });
              else void this.refresh();
            },
          }));
        }
        const pending = await this.pending(agent_id);
        for (const item of pending) await this.project(agent_id, item);
        for (const binding of this.options.store.interactions.list().filter((entry) => entry.agent_id === agent_id && entry.state !== "closed")) {
          if (!pending.some((item) => same_reference(item, binding))) await this.close(binding, "已完成或取消");
        }
      }
      for (const binding of this.options.store.interactions.list()) {
        if (!ids.has(binding.agent_id) && binding.state !== "closed") await this.close(binding, "来源已移除");
        else if (binding.state === "closed") await this.render_closed(binding);
      }
    });
    this.refresh_promise = operation;
    const release = () => { if (this.refresh_promise === operation) this.refresh_promise = undefined; };
    void operation.then(release, release);
    return operation;
  }

  /** 文本和按钮统一入口，未匹配的普通回复继续原聊天流程。 */
  receive(account_id: string, input: MessengerInteractionInput): Promise<{ handled: boolean; text?: string }> {
    return this.serial(async () => {
      if (this.stopped) return { handled: true, text: "Messenger 已停止" };
      const bindings = this.options.store.interactions.list();
      const binding = bindings.find((entry) => entry.account_id === account_id && entry.chat_id === input.chat_id
        && entry.message_ids.includes(input.message_id));
      if (!binding) return { handled: Boolean(input.value?.startsWith("mi:")), text: "问题已失效或不属于此聊天" };
      if (!input.user_id || input.user_id !== binding.user_id) return { handled: true, text: "只有发起此请求的用户可以回答" };
      if (binding.state !== "pending" || binding.delivery_state !== "sent") return { handled: true, text: "请在原宿主查看此请求的当前状态" };
      const route = this.options.store.get_conversation(binding.conversation_id);
      const source_ids = this.options.store.completion_routes.get(binding.source_agent_id, binding.source_session_id, binding.source_turn_id);
      if (!route || route.status !== "active" || route.agent_id !== binding.source_agent_id || route.session_id !== binding.source_session_id
        || !source_ids?.length || source_ids.some((id) => {
          const inbound = this.options.store.get_inbound(id);
          return inbound?.conversation_id !== binding.conversation_id || inbound.message.sender_id !== binding.user_id;
        })) return { handled: true, text: "来源已变化，请在原宿主回答" };
      if (input.event_id && binding.processed_events.includes(input.event_id)) return { handled: true, text: "此回答已处理" };
      const access = await this.options.evaluate_access(binding);
      if (!access.allowed) return { handled: true, text: "当前发送者未获此聊天授权，请联系管理员在 Messenger Access 处理" };
      const item = (await this.pending(binding.agent_id)).find((candidate) => same_reference(candidate, binding));
      if (!item?.can_respond) { await this.close(binding, "请求已结束"); return { handled: true, text: "请求已结束" }; }
      const questions = public_questions(item);
      const question = questions?.[binding.question_index];
      if (!question || binding.message_ids[binding.question_index] !== input.message_id) return { handled: true, text: "请回答当前问题" };
      let answer: string | string[];
      if (question.type === "text") {
        if (!input.text?.trim() || input.value) return { handled: true, text: "请回复本条问题消息的文本" };
        answer = input.text;
      } else {
        const prefix = `mi:${binding.binding_id}:${binding.question_index}:`;
        if (!input.value?.startsWith(prefix)) return { handled: true, text: "此按钮无效，请使用当前问题的按钮" };
        const action = input.value.slice(prefix.length);
        if (action === "submit" && question.type === "multi_select") answer = [...binding.selected];
        else {
          if (!/^\d+$/.test(action)) return { handled: true, text: "选项无效" };
          const option = question.options?.[Number(action)];
          if (!option) return { handled: true, text: "选项无效" };
          if (question.type === "multi_select") {
            binding.selected = binding.selected.includes(option.value) ? binding.selected.filter((value) => value !== option.value) : [...binding.selected, option.value];
            if (input.event_id) binding.processed_events.push(input.event_id);
            binding.answered_by = input.user_id; binding.answered_at = Date.now();
            this.options.store.interactions.save(binding);
            await this.render(binding, item);
            return { handled: true, text: "选择已更新，点击提交完成本题" };
          }
          answer = option.value;
        }
      }
      if (input.event_id) binding.processed_events.push(input.event_id);
      binding.answers.push({ question_id: question.question_id, value: answer });
      binding.answered_by = input.user_id; binding.answered_at = Date.now(); binding.selected = [];
      // 最后一题先交给原 Session 原子验证，失败保留本题以便真实用户重试。
      if (binding.answers.length === questions!.length) {
        try {
          await this.options.context.system.respond_agent_interaction({ agent_id: binding.agent_id, reference: binding.reference,
            response: { type: "question", outcome: "resolved", payload: { answers: binding.answers.map((entry) => ({ question_id: entry.question_id, value: entry.value })) } } });
        } catch {
          binding.answers.pop(); binding.processed_events = binding.processed_events.filter((id) => id !== input.event_id); this.options.store.interactions.save(binding);
          return { handled: true, text: "原请求未接受回答，请查看原 Session 后重试" };
        }
        this.options.store.interactions.save(binding);
        await this.close(binding, "已回答");
      } else {
        // 前序题目移除按钮；后序题目持有独立消息，旧消息无法回答新题。
        await this.disable_message(binding, input.message_id, "本题已回答。");
        binding.question_index += 1; binding.delivery_state = "ready"; binding.rendered_text = undefined;
        this.options.store.interactions.save(binding);
        await this.render(binding, item);
      }
      return { handled: true, text: "回答已收到" };
    });
  }

  /** 新投影只从精确来源轮次归属，无法确认唯一发送者时留在宿主。 */
  private async project(agent_id: string, item: MessengerAgentInteraction): Promise<void> {
    let binding = this.options.store.interactions.find(agent_id, item.reference);
    if (binding && (item.interaction.status !== "pending" || !item.can_respond)) { await this.close(binding, item.interaction.status); return; }
    if (!binding) {
      if (item.interaction.status !== "pending" || !item.can_respond) return;
      const parent = (item as MessengerAgentInteraction & Partial<SessionDescriptor>).parent;
      const source_agent = parent?.agent_id || agent_id;
      const source_session = parent?.session_id || item.reference.session_id;
      const source_turn = parent?.turn_id || (!parent ? item.reference.turn_id : undefined);
      if (!source_turn) return;
      const inbound_ids = await resolve_interaction_sources(this.options, source_agent, source_session, source_turn, parent ? (item as MessengerAgentInteraction & Partial<SessionDescriptor>).parent_session_type : item.reference.session_type);
      if (!inbound_ids?.length) return;
      const sources = inbound_ids.map((id) => this.options.store.get_inbound(id));
      const first = sources[0];
      if (!first?.conversation_id || sources.some((entry) => !entry || entry.conversation_id !== first.conversation_id
        || entry.message.sender_id !== first.message.sender_id || !entry.message.sender_id)) return;
      const route = this.options.store.get_conversation(first.conversation_id);
      const account = this.options.accounts().find((entry) => entry.account_id === first.account_id && entry.enabled);
      if (!route || route.agent_id !== source_agent || route.session_id !== source_session || route.status !== "active" || !account) return;
      const questions = public_questions(item);
      // 飞书选择题等待公开回调方案决定，不发送不可工作的按钮，也不自行降级。
      if (account.provider === "feishu" && !FEISHU_CARD_CALLBACK_AVAILABLE && questions?.some((question) => question.type !== "text")) return;
      binding = {
        binding_id: randomBytes(12).toString("hex"), agent_id, reference: item.reference,
        source_agent_id: source_agent, source_session_id: source_session, source_turn_id: source_turn,
        account_id: route.account_id, conversation_id: route.conversation_id, inbound_ids,
        user_id: first.message.sender_id, chat_id: route.external_chat_id, chat_type: route.chat_type,
        thread_id: route.thread_id, reply_to_message_id: first.message.external_message_id,
        message_ids: [], question_index: 0, answers: [], selected: [], processed_events: [],
        state: questions ? "pending" : "host", delivery_state: "ready",
      };
      this.options.store.interactions.save(binding);
    }
    if (binding.state !== "closed") {
      const route = this.options.store.get_conversation(binding.conversation_id);
      const sources = this.options.store.completion_routes.get(binding.source_agent_id, binding.source_session_id, binding.source_turn_id);
      if (!route || route.status !== "active" || route.agent_id !== binding.source_agent_id || route.session_id !== binding.source_session_id
        || !sources?.length || sources.some((id) => {
          const inbound = this.options.store.get_inbound(id);
          return inbound?.conversation_id !== binding!.conversation_id || inbound.message.sender_id !== binding!.user_id;
        })) { await this.close(binding, "来源已变化，请在宿主回答"); return; }
      await this.render(binding, item);
    }
  }

  private async pending(agent_id: string): Promise<MessengerAgentInteraction[]> {
    return await this.options.context.system.list_agent_interactions({ agent_id }) as unknown as MessengerAgentInteraction[];
  }

  /** 发送前落盘不确定窗口，平台 ID 确认后才允许回答。 */
  private async render(binding: MessengerInteractionBinding, item: MessengerAgentInteraction): Promise<void> {
    const connector = this.options.connector(binding.account_id);
    if (!connector || binding.delivery_state === "uncertain" || binding.delivery_state === "sending") return;
    const view = interaction_view(binding, item);
    const signature = JSON.stringify([view.text, view.buttons]);
    if (signature === binding.rendered_text) return;
    const message_id = binding.message_ids[binding.question_index];
    if (!message_id) { binding.delivery_state = "sending"; this.options.store.interactions.save(binding); }
    try {
      const id = await connector.send_interaction({ ...view, message_id });
      if (!message_id) binding.message_ids.push(id);
      binding.delivery_state = "sent"; binding.rendered_text = signature;
      this.options.store.interactions.save(binding);
    } catch {
      if (!message_id) binding.delivery_state = "uncertain";
      this.options.store.interactions.save(binding);
      this.options.context.logger.warn("Messenger interaction presentation failed", { binding_id: binding.binding_id });
    }
  }

  private async close(binding: MessengerInteractionBinding, reason: string): Promise<void> {
    binding.state = "closed"; binding.closed_reason = reason;
    this.options.store.interactions.save(binding);
    await this.render_closed(binding);
  }

  /** 终态更新可重复，所有历史消息的按钮均移除。 */
  private async render_closed(binding: MessengerInteractionBinding): Promise<void> {
    const text = `此请求已结束（${binding.closed_reason || "不可响应"}）。`;
    if (binding.rendered_text === text) return;
    if (!this.options.connector(binding.account_id)) return;
    try {
      for (const id of binding.message_ids) await this.disable_message(binding, id, text);
      binding.rendered_text = text; this.options.store.interactions.save(binding);
    } catch { this.options.context.logger.warn("Messenger interaction status update failed", { binding_id: binding.binding_id }); }
  }

  private async disable_message(binding: MessengerInteractionBinding, message_id: string, text: string): Promise<void> {
    await this.options.connector(binding.account_id)?.send_interaction({ chat_id: binding.chat_id, message_id, text, buttons: [] });
  }

  /** 排队期间错误不污染后续请求；日志不输出用户答案或原始 payload。 */
  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.chain.then(operation);
    this.chain = next.catch(() => { this.options.context.logger.warn("Messenger interaction synchronization failed"); });
    return next;
  }
}

/** 完整原始引用比较，不能只比较 interaction_id。 */
function same_reference(item: MessengerAgentInteraction, binding: MessengerInteractionBinding): boolean {
  return item.reference.session_type === binding.reference.session_type && item.reference.session_id === binding.reference.session_id
    && item.reference.turn_id === binding.reference.turn_id && item.reference.interaction_id === binding.reference.interaction_id;
}
