/** Agent Skills 页签：分配全局 Skill 与 MCP，通过宿主独立视图打开已安装 Skill。 */
import { useEffect, useRef, useState } from "react";
import type { PowerAgentConfigComponentProps } from "@downcity/city/power/react";
import type { PowerJsonObject } from "@downcity/city/power";
import type { SkillPageSnapshot, SkillPageMutationResult, SkillPageItem } from "@/skill/types/SkillPage.js";
import { error_message } from "./SkillResources.js";
/** Reset editor state only when the host selects a different Agent. */
export function skill_agent_config(props: PowerAgentConfigComponentProps) {
  return <Skill_agent_editor key={props.agent_id} {...props} />;
}

/** Resource assignment editor scoped exclusively to the Agent provided by the host. */
function Skill_agent_editor({ agent_id, power, ui }: PowerAgentConfigComponentProps) {
  const { Page, Tabs, Group, Row, Button, Switch, Input, Inline, ItemMenu, Callout, LoadingState, EmptyState } = ui.components;
  const [section, set_section] = useState("skills");
  const [adding, set_adding] = useState(false);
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
  const remove_skill = async (item: SkillPageItem) => {
    if (!await ui.confirm({ title: `移除 ${item.name}？`, description: item.is_link ? "移除该 Agent 的关联。" : "从该 Agent 目录永久删除此 Skill。", action: "移除", destructive: true })) return;
    await mutate("skill.remove", { skill_id: item.id });
  };
  const agent = snapshot?.agents.find((item) => item.agent_id === agent_id);
  const matches = (name: string, description = "") => `${name} ${description}`.toLowerCase().includes(filter.trim().toLowerCase());
  if (!snapshot) return <Page>{error ? <Callout tone="danger">{error}</Callout> : <LoadingState label="正在读取 Skills…" />}</Page>;
  if (!agent) return <Page><EmptyState title="Agent 已不存在" /></Page>;
  const installed_skills = agent.skills.filter((item) => matches(item.name, `${item.id} ${item.description}`));
  const available_skills = snapshot.available.filter((item) => matches(item.name, `${item.id} ${item.description}`));
  const servers = snapshot.mcp_servers.filter((server) => matches(server.id));
  const missing_servers = agent.mcp_server_ids.filter((id) => !snapshot.mcp_servers.some((server) => server.id === id) && matches(id));
  // 长描述只在资源详情完整阅读，列表共享同一行摘要和名称的宽度约束。
  const summary = (text: string) => <span title={text} style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{text}</span>;
  return <Page>
    <Tabs value={section} label="Agent 资源" variant="segmented" items={[{ value: "skills", label: "Skills" }, { value: "mcp", label: "MCP" }]} on_value_change={(value) => { set_section(value); set_filter(""); }} />
    {error ? <Callout tone="danger">{error}</Callout> : null}
    <Inline fill>
      <Input fill type="search" value={filter} placeholder={section === "mcp" ? "搜索 MCP…" : adding ? "搜索全局 Skills…" : "搜索已安装 Skills…"} on_value_change={set_filter} />
      {section === "skills" ? <Button on_click={() => { set_adding((value) => !value); set_filter(""); }}>{adding ? "完成" : "添加"}</Button> : null}
    </Inline>
    {section === "skills" ? adding ? <>
      <span style={{ fontSize: "var(--text-2xs)", color: "var(--muted-foreground)" }}>可分配的全局 Skills</span>
      {!available_skills.length ? <EmptyState title={filter.trim() ? "没有匹配的 Skill" : "全局目录里没有 Skill"} description={filter.trim() ? undefined : "把 Skill 放进 ~/.agents/skills 后即可分配。"} size="compact" /> : <Group>{available_skills.map((item) => {
        const installed = agent.skills.some((skill) => skill.resource_id === item.resource_id);
        const collision = agent.skills.some((skill) => skill.id === item.id && skill.resource_id !== item.resource_id);
        return <Row key={item.resource_id} label={summary(item.name)} description={summary(collision ? `同名目录 ${item.id} 已被独立 Skill 占用` : item.description || item.id)} trailing={<Button disabled={busy || installed || collision} on_click={() => void mutate("skill.link", { skill_id: item.id })}>{installed ? "已关联" : collision ? "同名冲突" : "添加"}</Button>} />;
      })}</Group>}
    </> : !installed_skills.length ? <EmptyState title={filter.trim() ? "没有匹配的 Skill" : "还没有 Skill"} size="compact" /> : <Group>{installed_skills.map((item) => <Row key={item.id} label={summary(item.name)} description={summary(item.description || item.id)} on_click={() => ui.open_view({ view_id: "skill_detail", resource_key: JSON.stringify([agent_id, item.id]), title: item.name || item.id, input: { agent_id, skill_id: item.id, skill_name: item.name, skill_description: item.description } })} trailing={<ItemMenu label={`管理 ${item.name}`} reveal_on_hover actions={[{ action_id: "remove", label: "移除", destructive: true, disabled: busy, on_select: () => remove_skill(item) }]} />} />)}</Group>
    : !servers.length && !missing_servers.length ? <EmptyState title={filter.trim() ? "没有匹配的 MCP Server" : "还没有 MCP Server"} size="compact" /> : <Group>{servers.map((server) => <Row key={server.id} label={summary(server.id)} description={`${server.state} · ${server.tool_count} 个工具`} trailing={<Switch aria_label={`为当前 Agent 分配 ${server.id}`} checked={agent.mcp_server_ids.includes(server.id)} disabled={busy} on_checked_change={(assigned) => void mutate(assigned ? "skill.mcp.assign" : "skill.mcp.unassign", { server_id: server.id })} />} />)}
      {missing_servers.map((id) => <Row key={id} label={summary(id)} description="全局定义已删除" trailing={<ItemMenu label={`管理 ${id}`} actions={[{ action_id: "unassign", label: "移除分配", disabled: busy, on_select: () => mutate("skill.mcp.unassign", { server_id: id }) }]} />} />)}
    </Group>}
  </Page>;
}
