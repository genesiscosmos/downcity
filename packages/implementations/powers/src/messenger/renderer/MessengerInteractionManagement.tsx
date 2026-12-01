/** Messenger 现有 Access 设置中的 Interaction 管理授权，复用宿主设置行与主题组件。 */
import { useEffect, useState } from "react";
import type { PowerMainviewComponentProps } from "@downcity/city/power/react";
import type { PowerHostAgent } from "@downcity/city/power";
import type { MessengerAccountDetailSnapshot } from "@/messenger/types/MessengerDesktop.js";

/** 设置页面需要的受控宿主能力与当前快照。 */
interface ManagementProps extends Pick<PowerMainviewComponentProps, "power" | "ui"> {
  /** 当前 Bot Account 的详情；候选私聊与授权已由宿主按账号过滤。 */
  detail: MessengerAccountDetailSnapshot;
  /** 当前 City 中可显式选择的 Agent。 */
  agents: PowerHostAgent[];
}

/** 聊天准入与 Interaction 管理分开呈现；授权动作仅调用 City 宿主入口。 */
export function Messenger_interaction_management({ power, ui, detail, agents }: ManagementProps) {
  const { Button, Callout, EmptyState, Group, Row, Section, Select, Stack, Switch } = ui.components;
  const [principal_id, set_principal_id] = useState("");
  const [agent_ids, set_agent_ids] = useState<string[]>([]);
  const [busy, set_busy] = useState(false);
  const [error, set_error] = useState("");
  const management = detail.interaction_management;
  const selected_grant = management.grants.find((grant) => grant.principal_id === principal_id);
  useEffect(() => {
    set_principal_id(""); set_agent_ids([]); set_error("");
  }, [detail.account.account_id]);
  useEffect(() => { set_agent_ids(selected_grant?.agent_ids ?? []); }, [principal_id, selected_grant?.grant_id]);
  if (detail.account.provider !== "telegram") return null;

  const mutate = async (revoke = false) => {
    set_busy(true); set_error("");
    try {
      await power.invoke(revoke ? "interactions.revoke" : "interactions.grant", revoke
        ? { grant_id: selected_grant!.grant_id }
        : { principal_id, agent_ids });
      ui.invalidate();
      ui.toast({ type: "success", message: revoke ? "管理授权已撤销" : "管理授权已保存" });
    } catch (reason) {
      set_error(reason instanceof Error ? reason.message : String(reason));
    } finally { set_busy(false); }
  };
  return <Section title="Interaction 管理" description="允许指定用户在 Bot 私聊处理所选 Agent 的公开问答与单次工具审批，包括 Desktop 和 Work 请求。聊天准入需另行允许。">
    <Stack>
      {management.recipients.length ? <Group>
        <Row label="接收私聊" trailing={<Select value={principal_id} options={[
          { value: "", label: "选择已验证的用户" },
          ...management.recipients.map((recipient) => {
            const principal = detail.access.principals.find((entry) => entry.principal.principal_id === recipient.principal_id)?.principal;
            return { value: recipient.principal_id, label: `${principal?.display_name || recipient.subject_id} · ${recipient.subject_id}` };
          }),
        ]} on_value_change={set_principal_id} />} />
        {principal_id ? agents.map((agent) => <Row key={agent.agent_id} label={agent.name} description={agent.agent_id} trailing={<Switch
          checked={agent_ids.includes(agent.agent_id)} disabled={busy} aria_label={`管理 ${agent.name} 的 Interaction`}
          on_checked_change={(checked) => set_agent_ids((current) => checked ? [...current, agent.agent_id] : current.filter((id) => id !== agent.agent_id))}
        />} />) : null}
        {principal_id ? <Row label="管理授权" trailing={<>
          <Button variant="primary" disabled={busy || !agent_ids.length} on_click={() => void mutate()}>授权管理与审批</Button>
          {selected_grant ? <Button variant="destructive" disabled={busy} on_click={() => void mutate(true)}>撤销</Button> : null}
        </>} /> : null}
      </Group> : <EmptyState title="还没有已验证私聊" description="让用户先向此 Bot 发送一条私聊消息，然后允许其聊天准入。" />}
      {management.grants.length ? <Group>{management.grants.map((grant) => <Row key={grant.grant_id}
        label={detail.access.principals.find((entry) => entry.principal.principal_id === grant.principal_id)?.principal.display_name || grant.subject_id}
        description={grant.agent_ids.map((id) => agents.find((agent) => agent.agent_id === id)?.name || id).join("、")}
        trailing={<Button disabled={busy} on_click={() => set_principal_id(grant.principal_id)}>编辑</Button>}
      />)}</Group> : null}
      {error ? <Callout tone="danger">{error}</Callout> : null}
    </Stack>
  </Section>;
}
