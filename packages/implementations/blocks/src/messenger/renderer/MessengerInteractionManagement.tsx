/** Messenger 现有 Access 设置中的 Interaction 管理授权，复用宿主设置行与主题组件。 */
import { useState } from "react";
import type { BlockMainviewComponentProps } from "@downcity/city/block/react";
import type { BlockHostAgent } from "@downcity/city/block";
import type { MessengerAccountDetailSnapshot } from "@/messenger/types/MessengerDesktop.js";

/** 设置页面需要的受控宿主能力与当前快照。 */
interface ManagementProps extends Pick<BlockMainviewComponentProps, "block" | "ui"> {
  /** 当前 Bot Account 的详情；候选私聊与授权已由宿主按账号过滤。 */
  detail: MessengerAccountDetailSnapshot;
  /** 当前 City 中可显式选择的 Agent。 */
  agents: BlockHostAgent[];
  /** 跟随账号页的界面语言。 */
  zh: boolean;
}

/** 聊天准入与 Interaction 管理分开呈现；授权动作仅调用 City 宿主入口。 */
export function Messenger_interaction_management({ block, ui, detail, agents, zh }: ManagementProps) {
  const { Button, Callout, Group, Row, Section, Stack, Switch } = ui.components;
  const [busy, set_busy] = useState(false);
  const [error, set_error] = useState("");
  const { recipients, grants } = detail.interaction_management;
  const owner = recipients[0];
  const active = grants.find(grant => grant.principal_id === owner?.principal_id);
  const inactive = grants.filter(grant => grant !== active);
  if (detail.account.provider !== "telegram" || (!owner && !inactive.length)) return null;

  /** 只向本人私聊投递。其他历史授权仅提供撤销入口。 */
  const update = async (agent_ids: string[], grant_id?: string) => {
    set_busy(true);
    set_error("");
    try {
      if (agent_ids.length && owner) await block.invoke("interactions.grant", { principal_id: owner.principal_id, agent_ids });
      else if (grant_id) await block.invoke("interactions.revoke", { grant_id });
      ui.invalidate();
    } catch (reason) {
      set_error(reason instanceof Error ? reason.message : String(reason));
    } finally { set_busy(false); }
  };
  const current = active?.agent_ids ?? [];
  return <Section title={zh ? "远程审批" : "Remote approvals"}
    description={zh ? "在本人私聊中接收并处理所选 Agent 的问题和审批。" : "Receive questions and approvals from selected agents in your private chat."}>
    <Stack>
      <Group>
        {owner ? agents.map(agent => <Row key={agent.agent_id} label={agent.name} trailing={<Switch
          checked={current.includes(agent.agent_id)} disabled={busy} aria_label={agent.name}
          on_checked_change={checked => void update(checked ? [...current, agent.agent_id] : current.filter(id => id !== agent.agent_id), active?.grant_id)}
        />} />) : null}
        {inactive.map(grant => <Row key={grant.grant_id} label={grant.subject_id} description={zh ? "未生效" : "Inactive"}
          trailing={<Button disabled={busy} on_click={() => void update([], grant.grant_id)}>{zh ? "撤销" : "Revoke"}</Button>} />)}
      </Group>
      {error ? <Callout tone="danger">{error}</Callout> : null}
    </Stack>
  </Section>;
}
