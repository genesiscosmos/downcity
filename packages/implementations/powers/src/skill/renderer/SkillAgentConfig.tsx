/** Agent 级只编辑 MCP 授权，共享技能不需要逐个分配。 */
import { useEffect, useRef, useState } from "react";
import type { PowerAgentConfigComponentProps } from "@downcity/city/power/react";
import type { PowerJsonObject } from "@downcity/city/power";
import type { SkillPageSnapshot, SkillPageMutationResult } from "@/skill/types/SkillPage.js";
import { error_message } from "./SkillResources.js";
/** Reset editor state only when the host selects a different Agent. */
export function skill_agent_config(props: PowerAgentConfigComponentProps) {
  return <Skill_agent_editor key={props.agent_id} {...props} />;
}

/** Resource assignment editor scoped exclusively to the Agent provided by the host. */
function Skill_agent_editor({ agent_id, power, ui }: PowerAgentConfigComponentProps) {
  const { Page, Group, Row, Switch, Input, Inline, ItemMenu, Callout, LoadingState, EmptyState } = ui.components;
  const [snapshot, set_snapshot] = useState<SkillPageSnapshot>();
  const [filter, set_filter] = useState("");
  const [busy, set_busy] = useState(false);
  const busy_ref = useRef(false);
  const mounted_ref = useRef(true);
  useEffect(() => {
    mounted_ref.current = true;
    return () => { mounted_ref.current = false; };
  }, []);
  const [error, set_error] = useState("");
  useEffect(() => {
    let disposed = false;
    void power.invoke<SkillPageSnapshot>("skill.snapshot").then((next) => {
      if (!disposed) { set_snapshot(next); set_error(""); }
    }).catch((reason) => { if (!disposed) set_error(error_message(reason)); });
    return () => { disposed = true; };
  }, [power, agent_id, ui.revision]);

  const mutate = async (action_id: string, payload: PowerJsonObject) => {
    if (busy_ref.current || !mounted_ref.current) return;
    busy_ref.current = true;
    set_busy(true);
    set_error("");
    try {
      const result = await power.invoke<SkillPageMutationResult>(action_id, { ...payload, agent_id });
      if (!result.operation_success) throw new Error(result.error || "操作失败");
      if (mounted_ref.current) set_snapshot(result);
      ui.invalidate();
    } catch (reason) {
      if (mounted_ref.current) set_error(error_message(reason));
    } finally {
      busy_ref.current = false;
      if (mounted_ref.current) set_busy(false);
    }
  };
  const agent = snapshot?.agents.find((item) => item.agent_id === agent_id);
  const matches = (name: string, description = "") => `${name} ${description}`.toLowerCase().includes(filter.trim().toLowerCase());
  if (!snapshot) return <Page>{error ? <Callout tone="danger">{error}</Callout> : <LoadingState label="正在读取 MCP…" />}</Page>;
  if (!agent) return <Page><EmptyState title="Agent 已不存在" /></Page>;
  const servers = snapshot.mcp_servers.filter((server) => matches(server.id));
  const missing_servers = agent.mcp_server_ids.filter((id) => !snapshot.mcp_servers.some((server) => server.id === id) && matches(id));
  // 长描述只在资源详情完整阅读，列表共享同一行摘要和名称的宽度约束。
  const summary = (text: string) => <span title={text} style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{text}</span>;
  return <Page>
    {error ? <Callout tone="danger">{error}</Callout> : null}
    <Inline fill>
      <Input fill type="search" value={filter} placeholder="搜索 MCP…" on_value_change={set_filter} />
    </Inline>
    {!servers.length && !missing_servers.length ? <EmptyState title={filter.trim() ? "没有匹配的 MCP Server" : "还没有 MCP Server"} size="compact" /> : <Group>{servers.map((server) => <Row key={server.id} label={summary(server.id)} description={`${server.state} · ${server.tool_count} 个工具`} trailing={<Switch aria_label={`为当前 Agent 分配 ${server.id}`} checked={agent.mcp_server_ids.includes(server.id)} disabled={busy} on_checked_change={(assigned) => void mutate(assigned ? "skill.mcp.assign" : "skill.mcp.unassign", { server_id: server.id })} />} />)}
      {missing_servers.map((id) => <Row key={id} label={summary(id)} description="全局定义已删除" trailing={<ItemMenu label={`管理 ${id}`} actions={[{ action_id: "unassign", label: "移除分配", disabled: busy, on_select: () => mutate("skill.mcp.unassign", { server_id: id }) }]} />} />)}
    </Group>}
  </Page>;
}
