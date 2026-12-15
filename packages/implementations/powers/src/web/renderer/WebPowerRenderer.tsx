/** Web 单页设置入口：所有能力与通用配置共用一个 MainView 和一份内存草稿。 */
import { define_power_renderer } from "@downcity/city/power/react";
import { WEB_ACTIVITY_RENDERER } from "@/builtin/renderer/BuiltinActivity.js";
import { WebSettingsPage } from "./WebSettingsPage.js";
import type { WebRendererOptions } from "./use_web_settings.js";

/** Desktop 可为同一表单注入离开工作区的检查。 */
export const WEB_POWER_RENDERER = create_web_power_renderer();

/** 固定 Renderer 身份避免刷新与导航重新挂载含凭据的草稿。 */
export function create_web_power_renderer(options: WebRendererOptions = {}) {
  return define_power_renderer({
    activity: WEB_ACTIVITY_RENDERER,
    mainview: function web_mainview(props) {
      return <WebSettingsPage {...props} options={options} />;
    },
  });
}

export type { WebRendererOptions } from "./use_web_settings.js";
