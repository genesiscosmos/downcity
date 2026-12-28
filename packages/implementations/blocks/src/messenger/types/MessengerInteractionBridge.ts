/** Messenger 交互桥接内部依赖；平台资源由 Runtime 所有，桥接只持有回调。 */
import type { BlockLifecycleContext } from "@downcity/city/block";
import type { BaseMessengerChannel } from "../channels/BaseMessengerChannel.js";
import type { MessengerStore } from "../storage/MessengerStore.js";
import type { MessengerAccountConfig } from "./MessengerAccount.js";
import type { IncomingMessengerAccessResult } from "../channels/BaseMessengerChannel.js";
import type { MessengerInteractionBinding } from "./MessengerInteractionBinding.js";

/** 真实平台账号、当前连接与准入入口。 */
export interface MessengerInteractionBridgeOptions {
  /** 按当前 City 目录增减 Agent 交互监听。 */
  readonly agents: import("@downcity/city/block").InstanceCity["agents"];
  /** 仅由当前 City 绑定的渠道交互入口。 */
  readonly interaction: import("@downcity/city/block").ChannelInteraction;
  /** 原 Session 交互集合与宿主日志能力。 */
  context: BlockLifecycleContext;
  /** 唯一可靠消息存储。 */
  store: MessengerStore;
  /** 每次解析当前连接，禁止持有失效 Bot 实例。 */
  connector(account_id: string): BaseMessengerChannel | undefined;
  /** 每次读取当前账号配置与目标主体。 */
  accounts(): MessengerAccountConfig[];
  /** 在真正响应前按原聊天类型重新检查发送者准入。 */
  evaluate_access(binding: MessengerInteractionBinding): Promise<IncomingMessengerAccessResult>;
}
