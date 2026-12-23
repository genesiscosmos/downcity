/** MessengerBlock：Desktop Channel 工作区与可靠消息运行时的 City 级所有者。 */

import { MessengerAccountMutations } from "./host/MessengerAccountMutations.js";
import { WechatLoginService } from "./accounts/WechatLogin.js";
import { QqLoginService } from "./accounts/QqLogin.js";
import { register_qq_login_host_actions } from "./host/QqLoginHostActions.js";
import { register_wechat_login_host_actions } from "./host/WechatLoginHostActions.js";
import type { BlockDefinition } from "@downcity/city/block";
import { SESSION_HOOK_POINTS, SESSION_KIND_CHANNEL, SESSION_TYPE_CHAT, type SessionTurnCommittedHookValue, type SessionExecutionStateHookValue } from "@downcity/type";
import type {
  BlockActions,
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
import { create_messenger_agent_actions } from "./runtime/MessengerAgentActions.js";

/** Messenger Block 的唯一 City 级实现。 */
export class MessengerBlock implements BlockDefinition {
  /** Block 稳定 ID。 */
  readonly name = "messenger";
  readonly watches = { received: received_watch(() => this.require_runtime().received) };

  /** 宿主按所有者端口注册，引用与入口关闭均由 Messenger Runtime 负责。 */
  get agent_resources() { return this.require_runtime().agent_resources; }

  /** 只读当前绑定的外部对话名称；不启动渠道、不向界面暴露路由或账号标识。 */
  session_subject(agent_id: string, session_id: string) {
    return this.runtime?.session_subject(agent_id, session_id);
  }

  /** Block 用户可见标题。 */
  readonly title = "Messengers";
  /** 当前 Block 的中英文展示标题，宿主按界面语言选择。 */
  readonly title_locales = { zh: "聊天频道", en: "Messenger" };

  /** Block 用户可见说明。 */
  readonly description = "Connects Bot Accounts and external conversations to Agent Sessions.";

  /** Agent Actions 提供 Bot 发现、显式目标发送与当前 IM 会话上下文。 */
  readonly actions: BlockActions;

  /** 完成事件统一负责自动回复，不依赖入站等待者是否仍在内存。 */
  readonly session_hooks: BlockSessionHooks = {
    effect: {
      [SESSION_HOOK_POINTS.execution_state]: [({ context, value }) => {
        if (context.session?.kind !== SESSION_KIND_CHANNEL || !context.turn) return;
        this.require_runtime().sync_execution(
          context.agent.id,
          value as unknown as SessionExecutionStateHookValue,
          context.turn.abort_signal,
        );
      }],
      [SESSION_HOOK_POINTS.turn_committed]: [Object.assign(async ({ context, value }: Parameters<NonNullable<BlockSessionHooks["effect"]>[string][number]>[0]) => {
        if (context.session?.kind !== SESSION_KIND_CHANNEL) return;
        this.require_runtime().commit_completion(context.agent.id, value as unknown as SessionTurnCommittedHookValue);
      }, { handler_id: "channel_reply" })],
    },
  };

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
    this.actions = create_messenger_agent_actions(() => this.require_runtime());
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
    const runtime = new MessengerRuntime(context);
    this.runtime = runtime;
    const management = new MessengerInteractionManagement(context, runtime.agent_resources);
    this.release_management = context.system.register_interaction_management(management);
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
