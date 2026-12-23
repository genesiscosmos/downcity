/** Notification 工作区：首页与详情标签共享公开快照，表单随各自标签挂载。 */
import { define_block_renderer } from "@downcity/city/block/react";
import { NOTIFICATION_ACTIVITY_RENDERER } from "@/builtin/renderer/BuiltinActivity.js";
import type { BlockRendererDefinition } from "@downcity/city/block/react";
import type { NotificationRendererOptions } from "../types/NotificationRenderer.js";
import { InboxStore } from "./InboxStore.js";
import { InboxEntryView, NotificationMainview } from "./NotificationMainview.js";

/** 普通宿主使用标准只读与响应适配。 */
export const NOTIFICATION_BLOCK_RENDERER = create_notification_block_renderer();

/** 每个宿主 Renderer 持有一个工作区 Store，回答内容只留在当前表单内存中。 */
export function create_notification_block_renderer(options: NotificationRendererOptions = {}): BlockRendererDefinition {
  const store = new InboxStore();
  return define_block_renderer({
    activity: NOTIFICATION_ACTIVITY_RENDERER,
    views: [{
      id: "inbox_entry",
      label: "收件箱事项",
      component: function inbox_entry_view(props) {
        return <InboxEntryView {...props} store={store} options={options} />;
      },
    }],
    mainview: function notification_mainview(props) {
      return <NotificationMainview {...props} store={store} options={options} />;
    },
  });
}
