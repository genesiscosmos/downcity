/** Downcity 官方 Power 的浏览器安全 Renderer 注册表，组合 activity 与已有业务 UI 插槽。 */

import { create_power_ui, CITY_POWER_RENDERERS, type PowerUiOptions } from "@downcity/city/power/react";
import { power_model_config_view } from "./shared/renderer/PowerModelConfig.js";
import type { PowerRendererDefinition } from "@downcity/city/power/react";
import { TASK_ACTIVITY_RENDERER } from "@/builtin/renderer/BuiltinActivity.js";
import { UI_POWER_RENDERER } from "@/ui/renderer/UIRenderer.js";
import { MESSENGER_POWER_RENDERER } from "@/messenger/renderer/MessengerPowerRenderer.js";
import { MEMORY_POWER_RENDERER } from "@/memory/renderer/MemoryPowerRenderer.js";
import { MCP_POWER_RENDERER } from "@/mcp/renderer/McpPowerRenderer.js";
import { SKILL_POWER_RENDERER } from "@/skill/renderer/SkillPowerRenderer.js";
import { WEB_POWER_RENDERER } from "@/web/renderer/WebPowerRenderer.js";
import { EMAIL_POWER_RENDERER } from "@/email/renderer/EmailPowerRenderer.js";
import { NOTIFICATION_POWER_RENDERER } from "@/notification/renderer/NotificationPowerRenderer.js";

/** Inbox 宿主适配工厂；Desktop 注入原有 Interaction 表单和受信私密入口。 */
export { NOTIFICATION_POWER_RENDERER, create_notification_power_renderer } from "@/notification/renderer/NotificationPowerRenderer.js";
export type { NotificationInteractionItem, NotificationListResult, NotificationRendererOptions } from "@/notification/types/NotificationRenderer.js";

/** Memory 集合与独立详情适配；宿主将输入检查绑定到当前资源 tab。 */
export { create_memory_power_renderer } from "@/memory/renderer/MemoryPowerRenderer.js";
export { memory_detail_view, type MemoryDetailViewProps } from "@/memory/renderer/MemoryDetailView.js";
export { MemoryLeaveGuard } from "@/memory/renderer/MemoryLeaveGuard.js";

/** Web 分类设置由宿主注入导航保护，不将凭据暴露给导航状态。 */
export { create_web_power_renderer, type WebRendererOptions } from "@/web/renderer/WebPowerRenderer.js";

/** Desktop 注入普通 Chat 导航，邮件外发仍由真实会话完成审批。 */
export { create_email_power_renderer } from "@/email/renderer/EmailPowerRenderer.js";
export type { EmailComposeSession, EmailRendererOptions } from "@/email/types/EmailDesktop.js";

export { view_renderer_id } from "./ui/ViewProtocol.js";

/** 官方 Power ID 到 Renderer 定义的稳定映射。 */
export const BUILTIN_POWER_RENDERERS: Readonly<Record<string, PowerRendererDefinition>> = {
  task: { activity: TASK_ACTIVITY_RENDERER, config: power_model_config_view },
  notification: NOTIFICATION_POWER_RENDERER,
  ui: UI_POWER_RENDERER,
  skills: SKILL_POWER_RENDERER,
  mcp: MCP_POWER_RENDERER,
  messenger: MESSENGER_POWER_RENDERER,
  memory: MEMORY_POWER_RENDERER,
  web: WEB_POWER_RENDERER,
  email: EMAIL_POWER_RENDERER,
};

/** Complete common UI host with official defaults and explicit product adaptations. */
export function create_powers_ui(options: Omit<PowerUiOptions, "default_renderers">) {
  return create_power_ui({ ...options, default_renderers: { ...CITY_POWER_RENDERERS, ...BUILTIN_POWER_RENDERERS } });
}
