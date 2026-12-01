/** Memory Sidebar 只承担分类导航；具体记录、排序、项目选择与编辑由 Mainview 负责。 */
import type { PowerSidebarComponentProps } from "@downcity/city/power/react";
import { memory_categories, memory_category, memory_list_route } from "./MemoryNavigation.js";

/** 分类选择保留各集合的排序、页码与项目，不触发记录读取。 */
export function MemorySidebar(props: PowerSidebarComponentProps) {
  const { Sidebar, ListItem, ListSection } = props.ui.components;
  const selected = memory_category(props.navigation.route);
  const render_item = (item: typeof memory_categories[number]) => <ListItem key={item.value} label={item.label}
    active={selected === item.value} on_select={() => props.navigation.navigate(memory_list_route(props.navigation.route, item.value))} />;
  return <Sidebar>
    <ListSection>{memory_categories.slice(0, 3).map(render_item)}</ListSection>
    <div style={{ borderTop: "1px solid var(--divider)", paddingTop: ".75rem" }}>
      <ListSection>{memory_categories.slice(3).map(render_item)}</ListSection>
    </div>
  </Sidebar>;
}
