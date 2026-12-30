/** 单个来源的模型目录。来源菜单、折叠、详情和收藏分别使用独立的点击区。 */
import { useState } from "react";
import { same_model } from "@downcity/type";
import { TbStar, TbStarFilled } from "react-icons/tb";
import type { ModelCatalogProps, ModelSummary } from "../../types/model-controls";
import { ControlMessagesProvider, use_control_translation } from "../../lib/control-messages";
import { Button } from "../button";
import { Dialog } from "../dialog";
import { List } from "../list";
import { ModelDetails } from "./ModelDetails";
import { LLMModelIcon } from "./LLMModelIcon";

/** 行内收藏仅显示图标；详情中的同一操作包含文字。 */
export function Favorite({ model, favorite_models, on_toggle_favorite, compact }: Pick<ModelCatalogProps, "favorite_models" | "on_toggle_favorite"> & {
  /** 当前条目的展示描述与结构化身份。 */ model: ModelSummary;
  /** 行内使用 24px 图标按钮。 */ compact?: boolean;
}) {
  const t = use_control_translation("chat");
  if (!on_toggle_favorite) return null;
  const selected = favorite_models?.some(entry => same_model(entry, model.model)) ?? false;
  const label = t(selected ? "model.remove_favorite" : "model.add_favorite");
  return <Button size={compact ? "icon" : "action"} aria-pressed={selected} aria-label={label} title={label}
    onClick={() => on_toggle_favorite(model.model)}>
    {selected ? <TbStarFilled /> : <TbStar />}{compact ? null : label}
  </Button>;
}

function CatalogContent({ models, label, leading, action, status, searching, collapsible = true, on_open, icon_id, favorite_models, on_toggle_favorite, render_actions }: ModelCatalogProps) {
  const common = use_control_translation("common");
  const [open, set_open] = useState(false);
  const [detail, set_detail] = useState<ModelSummary>();
  const favorites = { favorite_models, on_toggle_favorite };
  return <>
    <List.Panel leading={leading} action={action} reveal_action default_expanded={false}
      collapsible={collapsible && !searching && models.length > 0} count={status ? undefined : models.length}
      label={<span className="flex items-center gap-2">
        <span className="dc-surface-foreground min-w-0 flex-1 truncate text-sm font-medium" title={label}>{label}</span>
        {status && <span className="shrink-0">{status}</span>}
      </span>}>
      {models.map(model => <List.Action key={JSON.stringify([model.model, model.binding_id])} size="compact" class_name="pr-2">
        <button type="button" className="flex min-h-10 min-w-0 flex-1 items-center gap-2.5 pl-6 pr-2 text-left text-sm"
          onClick={() => { if (on_open) return on_open(model); set_detail(model); set_open(true); }}>
          <LLMModelIcon model_id={icon_id?.(model) ?? model.id} model_name={model.name} tags={model.tags} size_class="size-4" />
          <span className="truncate" title={model.name}>{model.name}</span>
        </button>
        <Favorite model={model} {...favorites} compact />
      </List.Action>)}
    </List.Panel>
    <Dialog open={open} onOpenChange={set_open} onOpenChangeComplete={visible => { if (!visible) set_detail(undefined); }}>
      <Dialog.Content size="lg" close_label={common("dialog.close")}>
        {detail && <>
          <Dialog.Header><Dialog.Title>{detail.name}</Dialog.Title><Dialog.Description>{label} · {detail.description || detail.id}</Dialog.Description></Dialog.Header>
          <Dialog.Body className="flex flex-col gap-3">
            <Favorite model={detail} {...favorites} />
            <ModelDetails variant="catalog" model={detail} />
            {render_actions?.(detail)}
          </Dialog.Body>
        </>}
      </Dialog.Content>
    </Dialog>
  </>;
}

/** 目录和详情共用宿主的翻译与收藏状态。 */
export function ModelCatalog(props: ModelCatalogProps) {
  return <ControlMessagesProvider translate={props.translate}><CatalogContent {...props} /></ControlMessagesProvider>;
}
