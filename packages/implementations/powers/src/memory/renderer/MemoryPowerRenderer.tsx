/** Memory 主导航只管理用户记忆；Agent 私有内容由 Agent Profile 入口独立管理。 */
import { MEMORY_INPUT_RENDERER } from "./MemoryInput.js";
import { define_power_renderer } from "@downcity/city/power/react";
import { MEMORY_ACTIVITY_RENDERER } from "@/builtin/renderer/BuiltinActivity.js";
import type { PowerMainviewComponentProps } from "@downcity/city/power/react";
import { MemorySidebar } from "./MemorySidebar.js";
import { memory_config_view as MemoryConfigView } from "./MemoryConfigView.js";
import { memory_detail_view } from "./MemoryDetailView.js";
import { memory_job_resource } from "./MemoryJobResource.js";
import { MemoryJobs } from "./MemoryJobs.js";
import { memory_agent_view } from "./MemoryAgentView.js";

/** 默认查看用户记忆，处理记录与设置由明确路由打开。 */
function read_view(route: PowerMainviewComponentProps["navigation"]["route"]): "user" | "workspace" | "config" | "jobs" {
  return route.view === "workspace" || route.view === "jobs" || route.view === "config" ? route.view : "user";
}

/** 完整记忆管理页，分类导航与资源列表由业务自行组织。 */
export const MEMORY_POWER_RENDERER = define_power_renderer({
  activity: MEMORY_ACTIVITY_RENDERER,
  input: MEMORY_INPUT_RENDERER,
  sidebar: MemorySidebar,
  mainview: function memory_mainview(props) {
    const { Page, EmptyState, Button } = props.ui.components;
    const view = read_view(props.navigation.route);
    const resource = props.navigation.route.resource;
    if (view === "config") return <Page><MemoryConfigView {...props} /></Page>;
    if (view === "jobs") return <Page><MemoryJobs {...props} /></Page>;
    if (!resource || typeof resource !== "object" || Array.isArray(resource)) return <Page><EmptyState title="选择一条记忆" /></Page>;
    const title = typeof props.navigation.route.resource_title === "string" ? props.navigation.route.resource_title : "记忆";
    return <><Button on_click={() => props.ui.open_view({ view_id: "memory_detail", resource_key: `${resource.scope}:${resource.workspace_id ?? "user"}:${resource.memory_id}`, title, input: resource })}>在详情栏打开</Button>
      <MemoryDetailContent input={resource} power={props.power} ui={props.ui} />
    </>;
  },
  views: [{ id: "memory_detail", label: "记忆", component: memory_detail_view }, { id: "memory_job_detail", label: "处理记录", component: memory_job_resource }],
  agent_config: { id: "knowledge", label: "记忆", component: memory_agent_view },
});

/** 主内容和独立资源标签复用相同的版本读取与编辑逻辑。 */
const MemoryDetailContent = memory_detail_view;
