/** 模型设置目录。共享选择、收藏与详情的排列，模型可用性、筛选与持久化由调用方决定。 */
import { useMemo, useState } from "react";
import { same_model } from "@downcity/type";
import { Menu } from "../menu";
import { TbCheck, TbLoader2, TbChevronRight, TbCoin, TbInfoCircle, TbStar, TbStarFilled } from "react-icons/tb";
import type { ModelCatalogProps, ModelSummary } from "../../types/model-controls";
import { ControlMessagesProvider, use_control_translation } from "../../lib/control-messages";
import { format_token_count } from "../../lib/model/model_format";
import { format_model_reasoning } from "../../lib/model/model_reasoning";
import { build_model_pricing } from "../../lib/model/model_pricing";
import { cn } from "../../lib/utils";
import { Button } from "../button";
import { Dialog } from "../dialog";
import { List } from "../list";
import { EmptyPlaceholder } from "../empty-placeholder";
import { ModelDetails } from "./ModelDetails";
import { ModelPricingChart } from "./ModelPricingChart";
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

/** 主操作与两个辅助按钮互为同级，打开详情和收藏不会触发模型选择。 */
function CatalogRow({ model, selected_model, on_select, on_info, embedded, label, pending_model, selection_disabled, icon_id, ...favorites }: Pick<ModelCatalogProps,
  "selected_model" | "on_select" | "favorite_models" | "on_toggle_favorite" | "embedded" | "label" | "pending_model" | "selection_disabled" | "icon_id"> & {
  /** 当前条目，保留模型来源信息。 */ model: ModelSummary;
  /** 在当前目录打开模型详情。 */ on_info(): void;
}) {
  const t = use_control_translation("settings");
  const active = same_model(model.model, selected_model);
  const info = <Button size="icon" aria-label={t("model_catalog.details_for", { name: model.name })} title={t("model_catalog.details")} onClick={on_info}><TbInfoCircle className="size-3.5" /></Button>;
  if (embedded) {
    const pending = same_model(model.model, pending_model);
    return <List.Action class_name="group pr-3.5">
      <button type="button" aria-pressed={on_select ? active : undefined} disabled={!!on_select && selection_disabled}
        className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-3.5 py-2.5 text-left outline-none"
        onClick={on_select ? () => on_select(model.model) : on_info}>
        <LLMModelIcon model_id={icon_id?.(model) ?? model.id} model_name={model.name} tags={model.tags} size_class="size-4" />
        <span title={model.name} className="dc-surface-foreground min-w-0 flex-1 truncate text-base">{model.name}</span>
        {label && <span className="dc-surface-muted shrink-0 text-xs">{label}</span>}
      </button>
      <div className="flex max-w-0 shrink-0 items-center gap-1 overflow-hidden opacity-0 group-hover:max-w-16 group-hover:opacity-100 group-focus-within:max-w-16 group-focus-within:opacity-100 [@media(hover:none)]:max-w-16 [@media(hover:none)]:opacity-100">
        <Favorite model={model} {...favorites} compact />{info}
      </div>
      {pending ? <TbLoader2 aria-hidden className="pointer-events-none size-4 shrink-0 animate-spin" />
        : active && <TbCheck aria-hidden className="pointer-events-none size-4 shrink-0" />}
    </List.Action>;
  }
  const efforts = format_model_reasoning(model);
  return <div data-active={active || undefined} className="dc-surface-row dc-surface-action-row group flex min-h-10 w-full items-center gap-2 px-3.5 py-1">
    <button type="button" onClick={on_select ? () => on_select(model.model) : on_info} aria-pressed={on_select ? active : undefined}
      className="flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-control text-left">
      {(on_select || selected_model) && <Menu.RadioIndicator selected={active} />}
      <LLMModelIcon model_id={model.id} model_name={model.name} tags={model.tags} size_class="size-4" />
      <span className="min-w-0 flex-1">
        <span className="dc-surface-foreground block truncate text-xs font-medium" title={model.name}>{model.name}</span>
        {model.source_name && <span className="dc-surface-muted block truncate text-3xs">{model.source_name}</span>}
        {efforts && <span className="dc-surface-muted block truncate text-3xs">{t("model_catalog.reasoning")}: {efforts}</span>}
      </span>
    </button>
    <div className="flex shrink-0 items-center gap-1">
      <Favorite model={model} {...favorites} compact />
      {model.context_window ? <span className="dc-count rounded-chip px-1.5 text-3xs leading-4 tabular-nums">{format_token_count(model.context_window)}</span> : null}
      {info}
    </div>
  </div>;
}

/** 标题和价格独立开合，关闭弹窗的过渡结束后才释放详情。 */
function CatalogContent({ models, selected_model, on_select, favorite_models, on_toggle_favorite, empty_text, label, show_pricing, locale, render_actions, embedded, pending_model, selection_disabled, icon_id }: ModelCatalogProps) {
  const t = use_control_translation("settings");
  const common = use_control_translation("common");
  const [expanded, set_expanded] = useState(false);
  const [pricing_open, set_pricing_open] = useState(false);
  const [open, set_open] = useState(false);
  const [detail, set_detail] = useState<ModelSummary>();
  const pricing = useMemo(() => show_pricing ? build_model_pricing(models) : [], [models, show_pricing]);
  const current = models.find(item => same_model(item.model, selected_model));
  const favorites = { favorite_models, on_toggle_favorite };
  const rows = () => models.map(model => <CatalogRow key={JSON.stringify(model.model)} model={model} selected_model={selected_model}
    {...favorites} embedded={embedded} label={label} pending_model={pending_model} selection_disabled={selection_disabled} icon_id={icon_id}
    on_select={on_select} on_info={() => { set_detail(model); set_open(true); }} />);
  return <>
    {embedded ? (models.length ? rows() : <EmptyPlaceholder size="compact" title={empty_text} />) : <List.Panel>
      {label ? <div className="overflow-hidden">
        <button type="button" className="dc-list-panel-trigger flex min-h-12 w-full items-center gap-2 px-3.5 py-2.5 text-left text-xs text-muted-foreground"
          aria-expanded={expanded} onClick={() => set_expanded(value => !value)}>
          <TbChevronRight className={cn("dc-surface-muted size-3.5 shrink-0 transition-transform", expanded && "rotate-90")} />
          {current && <LLMModelIcon model_id={current.id} model_name={current.name} tags={current.tags} size_class="size-4" />}
          <span className="dc-surface-muted min-w-0 flex-1 truncate text-xs">{current?.name || (models.length ? label : empty_text)}</span>
          <span className="dc-surface-muted text-3xs tabular-nums">{models.length}</span>
        </button>
        {expanded && <div className="divide-y divide-[var(--divider)] border-t border-[var(--divider)]">
          {models.length ? rows() : <EmptyPlaceholder size="compact" title={empty_text} />}
        </div>}
      </div> : models.length ? rows() : <div className="px-3.5 py-4 text-xs text-muted-foreground">{empty_text}</div>}
      {show_pricing && <>
        <button type="button" className="dc-list-panel-trigger flex min-h-11 w-full items-center gap-2 px-3.5 py-2.5 text-left text-xs text-muted-foreground"
          aria-expanded={pricing_open} onClick={() => set_pricing_open(value => !value)}>
          <TbChevronRight className={cn("dc-surface-muted size-3.5 transition-transform", pricing_open && "rotate-90")} />
          <span className="dc-surface-foreground min-w-0 flex-1">{t("pricing.comparison")}</span>
          <span className="dc-surface-muted text-3xs">{t("pricing.unit_value")} · {pricing.length}</span>
        </button>
        {pricing_open && <div className="min-w-0 px-3.5 py-4">
          {pricing.length ? <ModelPricingChart data={pricing} locale={locale} /> : <EmptyPlaceholder size="compact" icon={<TbCoin />} title={t("pricing.empty")} />}
        </div>}
      </>}
    </List.Panel>}
    <Dialog open={open} onOpenChange={set_open} onOpenChangeComplete={visible => { if (!visible) set_detail(undefined); }}>
      <Dialog.Content size="lg" close_label={common("dialog.close")}>
        {detail && <>
          <Dialog.Header><Dialog.Title>{detail.name}</Dialog.Title><Dialog.Description>{detail.description || detail.id}</Dialog.Description></Dialog.Header>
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

/** 在同一个翻译边界内渲染行、详情和价格图。 */
export function ModelCatalog(props: ModelCatalogProps) {
  return <ControlMessagesProvider translate={props.translate}><CatalogContent {...props} /></ControlMessagesProvider>;
}
