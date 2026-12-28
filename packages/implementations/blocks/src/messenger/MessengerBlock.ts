/** MessengerBlock：Desktop Channel 工作区与可靠消息运行时的 City 级所有者。 */

import { hook, type HookInput } from "@downcity/city/block";
import { MessengerAccountMutations } from "./host/MessengerAccountMutations.js";
import { WechatLoginService } from "./accounts/WechatLogin.js";
import { QqLoginService } from "./accounts/QqLogin.js";
import { register_qq_login_host_actions } from "./host/QqLoginHostActions.js";
import { register_wechat_login_host_actions } from "./host/WechatLoginHostActions.js";
import { Block, action, event, type BlockActionResult } from "@downcity/city/block";
import { SESSION_KIND_CHANNEL, SESSION_TYPE_CHAT } from "@downcity/type";
import type {
  BlockSessionHooks,
  BlockContext,
  StepSnapshot,
  BlockLifecycleContext,
} from "@downcity/city/block";
import { read_messenger_accounts_config } from "./accounts/MessengerAccountConfig.js";
import { FeishuAppRegistrationService } from "./accounts/FeishuAppRegistration.js";
import { register_messenger_account_host_actions } from "./host/MessengerAccountHostActions.js";
import { MessengerInteractionManagement } from "./runtime/MessengerInteractionManagement.js";
import { received_watch } from "./runtime/MessengerReceived.js";
import { MessengerRuntime } from "./runtime/MessengerRuntime.js";
import { buildMessengerBlockSystem } from "./runtime/MessengerBlockSystem.js";
import { messenger_content_schema, messenger_target_fields } from "./runtime/MessengerContentSchema.js";
import { z } from "zod";

const once_key_schema = z.string().trim().min(1).max(512);
const session_input = z.object({
  session_id: z.string().min(1).optional(),
}).strict();

const accounts_input = z.object({}).strict();
const targets_input = z.object({ account_id: z.string().trim().min(1).optional() }).strict();
const receipt_input = z.object({ ...messenger_target_fields, once_key: once_key_schema }).strict();
const send_input = z.object({
  ...messenger_target_fields,
  content: messenger_content_schema,
  once_key: once_key_schema.optional(),
  available_at: z.number().int().nonnegative().optional(),
}).strict();
const react_input = z.object({
  ...messenger_target_fields,
  message_id: z.string().trim().regex(/^[1-9]\d*$/, "Telegram message_id must be a positive integer"),
  emoji: z.string().min(1),
  is_big: z.boolean().optional(),
}).strict();

/** Messenger Block 的唯一 City 级实现。 */
export class MessengerBlock extends Block {
  /** 订阅时解析当前实例的消息源。 */
  @event()
  readonly received = { event: received_watch(() => this.require_runtime().received) };

  /** 宿主按所有者端口注册，引用与入口关闭均由 Messenger Runtime 负责。 */
  get agent_resources() { return this.require_runtime().agent_resources; }

  /** 只读当前绑定的外部对话名称；不启动渠道、不向界面暴露路由或账号标识。 */
  session_subject(agent_id: string, session_id: string) {
    return this.runtime?.session_subject(agent_id, session_id);
  }

  /** 当前 Block 的中英文展示标题，宿主按界面语言选择。 */
  readonly title_locales = { zh: "聊天频道", en: "Messenger" };

  /** 完成事件统一负责自动回复，不依赖入站等待者是否仍在内存。 */
  declare readonly session_hooks: BlockSessionHooks;

  @hook("session.execution_state")
  async sync_execution({ context, value }: HookInput<"session.execution_state">) {
    if (context.session?.kind !== SESSION_KIND_CHANNEL || !context.turn) return;
    this.require_runtime().sync_execution(
      context.agent.id,
      value,
      context.turn.abort_signal,
    );
  }

  @hook("session.turn_committed", { handler_id: "channel_reply" })
  async deliver_reply({ context, value }: HookInput<"session.turn_committed">) {
    if (context.session?.kind !== SESSION_KIND_CHANNEL) return;
    this.require_runtime().commit_completion(context.agent.id, value);
  }

  /** 当前 Block 唯一的长期 Messenger Runtime。 */
  private runtime?: MessengerRuntime;

  /** 管理事实源的生命周期注册清理。 */
  private release_management?: () => void;

  /** 扫码创建飞书应用的注册会话；生命周期与 Block 一致。 */
  private readonly feishu_registration = new FeishuAppRegistrationService();

  /** 微信凭据留在宿主，扫码会话随 Block 释放。 */
  private readonly wechat_login = new WechatLoginService();
  /** 仅宿主持有 QQ 扫码返回的凭据。 */
  private readonly qq_login = new QqLoginService();

  /** 扫码与普通编辑共用配置写入队列，避免并发覆盖账号。 */
  private readonly account_mutations = new MessengerAccountMutations();

  /** 创建稳定 Action 定义；执行时解析 initialize 后的唯一 Runtime。 */
  constructor() {
    super({ name: "messenger", title: "Messengers", description: "Connects Bot Accounts and external conversations to Agent Sessions." });
  }

  @action({
    name: "context",
    description: "Read the current external chat conversation context.",
    returns:
      "conversation_id, account_id, external_chat_id, chat_type, thread_id, title, "
      + "agent_id, session_id, status, last_message_at",
    access: "read",
    input_schema: session_input,
    result: "full",
  })
  conversation_context(input: z.infer<typeof session_input>, context: BlockContext): BlockActionResult {
    const session_id = input.session_id || context.snapshot.session_id || "";
    const conversation = session_id
      ? this.require_runtime().store.get_conversation_by_session(session_id)
      : null;
    if (!conversation || conversation.agent_id !== context.agent.id) {
      return { success: false, error: "Current Session is not a Messenger conversation" };
    }
    return { success: true, data: { ...conversation } };
  }

  @action({
    description: "List configured Messenger Bot Accounts without credentials. Agent assignment only controls incoming chats.",
    returns: "accounts(account_id, name, provider, enabled, connection_state)",
    access: "read",
    input_schema: accounts_input,
  })
  accounts() {
    return this.require_runtime().list_outbound_accounts();
  }

  @action({
    description: "List known external chat targets across Agents. These are addresses, not conversation histories; sending does not require a known target.",
    returns: "targets(account_id, chat_id, chat_type, thread_id, title, last_message_at)",
    access: "read",
    input_schema: targets_input,
  })
  targets(input: z.infer<typeof targets_input>) {
    return this.require_runtime().store.list_conversations(input.account_id).map(conversation => ({
      account_id: conversation.account_id,
      chat_id: conversation.external_chat_id,
      chat_type: conversation.chat_type,
      ...(conversation.thread_id ? { thread_id: conversation.thread_id } : {}),
      ...(conversation.title ? { title: conversation.title } : {}),
      ...(conversation.last_message_at ? { last_message_at: conversation.last_message_at } : {}),
    }));
  }

  @action({
    description: "Read the existing Outbox receipt for this Agent, Workspace, destination and once_key. Never sends or retries.",
    returns: "delivery_id, status and optional external_message_id, or null if no entry exists",
    access: "read",
    input_schema: receipt_input,
  })
  receipt(input: z.infer<typeof receipt_input>, context: BlockContext) {
    return this.require_runtime().read_receipt(context.agent.id, context.workspace?.id, input, input.once_key);
  }

  @action({
    description: "Send ordered text and attachments to a Bot Account and external chat. Wait up to 15 seconds for platform confirmation after enqueueing; future sends return immediately. No Session or Conversation ownership is required. Local files are read from the caller Workspace. For one text block, once_key reuses the first Outbox entry for this Agent, Workspace and destination.",
    returns: "outcome (confirmed by platform, scheduled, queued, unknown while pending, or unconfirmed requiring review), delivery_id, Outbox status, account_id, chat_id, optional thread_id and external_message_id. Never resend an uncertain result automatically.",
    access: "write",
    input_schema: send_input,
  })
  async send(input: z.infer<typeof send_input>, context: BlockContext) {
    const delivery = await this.require_runtime().send_from_agent({
      ...input,
      agent_id: context.agent.id,
      workspace: context.workspace,
      abort_signal: context.abort_signal,
    });
    // success 表示操作已受理；本次平台结果由 outcome 表达，保留队列状态供程序核对。
    return {
      ...delivery,
      account_id: input.account_id,
      chat_id: input.chat_id,
      ...(input.thread_id ? { thread_id: input.thread_id } : {}),
    };
  }

  @action({
    description: "Reliably enqueue a Telegram reaction using an explicit Bot Account, chat and platform message ID. The receipt is acceptance, not platform delivery.",
    returns: "delivery_id, status, account_id, chat_id",
    access: "write",
    input_schema: react_input,
    result: "full",
  })
  react(input: z.infer<typeof react_input>, context: BlockContext): BlockActionResult {
    try {
      const delivery = this.require_runtime().react_from_agent({ ...input, agent_id: context.agent.id });
      // 关键点（中文）：与 send 一致，返回值描述的是受理状态。
      return {
        success: true,
        data: {
          delivery_id: delivery.delivery_id,
          status: delivery.status,
          account_id: input.account_id,
          chat_id: input.chat_id,
        },
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /** System Provider 只投影静态提示资产，不产生启动副作用。 */
  readonly system = async (
    context: BlockContext,
    execution_context?: StepSnapshot,
  ): Promise<string> => {
    const session_id = execution_context?.session_id;
    const channel = execution_context?.session_type === SESSION_TYPE_CHAT && execution_context.session_kind === SESSION_KIND_CHANNEL && session_id
      ? this.runtime?.session_provider(context.agent.id, session_id)
      : undefined;
    return buildMessengerBlockSystem(channel);
  };

  /** 从 City 唯一配置恢复全部 enabled Bot Account 和可靠 Worker。 */
  async initialize(context: BlockLifecycleContext): Promise<void> {
    context.abort_signal.throwIfAborted();
    const config = read_messenger_accounts_config(context.config.get());
    const { agents, blocks } = this.city;
    const interaction = blocks.interaction;
    if (!interaction) throw new Error('messenger_interaction_unavailable');
    const runtime = new MessengerRuntime(context, agents, interaction);
    this.runtime = runtime;
    const management = new MessengerInteractionManagement(context, runtime.agent_resources);
    this.release_management = interaction.register_management(management, () => runtime.drain_interactions());
    for (const action_id of ["interactions.grant", "interactions.revoke"]) {
      context.block.action({ id: action_id, run: async input => await management.invoke(action_id, input) as import("@downcity/city/block").BlockJsonValue });
    }
    register_messenger_account_host_actions(context, () => this.require_runtime(), this.feishu_registration, this.account_mutations);
    register_qq_login_host_actions(context, () => this.require_runtime(), this.qq_login, this.account_mutations);
    register_wechat_login_host_actions(context, () => this.require_runtime(), this.wechat_login, this.account_mutations);
    await runtime.initialize(config.accounts);
    context.abort_signal.throwIfAborted();
  }

  /** 释放 Worker、在途 Turn、Connector 和 Store。 */
  async dispose(): Promise<void> {
    const runtime = this.runtime;
    this.feishu_registration.dispose();
    await this.qq_login.dispose();
    await this.wechat_login.dispose();
    if (runtime) await runtime.dispose();
    if (this.runtime === runtime) this.runtime = undefined;
    this.release_management?.();
    this.release_management = undefined;
  }

  /** 返回 initialize 后可用的唯一 Runtime。 */
  private require_runtime(): MessengerRuntime {
    const runtime = this.runtime;
    if (!runtime) throw new Error("Messenger Block is not initialized");
    return runtime;
  }
}
