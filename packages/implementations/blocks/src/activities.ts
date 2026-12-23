/**
 * 只注册可在宿主同步调用的活动描述；不导入页面、样式、业务执行器或用户插件。
 * describe 共用各 Block 自己的业务状态、资源、错误及多语言规则。
 */
import { CITY_BLOCK_RENDERERS, type BlockActivityRenderer } from "@downcity/city/block/react";
import { EMAIL_ACTIVITY_RENDERER } from "./email/renderer/EmailActivity.js";
import { MEMORY_ACTIVITY_RENDERER, MESSENGER_ACTIVITY_RENDERER, NOTIFICATION_ACTIVITY_RENDERER,
  SKILL_ACTIVITY_RENDERER, TASK_ACTIVITY_RENDERER, UI_ACTIVITY_RENDERER, WEB_ACTIVITY_RENDERER } from "./builtin/renderer/BuiltinActivity.js";

const activities = new Map<string, BlockActivityRenderer>([
  ["email", EMAIL_ACTIVITY_RENDERER], ["memory", MEMORY_ACTIVITY_RENDERER], ["messenger", MESSENGER_ACTIVITY_RENDERER],
  ["notification", NOTIFICATION_ACTIVITY_RENDERER], ["skill", SKILL_ACTIVITY_RENDERER], ["task", TASK_ACTIVITY_RENDERER],
  ["ui", UI_ACTIVITY_RENDERER], ["web", WEB_ACTIVITY_RENDERER],
]);

/** 未注册的 Block 由宿主根据其公开摘要展示，不在主进程动态加载插件。 */
export function builtin_activity(name: string): BlockActivityRenderer | undefined {
  return activities.get(name) ?? (Object.hasOwn(CITY_BLOCK_RENDERERS, name) ? CITY_BLOCK_RENDERERS[name]?.activity : undefined);
}
