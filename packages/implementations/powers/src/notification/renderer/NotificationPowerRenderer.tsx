/** Notification 工作区：列表与 Mainview 详情共享快照、选择和未提交状态。 */
import { define_power_renderer } from "@downcity/city/power/react";
import { NOTIFICATION_ACTIVITY_RENDERER } from "@/builtin/renderer/BuiltinActivity.js";
import type { PowerRendererDefinition } from "@downcity/city/power/react";
import type { NotificationRendererOptions } from "../types/NotificationRenderer.js";
import { InboxStore } from "./InboxStore.js";
import { Inbox_sidebar } from "./InboxSidebar.js";
import { NotificationMainview } from "./NotificationMainview.js";

/** 普通宿主使用标准只读与响应适配。 */
export const NOTIFICATION_POWER_RENDERER = create_notification_power_renderer();

/** 每个宿主 Renderer 持有一个工作区 Store，回答内容只留在当前表单内存中。 */
export function create_notification_power_renderer(options: NotificationRendererOptions = {}): PowerRendererDefinition {
  const store = new InboxStore();
  return define_power_renderer({
    activity: NOTIFICATION_ACTIVITY_RENDERER,
    sidebar: function notification_sidebar(props) {
      return <Inbox_sidebar {...props} store={store} options={options} />;
    },
    mainview: function notification_mainview(props) {
      return <NotificationMainview {...props} store={store} options={options} />;
    },
  });
}
