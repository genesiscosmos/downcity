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
    sidebar: function web_sidebar({ navigation, ui }) {
      const { Sidebar, ListItem } = ui.components;
      const selected = read_web_category(navigation.route.capability);
      return <Sidebar>{web_categories.map(({ key, label }) => <ListItem key={key} label={label} active={key === selected} on_select={() => navigation.navigate({ capability: key })} />)}</Sidebar>;
    },
    mainview: function web_mainview(props) {
      return <WebSettingsPage {...props} options={options} />;
    },
  });
}

export type { WebRendererOptions } from "./use_web_settings.js";
