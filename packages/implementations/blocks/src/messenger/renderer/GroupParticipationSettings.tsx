/** 群聊智能参与设置。展开开关后须选定模型才会向其发送消息。 */
import { useEffect, useState } from "react";
import type { BlockViewComponentProps } from "@downcity/city/block/react";
import type { GroupDecisionModel, GroupDecisionOption } from "../types/MessengerAccess.js";

/** 目录暂不可用时保留已选来源，允许直接关闭。 */
export function Group_participation_settings({ block, ui, zh, busy, selected, change }: Pick<BlockViewComponentProps, "block" | "ui"> & {
  /** 当前界面是否使用中文。 */
  zh: boolean;
  /** 账号写入在途时禁止交叉修改。 */
  busy: boolean;
  /** 已保存的模型，缺失时只观察。 */
  selected?: GroupDecisionModel;
  /** 显式选择后保存，null 表示关闭。 */
  change: (model: GroupDecisionModel | null) => Promise<void>;
}) {
  const { Row, Switch, Select, Button } = ui.components;
  const [choosing, set_choosing] = useState(false);
  const [options, set_options] = useState<GroupDecisionOption[]>();
  const [reload, set_reload] = useState(0);
  const enabled = choosing || !!selected;
  const title = zh ? "智能参与群聊" : "Smart group replies";
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    set_options(undefined);
    void block.invoke<GroupDecisionOption[]>("groups.decision_models", {})
      .then(items => { if (!disposed) set_options(items); })
      .catch(() => { if (!disposed) set_options([]); });
    return () => { disposed = true; };
  }, [block, enabled, reload]);
  const current = options?.findIndex(item => selected && item.binding_id === selected.binding_id && item.model.id === selected.model.id
    && "downtown" in item.model && "downtown" in selected.model && item.model.downtown === selected.model.downtown) ?? -1;
  const placeholder = selected ? `${selected.model.id} · ${zh ? "不可用" : "Unavailable"}`
    : zh ? "选择模型后生效" : "Choose a model to enable";
  return <>
    <Row label={title} description={zh ? "无需 @。System One 会读取近期群聊来判断是否回复，调用可能产生费用。"
      : "System One uses recent group messages to decide when to reply without a mention. Calls may incur charges."}
      trailing={<Switch checked={enabled} aria_label={title} disabled={busy} on_checked_change={on => {
        set_choosing(on);
        if (!on && selected) void change(null);
      }} />} />
    {enabled ? <Row label={zh ? "决策模型" : "Decision model"}
      description={options?.length === 0 ? (zh ? "暂无可用的决策模型，当前仅观察。" : "No model available. Observation only.") : undefined}
      trailing={!options ? (zh ? "加载中…" : "Loading…") : !options.length
        ? <Button disabled={busy} on_click={() => set_reload(value => value + 1)}>{zh ? "重试" : "Retry"}</Button>
        : <Select value={String(current)} disabled={busy}
          options={[...(current < 0 ? [{ value: "-1", label: placeholder }] : []),
            ...options.map((item, index) => ({ value: String(index), label: item.label }))]}
          on_value_change={value => {
            const item = options[Number(value)];
            if (item) void change({ model: item.model, binding_id: item.binding_id });
          }} />} /> : null}
  </>;
}
