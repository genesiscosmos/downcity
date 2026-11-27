/** Memory 业务侧栏提供范围筛选和记录列表，资源编辑使用 Mainview 或独立 BayBar 标签。 */
import type { PowerSidebarComponentProps, PowerRendererUi } from "@downcity/city/power/react";
import { memory_user_view as MemoryUserView } from "./MemoryUserView.js";
import { memory_workspace_view as MemoryWorkspaceView } from "./MemoryWorkspaceView.js";

/** 侧栏记录列表保留分页，选择只写宿主路由中的稳定资源身份。 */
export function MemorySidebar(props: PowerSidebarComponentProps) {
  const { Sidebar, ListItem, ListSection } = props.ui.components;
  const view = props.navigation.route.view;
  const selected_view = view === "workspace" || view === "jobs" || view === "config" ? view : "user";
  const ui: PowerRendererUi = { ...props.ui, open_view: (request) => {
    if (request.view_id === "memory_detail" && !request.input.create) {
      props.navigation.navigate({ ...props.navigation.route, resource: request.input, resource_title: request.title });
      return;
    }
    props.ui.open_view(request);
  } };
  return <Sidebar>
    <ListSection>{[
      { value: "user", label: "用户记忆" }, { value: "workspace", label: "项目知识" },
      { value: "jobs", label: "处理记录" }, { value: "config", label: "设置" },
    ].map((item) => <ListItem key={item.value} label={item.label} active={selected_view === item.value} on_select={() => props.navigation.navigate({ view: item.value })} />)}</ListSection>
    {selected_view === "user" ? <MemoryUserView {...props} ui={ui} searchable={false} /> : selected_view === "workspace" ? <MemoryWorkspaceView {...props} ui={ui} searchable={false} /> : null}
  </Sidebar>;
}
