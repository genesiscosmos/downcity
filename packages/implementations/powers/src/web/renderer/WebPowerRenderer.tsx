/** Web 分类设置入口：每类一个页面，同类所有 Provider 集中配置，工作区共享内存草稿。 */
import { define_power_renderer } from "@downcity/city/power/react";
import { WEB_ACTIVITY_RENDERER } from "@/builtin/renderer/BuiltinActivity.js";
import { WebSettingsPage } from "./WebSettingsPage.js";
import type { WebRendererOptions } from "./use_web_settings.js";
import { read_web_category, web_categories } from "./WebSettingsOptions.js";

/** 通用宿主使用分类设置，Desktop 注入离页与提交期间的分类切换检查。 */
export const WEB_POWER_RENDERER = create_web_power_renderer();

/** 固定 Renderer 身份避免刷新与导航重新挂载含凭据的草稿。 */
export function create_web_power_renderer(options: WebRendererOptions = {}) {
  return define_power_renderer({
    activity: WEB_ACTIVITY_RENDERER,
    mainview: function web_mainview(props) {
      const { Tabs } = props.ui.components;
      return <>
        <div className="shrink-0 overflow-x-auto px-4 pt-3"><Tabs label="Web 设置" value={read_web_category(props.navigation.route.capability)}
          items={web_categories.map(({ key, label }) => ({ value: key, label }))}
          on_value_change={(capability) => props.navigation.navigate({ capability })} /></div>
        <WebSettingsPage {...props} options={options} />
      </>;
    },
  });
}

export type { WebRendererOptions } from "./use_web_settings.js";
