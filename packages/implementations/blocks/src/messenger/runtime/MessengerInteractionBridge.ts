/**
 * Messenger 与原 Session Interaction 的唯一桥接。
 * 先订阅再查询，按原请求完整身份持久绑定；每次回答重读 canonical 状态和 Access。
 * 来源问答要求精确唯一发送者；跨来源管理及审批另由 City 显式授权，群成员资格不授予权限。
 * 创建消息发生不确定失败时保留记录且不重发；更新既有消息可在后续刷新中安全重试。
 */
import { interaction_bindings, management_grant, same_interaction, source_valid } from "./MessengerInteractionRouting.js";
import type { MessengerAgentInteraction, MessengerInteractionInput } from "@/messenger/types/MessengerInteraction.js";
import type { MessengerInteractionBinding } from "@/messenger/types/MessengerInteractionBinding.js";
import type { MessengerInteractionBridgeOptions } from "@/messenger/types/MessengerInteractionBridge.js";
import { interaction_view, public_questions, questions_fit } from "./MessengerInteractionView.js";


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
          if (!pending.some((item) => same_interaction(item, binding))) await this.close(binding, "已完成或取消");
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
      const open_id = /^mi:([a-f0-9]{24}):open$/.exec(input.value ?? "")?.[1];
      const binding = this.options.store.interactions.list().find((entry) => entry.account_id === account_id && entry.chat_id === input.chat_id
        && (open_id ? entry.binding_id === open_id && Boolean(entry.inbox_message_ids?.includes(input.message_id)) : entry.message_ids.includes(input.message_id)));
      if (!binding) return { handled: Boolean(input.value?.startsWith("mi:")), text: "请求已失效或不属于此聊天" };
      if (!input.user_id || input.user_id !== binding.user_id || input.chat_type !== binding.chat_type || input.thread_id !== binding.thread_id) {
        return { handled: true, text: "此入口不属于当前用户或话题" };
      }
      if (!await this.authorized(binding)) { await this.close(binding, "当前授权或来源已变化"); return { handled: true, text: "当前授权或来源已变化，请在宿主处理" }; }
      if (input.event_id && binding.processed_events.includes(input.event_id)) return { handled: true, text: "此操作已处理" };
      const item = (await this.pending(binding.agent_id)).find((candidate) => same_interaction(candidate, binding));
      if (!item?.can_respond) { await this.close(binding, "请求已结束"); return { handled: true, text: "请求已结束" }; }
      if (binding.submission_state) return { handled: true, text: "已提交，请在原 Session 核对结果；不会重复提交" };
      if (open_id) {
        await this.render(binding, item);
        const message_id = binding.message_ids[binding.question_index];
        if (message_id) await this.options.connector(account_id)?.send_interaction({ chat_id: binding.chat_id,
          thread_id: binding.thread_id, reply_to_message_id: message_id, text: "请在所引用的原请求消息中处理。", buttons: [] });
        return { handled: true, text: "已定位原请求" };
      }
      if (binding.state !== "pending" || binding.delivery_state !== "sent") return { handled: true, text: "请在原宿主查看此请求的当前状态" };
      if (!binding.request_snapshot || binding.request_snapshot !== JSON.stringify(item.interaction.request)) {
        await this.close(binding, "请求内容已变化，请回宿主重新核对");
        return { handled: true, text: "请求内容已变化，请回宿主重新核对" };
      }
      if (item.interaction.request.type === "approval") {
        const action = input.value === `mi:${binding.binding_id}:approve` ? "approved"
          : input.value === `mi:${binding.binding_id}:deny` ? "denied" : undefined;
        if (!action || !binding.can_approve || binding.mode !== "management" || binding.message_ids[0] !== input.message_id) {
          return { handled: true, text: "请核对原操作并使用批准一次或拒绝按钮" };
        }
        return await this.submit(binding, input, { type: "approval", outcome: action === "approved" ? "resolved" : "denied", payload: { decision: action } });
      }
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
      // 最后一题交给原 Session 的唯一串行提交点；不确定结果不能通过重新点击重放。
      if (binding.answers.length === questions!.length) {
        return await this.submit(binding, input, { type: "question", outcome: "resolved", payload: {
          answers: binding.answers.map((entry) => ({ question_id: entry.question_id, value: entry.value })),
        } });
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

  /** 来源问答与授权管理共用投影；撤权、无 waiter 与终态都会使所有入口失效。 */
  private async project(agent_id: string, item: MessengerAgentInteraction): Promise<void> {
    for (const binding of await interaction_bindings(this.options, agent_id, item)) {
      if (binding.state === "closed") continue;
      if (item.interaction.status !== "pending" || !item.can_respond) { await this.close(binding, item.interaction.status); continue; }
      if (!await this.authorized(binding)) { await this.close(binding, "当前授权或来源已变化"); continue; }
      const { grants } = await this.options.context.system.interaction_management_snapshot();
      const recipient = binding.mode === "management" ? management_grant(binding, grants) : undefined;
      const presentation = await this.options.context.system.present_agent_interaction({ agent_id, reference: binding.reference, recipient });
      if (binding.request_snapshot && binding.request_snapshot !== presentation.request_snapshot) {
        await this.close(binding, "请求内容已变化，请回宿主重新核对"); continue;
      }
      binding.request_snapshot = presentation.request_snapshot;
      binding.approval_text = presentation.text;
      binding.can_approve = presentation.can_approve;
      const text_only = this.options.accounts().find((account) => account.account_id === binding.account_id)?.provider === "wechat";
      const unsupported_question = text_only && public_questions(item)?.some((question) => question.type !== "text");
      binding.state = !unsupported_question && presentation.request_snapshot && (questions_fit(binding, item) || presentation.can_approve) && !binding.submission_state ? "pending" : "host";
      if (unsupported_question) binding.approval_text = "此问题需要选项交互，请在原 Session 的宿主界面回答。";
      if (public_questions(item) && !questions_fit(binding, item)) binding.approval_text = "完整问题超过聊天展示上限，请在原 Session 的宿主界面回答。";
      this.options.store.interactions.save(binding);
      await this.render(binding, item);
    }
  }

  /** 当前准入与宿主授权均重读；来源公开问答仍要求原始唯一发送者。 */
  private async authorized(binding: MessengerInteractionBinding): Promise<boolean> {
    if (!this.options.accounts().some((account) => account.account_id === binding.account_id && account.enabled)) return false;
    const access = await this.options.evaluate_access(binding);
    if (!access.allowed || (binding.mode === "management" && !access.is_owner)) return false;
    if (binding.mode !== "management") return source_valid(this.options, binding);
    return Boolean(management_grant(binding, (await this.options.context.system.interaction_management_snapshot()).grants));
  }

  /** 最终响应只走 City 的受信入口；提交不确定时重读事实而不重放决定。 */
  private async submit(binding: MessengerInteractionBinding, input: MessengerInteractionInput,
    response: import("@downcity/type").SessionInteractionResponse): Promise<{ handled: boolean; text: string }> {
    if (binding.submission_state) return { handled: true, text: "已提交，请查看原 Session" };
    binding.submission_state = "submitting";
    binding.answered_by = input.user_id; binding.answered_at = Date.now();
    if (input.event_id && !binding.processed_events.includes(input.event_id)) binding.processed_events.push(input.event_id);
    this.options.store.interactions.save(binding);
    try {
      const access = await this.options.evaluate_access(binding);
      if (!access.allowed || !await this.authorized(binding)) throw new Error("Authorization changed");
      const channel = this.options.accounts().find(account => account.account_id === binding.account_id)?.provider;
      if (!channel || channel === "qq") throw new Error("Channel does not support interaction responses");
      const actor = await this.options.context.system.create_interaction_actor({ principal_id: access.principal_id,
        identity: { channel,
          issuer: binding.account_id, subject_id: input.user_id, chat_id: input.chat_id, chat_type: input.chat_type!, thread_id: input.thread_id },
        ...(binding.mode !== "management" ? { source: { agent_id: binding.agent_id, reference: binding.reference } } : {}),
      });
      await this.options.context.system.respond_agent_interaction({ agent_id: binding.agent_id, reference: binding.reference, response,
        actor, request_snapshot: binding.request_snapshot, event_id: input.event_id, management_grant_id: binding.grant_id });
      for (const entry of this.options.store.interactions.list().filter((entry) => entry.agent_id === binding.agent_id
        && same_interaction({ reference: binding.reference } as MessengerAgentInteraction, entry))) {
        await this.close(entry, response.type === "approval" ? (response.outcome === "resolved" ? "已批准一次" : "已拒绝") : "已回答");
      }
      return { handled: true, text: "已提交原 Session" };
    } catch {
      const current = (await this.pending(binding.agent_id)).find((item) => same_interaction(item, binding));
      if (!current?.can_respond) await this.close(binding, "已完成或取消");
      else {
        binding.submission_state = "unconfirmed"; binding.state = "host"; binding.rendered_text = undefined;
        this.options.store.interactions.save(binding);
        await this.render(binding, current);
      }
      return { handled: true, text: "请在原 Session 核对提交结果；不会重复提交" };
    }
  }

  /** Telegram /inbox 直接进入 Runtime；列表只含当前可响应且仍有权限的原请求。 */
  async inbox(account_id: string, input: MessengerInteractionInput, page = 1): Promise<{ handled: boolean; text: string }> {
    await this.refresh();
    return await this.serial(async () => {
      if (input.chat_type !== "private" || input.thread_id || !input.user_id || input.chat_id !== input.user_id) return { handled: true, text: "请在已授权的 Bot 私聊使用 /inbox" };
      const entries: MessengerInteractionBinding[] = [];
      const labels = new Map<string, string>();
      for (const binding of this.options.store.interactions.list()) {
        if (binding.account_id !== account_id || binding.chat_id !== input.chat_id || binding.user_id !== input.user_id || binding.state === "closed") continue;
        if (!await this.authorized(binding)) continue;
        const current = (await this.pending(binding.agent_id)).find((item) => same_interaction(item, binding));
        if (current?.can_respond) {
          entries.push(binding);
          const request = current.interaction.request;
          const label = public_questions(current) ? (request.title || public_questions(current)![0].question)
            : request.type === "approval" ? (request.title || "工具审批") : "宿主专用入口";
          labels.set(binding.binding_id, label.replace(/\s+/g, " ").slice(0, 38));
        }
      }
      const selected = entries.slice((page - 1) * 20, page * 20);
      if (!selected.length) return { handled: true, text: "当前没有可处理请求" };
      const list_message_id = await this.options.connector(account_id)?.send_interaction({ chat_id: input.chat_id,
        text: `待处理请求 ${entries.length} 项 · 第 ${page} 页\n选择后定位原请求。${entries.length > page * 20 ? `\n下一页：/inbox ${page + 1}` : ""}`,
        buttons: selected.map((binding, index) => [{ label: `${(page - 1) * 20 + index + 1}. ${binding.agent_id} · ${labels.get(binding.binding_id)}`.slice(0, 80), value: `mi:${binding.binding_id}:open` }]),
      });
      if (list_message_id) for (const binding of selected) {
        binding.inbox_message_ids = [...(binding.inbox_message_ids ?? []), list_message_id];
        this.options.store.interactions.save(binding);
      }
      return { handled: true, text: "" };
    });
  }

  private async pending(agent_id: string): Promise<MessengerAgentInteraction[]> {
    return await this.options.context.system.list_agent_interactions({ agent_id }) as unknown as MessengerAgentInteraction[];
  }

  /** 发送前落盘不确定窗口，平台 ID 确认后才允许回答。 */
  private async render(binding: MessengerInteractionBinding, item: MessengerAgentInteraction): Promise<void> {
    const connector = this.options.connector(binding.account_id);
    if (!connector || binding.delivery_state === "uncertain" || binding.delivery_state === "sending") return;
    if (!await this.authorized(binding)) { await this.close(binding, "当前授权或来源已变化"); return; }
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
      for (const id of binding.inbox_message_ids ?? []) await this.disable_message(binding, id, "列表已更新，请使用 /inbox 查看当前请求。");
      binding.rendered_text = text; this.options.store.interactions.save(binding);
    } catch { this.options.context.logger.warn("Messenger interaction status update failed", { binding_id: binding.binding_id }); }
  }

  private async disable_message(binding: MessengerInteractionBinding, message_id: string, text: string): Promise<void> {
    await this.options.connector(binding.account_id)?.send_interaction({ chat_id: binding.chat_id, thread_id: binding.thread_id, message_id, text, buttons: [] });
  }

  /** 排队期间错误不污染后续请求；日志不输出用户答案或原始 payload。 */
  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.chain.then(operation);
    this.chain = next.catch(() => { this.options.context.logger.warn("Messenger interaction synchronization failed"); });
    return next;
  }
}
