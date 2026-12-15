/** Memory 主页面管理用户约定、用户知识和项目知识；Agent 私有内容保留在 Profile 入口。 */
import { MEMORY_INPUT_RENDERER } from "./MemoryInput.js";
import { define_power_renderer } from "@downcity/city/power/react";
import { MEMORY_ACTIVITY_RENDERER } from "@/builtin/renderer/BuiltinActivity.js";
import { memory_categories, memory_category, memory_list_route } from "./MemoryNavigation.js";
import { memory_detail_view } from "./MemoryDetailView.js";
import { memory_audit_view } from "./MemoryRecordAudit.js";
import { memory_job_resource } from "./MemoryJobResource.js";
import { memory_agent_view } from "./MemoryAgentView.js";

import { MemoryMainview } from "./MemoryMainview.js";

/** 完整记忆管理页，分类导航与资源列表由业务自行组织。 */
export const MEMORY_POWER_RENDERER = create_memory_power_renderer();

/** 每个受信宿主拥有独立集合浏览缓存；资源 tab 的关闭检查由宿主按 tab 注入。 */
export function create_memory_power_renderer() {
  const scroll_positions = new Map<string, number>();
  return define_power_renderer({
    activity: MEMORY_ACTIVITY_RENDERER,
    input: MEMORY_INPUT_RENDERER,
    mainview: function memory_mainview(props) {
      const { Page, Tabs } = props.ui.components;
      const { route, navigate } = props.navigation;
      return <Page>
        <Tabs variant="segmented" label="记忆分类" value={memory_category(route)} items={memory_categories}
          on_value_change={(view) => navigate(memory_list_route(route, memory_category({ view })))} />
        <MemoryMainview {...props} scroll_positions={scroll_positions} />
      </Page>;
    },
    views: [
      { id: "memory_detail", label: "记忆", component: memory_detail_view },
      { id: "memory_audit", label: "追溯信息", component: memory_audit_view },
      { id: "memory_job_detail", label: "处理记录", component: memory_job_resource },
    ],
    agent_config: { id: "knowledge", label: "记忆", component: memory_agent_view },
  });
}
