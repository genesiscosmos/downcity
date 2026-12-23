/** MCP 独立服务列表、详情与配置入口。 */
import { define_power_renderer } from "@downcity/city/power/react";
import { mcp_resource_config, mcp_resource_detail as Mcp_resource_detail } from "./McpResources.js";
import { MCP_ACTIVITY_RENDERER } from "./McpActivity.js";
import { useEffect, useState } from "react";
import type { PowerMainviewComponentProps, PowerViewComponentProps } from "@downcity/city/power/react";
import type { McpStatusResult } from "@/mcp/types/Mcp.js";

/** 仅读取状态，不主动连接。 */
function mcp_mainview({ power, ui }: PowerMainviewComponentProps) {
  const { Page, List, ListSection, ListItem, EmptyState, StatusDot, Callout, LoadingState } = ui.components;
  const [mcp, set_mcp] = useState<McpStatusResult>();
  const [mcp_error, set_mcp_error] = useState("");
  useEffect(() => {
    let disposed = false;
    void power.invoke<McpStatusResult>("mcp.status").then((next) => {
      if (!disposed) { set_mcp(next); set_mcp_error(""); }
    }).catch((reason) => { if (!disposed) set_mcp_error(error_message(reason)); });
    return () => { disposed = true; };
  }, [power, ui.revision]);
  const servers = (mcp?.servers ?? []).slice().sort((left, right) => left.id.localeCompare(right.id));
  return <Page><List>
    <ListSection spacing="comfortable">
      {!mcp && !mcp_error ? <LoadingState label="正在读取 MCP…" /> : null}
      {mcp_error ? <Callout tone="danger">{mcp_error}</Callout> : null}
      {servers.map((server) => <ListItem key={server.id} resource_kind="mcp" label={server.id} trailing={<StatusDot tone={server.state === "ready" ? "success" : server.state === "error" ? "danger" : server.state === "idle" || server.state === "disabled" ? "muted" : "warning"} label={server.state} />} on_select={() => ui.open_view({ view_id: "mcp_resource", resource_key: server.id, title: server.id, input: { server_id: server.id } })} />)}
      {mcp && !servers.length ? <EmptyState size="compact" title="还没有 MCP Server" /> : null}
    </ListSection>
  </List></Page>;
}

/** 切换服务时隔离连接状态和工具列表。 */
function mcp_view(props: PowerViewComponentProps) {
  const server_id = typeof props.input.server_id === "string" ? props.input.server_id : "";
  return <Mcp_resource_detail key={server_id} {...props} server_id={server_id} />;
}
/** 将网关异常转换为显示文案。 */
function error_message(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

export const MCP_POWER_RENDERER = define_power_renderer({
  activity: MCP_ACTIVITY_RENDERER,
  mainview: mcp_mainview,
  config: mcp_resource_config,
  views: [{ id: "mcp_resource", label: "MCP", component: mcp_view }],
});
