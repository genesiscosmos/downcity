/**
 * `@downcity/blocks/messenger` 独立公开入口。
 *
 * 关键点（中文）
 * - 只公开 City 级 MessengerBlock、Bot Account 配置与 Messenger Access 能力。
 * - 不加载其他内建 block 的入口模块。
 */

export { MessengerBlock } from "./messenger/MessengerBlock.js";
export type {
  MessengerTextBlock,
  MessengerAttachmentBlock,
  MessengerContentBlock,
  MessengerOutboundTarget,
  MessengerSendInput,
  MessengerReactInput,
} from "./messenger/types/MessengerContent.js";
export {
  MessengerAccessService,
  is_messenger_access_channel,
  resolve_messenger_access_scope,
} from "./messenger/access/MessengerAccessService.js";
export { get_messenger_access_db_path } from "./messenger/access/MessengerAccessStore.js";
export type {
  WechatAccountConfig,
  MessengerAccountConfig,
  MessengerAccountDraft,
  MessengerAccountsConfig,
  MessengerAccountView,
  MessengerProvider,
} from "./messenger/types/MessengerAccount.js";
export type {
  MessengerAccessAccount,
  MessengerAccessMode,
  MessengerAccessPolicy,
  MessengerAccessDecision,
  MessengerAccessDecisionReason,
  MessengerAccessIdentityInput,
  MessengerAccessPrincipal,
  MessengerAccessScope,
  MessengerAccessServiceOptions,
  MessengerAccessSnapshot,
} from "./messenger/types/MessengerAccess.js";
