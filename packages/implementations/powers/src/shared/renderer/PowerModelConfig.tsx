/** Task 与 Memory 共享的模型设置行；目录与保存由各 Power 自己的管理 action 提供。 */
import { useEffect, useMemo, useState } from "react";
import { same_model } from "@downcity/type";
import type { ModelReference } from "@downcity/type";
import type { PowerConfigComponentProps, PowerActionGateway, PowerMainviewComponentProps } from "@downcity/city/power/react";
import type { PowerModelSnapshot } from "../types/PowerModelConfig.js";

/** 只依赖已绑定 Power 的网关和宿主 UI，不访问 Desktop 私有 API。 */
export function PowerModelConfig({ power, ui }: Pick<PowerMainviewComponentProps, "power" | "ui">) {
  const [snapshot, set_snapshot] = useState<PowerModelSnapshot>();
  const [error, set_error] = useState("");
  const [saving, set_saving] = useState(false);
  const { Row, Inline, Button, ModelSelector, Callout, Stack } = ui.components;
  useEffect(() => {
    let disposed = false;
    void power.invoke<PowerModelSnapshot>("model.config.read").then((value) => {
      if (!disposed) { set_snapshot(value); set_error(""); }
    }).catch((reason: unknown) => { if (!disposed) set_error(String(reason)); });
    return () => { disposed = true; };
  }, [power, ui.revision]);
  async function save(model: ModelReference | null) {
    if (saving || !snapshot) return;
    const option = model ? snapshot.models.find((item) => same_model(item.model, model)) : undefined;
    if (model && !option) { set_error("模型不可用，请刷新后重新选择。"); return; }
    set_saving(true); set_error("");
    try {
      const next = await power.invoke<PowerModelSnapshot>("model.config.save", model
        ? { model: { ...model }, binding_id: option!.binding_id } : { model: null });
      set_snapshot(next); ui.invalidate();
    } catch (reason) { set_error(reason instanceof Error ? reason.message : String(reason)); }
    finally { set_saving(false); }
  }
  return <Stack>
    <Row label="模型" description="下一次执行生效" trailing={<Inline>
      <ModelSelector selected_model={snapshot?.model} models={snapshot?.models ?? []}
        loading={!snapshot || saving} trigger_label="跟随 Agent"
        {...(snapshot?.model && !snapshot.available ? { trigger_label: `${snapshot.model.id} · 不可用`, unavailable: true } : {})}
        on_select_model={save} />
      {snapshot?.model ? <Button disabled={saving} on_click={() => save(null)}>跟随 Agent</Button> : null}
    </Inline>} />
    {snapshot && !snapshot.available ? <Callout tone="warning">已配置模型不可用；不会自动回退。</Callout> : null}
    {error ? <Callout tone="danger">{error}</Callout> : null}
  </Stack>;
}

/** 设置中心使用 Config 网关，与业务页面共用同一份持久配置和校验。 */
export function power_model_config_view({ config, ui }: PowerConfigComponentProps) {
  const power = useMemo<PowerActionGateway>(() => ({
    invoke: (action_id, input) => config.invoke(`settings.${action_id}`, input),
  }), [config]);
  const { Group } = ui.components;
  return <Group label="模型"><PowerModelConfig power={power} ui={ui} /></Group>;
}
