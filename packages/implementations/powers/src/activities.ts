/**
 * 只注册可在宿主同步调用的活动描述；不导入页面、样式、业务执行器或用户插件。
 * describe 共用各 Power 自己的业务状态、资源、错误及多语言规则。
 */
import { CITY_POWER_RENDERERS, type PowerActivityRenderer } from "@downcity/city/power/react";
import { EMAIL_ACTIVITY_RENDERER } from "./email/renderer/EmailActivity.js";
import { MEMORY_ACTIVITY_RENDERER, MESSENGER_ACTIVITY_RENDERER, NOTIFICATION_ACTIVITY_RENDERER,
  SKILL_ACTIVITY_RENDERER, TASK_ACTIVITY_RENDERER, UI_ACTIVITY_RENDERER, WEB_ACTIVITY_RENDERER } from "./builtin/renderer/BuiltinActivity.js";

export { preview_ui_tool } from "./ui/renderer/UIPreview.js";

const activities = new Map<string, PowerActivityRenderer>([
  ["email", EMAIL_ACTIVITY_RENDERER], ["memory", MEMORY_ACTIVITY_RENDERER], ["messenger", MESSENGER_ACTIVITY_RENDERER],
  ["notification", NOTIFICATION_ACTIVITY_RENDERER], ["skill", SKILL_ACTIVITY_RENDERER], ["task", TASK_ACTIVITY_RENDERER],
  ["ui", UI_ACTIVITY_RENDERER], ["web", WEB_ACTIVITY_RENDERER],
]);

/** 未注册的 Power 由宿主根据其公开摘要展示，不在主进程动态加载插件。 */
export function builtin_activity(name: string): PowerActivityRenderer | undefined {
  return activities.get(name) ?? (Object.hasOwn(CITY_POWER_RENDERERS, name) ? CITY_POWER_RENDERERS[name]?.activity : undefined);
}
