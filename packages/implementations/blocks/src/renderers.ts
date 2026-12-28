/** Downcity 官方 Block 的浏览器安全 Renderer 注册表，组合 activity 与已有业务 UI 插槽。 */

import { create_block_ui, CITY_BLOCK_RENDERERS, type BlockUiOptions } from "@downcity/city/block/react";
import { block_model_config_view } from "./shared/renderer/BlockModelConfig.js";
import type { BlockRendererDefinition } from "@downcity/city/block/react";
import { TASK_ACTIVITY_RENDERER } from "@/builtin/renderer/BuiltinActivity.js";
import { UI_BLOCK_RENDERER } from "@/ui/renderer/UIRenderer.js";
import { MESSENGER_BLOCK_RENDERER } from "@/messenger/renderer/MessengerBlockRenderer.js";
import { MEMORY_BLOCK_RENDERER } from "@/memory/renderer/MemoryBlockRenderer.js";
import { MCP_BLOCK_RENDERER } from "@/mcp/renderer/McpBlockRenderer.js";
import { SKILL_BLOCK_RENDERER } from "@/skill/renderer/SkillBlockRenderer.js";
import { WEB_BLOCK_RENDERER } from "@/web/renderer/WebBlockRenderer.js";
import { EMAIL_BLOCK_RENDERER } from "@/email/renderer/EmailBlockRenderer.js";
import { INTERACTION_BLOCK_RENDERER } from "@/notification/renderer/InteractionBlockRenderer.js";

/** Inbox 宿主适配工厂；Desktop 注入原有 Interaction 表单和受信私密入口。 */
export { InboxStore } from "@/notification/renderer/InboxStore.js";
export { INTERACTION_BLOCK_RENDERER, create_interaction_block_renderer } from "@/notification/renderer/InteractionBlockRenderer.js";
export type { NotificationInteractionItem, NotificationListResult, NotificationRendererOptions } from "@/notification/types/NotificationRenderer.js";

/** Memory 集合与独立详情适配；宿主将输入检查绑定到当前资源 tab。 */
export { create_memory_block_renderer } from "@/memory/renderer/MemoryBlockRenderer.js";
export { memory_detail_view, type MemoryDetailViewProps } from "@/memory/renderer/MemoryDetailView.js";
export { MemoryLeaveGuard } from "@/memory/renderer/MemoryLeaveGuard.js";

/** Web 分类设置由宿主注入导航保护，不将凭据暴露给导航状态。 */
export { create_web_block_renderer, type WebRendererOptions } from "@/web/renderer/WebBlockRenderer.js";

/** Desktop 注入普通 Chat 导航，邮件外发仍由真实会话完成审批。 */
export { create_email_block_renderer } from "@/email/renderer/EmailBlockRenderer.js";
export type { EmailComposeSession, EmailRendererOptions } from "@/email/types/EmailDesktop.js";

export { view_renderer_id } from "./ui/ViewProtocol.js";

/** 官方 Block ID 到 Renderer 定义的稳定映射。 */
export const BUILTIN_BLOCK_RENDERERS: Readonly<Record<string, BlockRendererDefinition>> = {
  task: { activity: TASK_ACTIVITY_RENDERER, config: block_model_config_view },
  interaction: INTERACTION_BLOCK_RENDERER,
  ui: UI_BLOCK_RENDERER,
  skills: SKILL_BLOCK_RENDERER,
  mcp: MCP_BLOCK_RENDERER,
  messenger: MESSENGER_BLOCK_RENDERER,
  memory: MEMORY_BLOCK_RENDERER,
  web: WEB_BLOCK_RENDERER,
  email: EMAIL_BLOCK_RENDERER,
};

/** Complete common UI host with official defaults and explicit product adaptations. */
export function create_blocks_ui(options: Omit<BlockUiOptions, "default_renderers">) {
  return create_block_ui({ ...options, default_renderers: { ...CITY_BLOCK_RENDERERS, ...BUILTIN_BLOCK_RENDERERS } });
}
