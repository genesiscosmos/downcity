"use client";
import { same_model } from "@downcity/type";
/** 聊天与 Agent 创建共用的模型菜单；仅在场景提供保存能力时展示推理强度。 */

import { useEffect, useMemo, useRef, useState } from "react";
import type { ModelReference } from "@downcity/type";
import type { KeyboardEvent, ReactNode } from "react";
import { Menu } from "../menu";
import { TbLayoutGrid, TbUser, TbChevronRight, TbLoader2, TbSearch } from "react-icons/tb";
import { InputGroup, InputGroupInput } from "../input-group";
import { Select } from "../select";
import { Panel } from "../panel";
import { RadioGroup } from "../radio-group";
import { model_popover_class_name, model_menu_item_class_name, model_menu_selected_class_name, model_field_item_class_name, model_field_selected_class_name } from "./model-control-styles";

import { ComposerButton } from "../chat-input/ComposerButton";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { cn } from "../../lib/utils";
import type { ModelSummary, ModelSelectorProps, ChatModelSelectorProps, ModelOptionsProps, ReasoningOptionsProps, SelectorSubmenuProps, ModelDetailsProps } from "../../types/model-controls";
import { Favorite } from "./ModelCatalog";
import { LLMModelIcon, resolve_model_brand } from "./LLMModelIcon";
import { ModelDetails } from "./ModelDetails";
import { is_text_model, quick_models } from "../../lib/model/model_selection";
import { ControlMessagesProvider, use_control_translation as use_translation } from "../../lib/control-messages";

const model_vendors: Record<string, string> = {
  openai: "OpenAI", claude: "Anthropic", gemini: "Google", deepseek: "DeepSeek", qwen: "Qwen",
  grok: "xAI", zai: "Z.ai", kimi: "Moonshot AI", minimax: "MiniMax", bytedance: "ByteDance",
};

/** 默认值与具体模型可直接互选，跟随时仍按生效模型展示推理档位。 */
function ChatModelSelectorContent(props: ChatModelSelectorProps) {
  const models = useMemo(() => props.models.filter(is_text_model), [props.models]);
  return <ModelPicker models={models} selected_model={props.configuration.model} loading={props.models_loading}
    side="top" default_option={props.inherited_option} reasoning_effort={props.configuration.reasoning_effort}
    favorite_models={props.favorite_models} recent_models={props.recent_models} on_toggle_favorite={props.on_toggle_favorite}
    on_select_model={props.set_model} on_select_reasoning_effort={props.set_reasoning_effort} />;
}

/** 共享选模面板。调用方筛选可用模型，表单仅替换触发按钮。 */
export function ModelPicker(props: ModelSelectorProps & {
  /** 表单触发器使用面板开合状态绘制按压反馈。 */ render_trigger?(open: boolean): React.ReactElement;
}) {
  const { models, selected_model, default_option: inherited, loading = false } = props;
  const translate = use_translation("chat");
  const common_translate = use_translation("common");
  const shortcuts = useMemo(() => quick_models(models, { favorite_models: props.favorite_models, recent_models: props.recent_models }, inherited?.default_model, selected_model),
    [models, props.favorite_models, props.recent_models, inherited?.default_model, selected_model]);
  const current_model = models.find((model) => same_model(model.model, selected_model));
  const selected_effort = props.on_select_reasoning_effort ? current_model?.reasoning?.efforts.find((effort) => effort.id === props.reasoning_effort) : undefined;
  const trigger_label = loading && !selected_model ? translate("model.loading") : current_model?.name || selected_model?.id || translate("model.select");
  const trigger_accessible_label = selected_effort?.name ? `${trigger_label}, ${translate("model.reasoning")}: ${selected_effort.name}` : trigger_label;

  const [open, set_open] = useState(false);

  const following = inherited?.selected;
  const default_name = inherited?.default_name ?? models.find(item => same_model(item.model, inherited?.default_model))?.name
    ?? inherited?.default_model?.id ?? translate("model.not_provided");
  const choose_model = (model: ModelReference) => {
    set_open(false);
    return props.on_select_model(model);
  };
  const model_icon = <LLMModelIcon model_id={current_model?.id || selected_model?.id || ""} model_name={current_model?.name} tags={current_model?.tags} size_class="size-4" />;
  const accessible = following ? `${inherited.label}: ${trigger_accessible_label}` : trigger_accessible_label;
  const efforts = current_model?.reasoning?.efforts;
  const effort_label = selected_effort?.name || props.reasoning_effort || common_translate("state.automatic");
  return <Popover open={open} onOpenChange={set_open}>
    <PopoverTrigger render={props.render_trigger?.(open) ?? <ComposerButton data-popup-open={open || undefined} className="dc-chat-model-trigger max-w-64 justify-start font-normal"
      title={accessible} aria-label={accessible} disabled={loading && !selected_model && !inherited}>
      {following && inherited?.avatar ? inherited.avatar : loading && !selected_model ? <TbLoader2 className="size-4 animate-spin" /> : model_icon}
      <span className="min-w-0 flex-1 truncate">{trigger_label}</span>
      {selected_effort?.name ? <span className="dc-chat-model-tag max-w-20 shrink-0 truncate rounded-full px-1.5 py-0.5 text-3xs font-medium leading-none">{selected_effort.name}</span> : null}
    </ComposerButton>} />
    <PopoverContent side={props.side ?? "bottom"} align={props.align ?? "start"} sideOffset={4} className={cn(model_popover_class_name, "dc-model-menu flex max-h-[min(80vh,var(--available-height,100vh))] w-72 max-w-[calc(100vw-1rem)] flex-col")}>
      <Panel.Body scroll onKeyDown={navigate_models}>
        <div className="dc-model-group">
          {inherited ? <button type="button" data-model-option="" className="dc-menu-item dc-model-row"
            title={inherited.hint} aria-pressed={following} disabled={inherited.disabled}
            onClick={() => { set_open(false); inherited.on_select(); }}>
            {inherited.avatar ?? <TbUser />}
            <span className="shrink-0">{inherited.label}</span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{default_name}</span>
            <Menu.RadioIndicator selected={inherited.selected} />
          </button> : null}
          {selected_model && props.on_select_reasoning_effort && efforts?.length ? (
            <SelectorSubmenu icon={model_icon} label={trigger_label} value={effort_label}
              current_hint={`${trigger_label} · ${translate("model.reasoning")}: ${effort_label}`}>
              <ReasoningOptions efforts={efforts} selected_effort={props.reasoning_effort} on_select={async effort => { await props.on_select_reasoning_effort?.(effort); }} />
            </SelectorSubmenu>
          ) : selected_model && !following ? (
            <div className="dc-model-summary dc-model-row" aria-current="true">
              {model_icon}
              <span className="min-w-0 flex-1 truncate font-medium" title={trigger_label}>{trigger_label}</span>
              {efforts?.length || props.reasoning_effort ? <span className="truncate text-2xs text-muted-foreground" title={translate("model.reasoning")}>{effort_label}</span> : null}
              <Menu.RadioIndicator selected />
            </div>
          ) : null}
          {shortcuts.map(item => {
            const duplicate = models.some(other => other.name === item.name && !same_model(other.model, item.model));
            const source = item.source_name || ("downtown" in item.model ? item.model.downtown : item.model.client);
            return <button key={JSON.stringify(item.model)} type="button" data-model-option=""
              className="dc-menu-item dc-model-row"
              onClick={() => void choose_model(item.model)} title={item.name}>
              <LLMModelIcon model_id={item.id} model_name={item.name} tags={item.tags} size_class="size-4" />
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              {duplicate ? <span className="max-w-24 truncate text-3xs text-muted-foreground">{source}</span> : null}
            </button>;
          })}
          <SelectorSubmenu catalog label={translate("model.all_models")} value="">
            <ModelOptionsContent catalog empty_text={props.empty_text} models={models} selected_model={selected_model} inherited={following} loading={loading}
              favorite_models={props.favorite_models} on_toggle_favorite={props.on_toggle_favorite} on_select={choose_model} />
          </SelectorSubmenu>
        </div>
      </Panel.Body>
    </PopoverContent>
  </Popover>;
}

function navigate_models(event: KeyboardEvent<HTMLDivElement>) {
  const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-model-option]")];
  const current = items.indexOf(document.activeElement as HTMLButtonElement);
  if (current < 0 || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
  items[next]?.focus();
}

/** 主菜单中的 submenu 入口。 */
export function SelectorSubmenu({ label, value, children, icon, current_hint, catalog }: SelectorSubmenuProps & { icon?: ReactNode; current_hint?: string; catalog?: boolean }) {
  const leading = catalog ? <TbLayoutGrid aria-hidden="true" strokeWidth={1.75} /> : icon;
  const [open, set_open] = useState(false);
  return <Popover open={open} onOpenChange={set_open}>
    <PopoverTrigger render={<button type="button" title={current_hint} aria-label={current_hint}
      data-model-option={current_hint ? "" : undefined} aria-current={current_hint ? "true" : undefined}
      className={cn("dc-menu-item", current_hint && model_menu_selected_class_name, catalog && "dc-model-browse", leading ? "dc-model-row" : "min-h-(--ui-control-height-36) gap-2 px-2.5", open && "dc-menu-item-selected")}>
      {leading}
      <span className={cn("min-w-0 flex-1", leading && "flex items-center justify-between gap-2")}>
        <span className={leading ? "truncate" : "block text-xs font-medium text-current"}>{label}</span>
        {value ? <span className={cn("block truncate text-muted-foreground", leading ? "shrink-0 max-w-24 text-2xs" : "text-3xs")}>{value}</span> : null}
      </span>
      <TbChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-current" />
    </button>} />
    {/* 外层仅限高与裁剪；搜索区和滚动内容分别留白，让滚动条贴齐浮层内边缘。 */}
    <PopoverContent side="right" align="start" sideOffset={4} className={cn(model_popover_class_name, leading && "dc-model-menu", "flex max-h-[min(80vh,var(--available-height,100vh))] w-72 max-w-[calc(100vw-1rem)] flex-col")}>
      {children}
    </PopoverContent>
  </Popover>;
}

/** 带顶部搜索的模型目录列表。 */
function ModelOptionsContent({ catalog = false, inherited, on_toggle_favorite, models, selected_model, loading, on_select, empty_text, variant = "menu", favorite_models = [], recent_models = [] }: ModelOptionsProps & Pick<ChatModelSelectorProps, "on_toggle_favorite"> & { catalog?: boolean }) {
  const translate = use_translation("chat");
  const [query, set_query] = useState("");
  const input_ref = useRef<HTMLInputElement>(null);
  const list_ref = useRef<HTMLDivElement>(null);
  const [browse_all, set_browse_all] = useState(false);
  const source_key = (model: ModelSummary) => model_source_key(model.model);
  const sources = useMemo(() => [...new Map(models.map((model) => [source_key(model), model.source_name || ("downtown" in model.model ? model.model.downtown : translate("model.local_source"))])).entries()], [models, translate]);
  const saved_source = selected_model ? model_source_key(selected_model) : "";
  const [source_filter, set_source_filter] = useState(() => saved_source || (sources.length === 1 ? sources[0][0] : ""));
  const selected_key = JSON.stringify(selected_model ?? null);
  const observed_selection = useRef(selected_key);
  useEffect(() => {
    // 只有实际配置改变才重置浏览范围；普通目录刷新不覆盖用户当前浏览的 Town。
    if (observed_selection.current !== selected_key) {
      observed_selection.current = selected_key;
      set_source_filter(saved_source || (sources.length === 1 ? sources[0][0] : ""));
      set_query(""); set_browse_all(false);
    } else if (!source_filter && !selected_model && sources.length === 1) set_source_filter(sources[0][0]);
  }, [selected_key, saved_source, sources, source_filter, selected_model]);
  // 暂存来源名称只用于离线状态展示，不推断目录或替换已保存引用。
  const source_labels = useRef(new Map<string, string>());
  for (const [id, name] of sources) source_labels.current.set(id, name);
  const retained_sources = [...new Set([saved_source, source_filter].filter(Boolean))].filter((id) => !sources.some(([source_id]) => source_id === id));
  const source_options = [...retained_sources.map((value) => ({ value, label: `${source_labels.current.get(value) || (selected_model && "downtown" in selected_model ? selected_model.downtown : translate("model.local_source"))} · ${translate("model.unavailable")}` })), ...sources.map(([value, label]) => ({ value, label }))];
  const effective_source = source_filter;
  const shortlist = useMemo(() => {
    if (catalog) return [];
    const recent_scope = recent_models.filter(entry => model_source_key(entry) === effective_source).slice(0, 5);
    return [selected_model, ...favorite_models, ...recent_scope].filter((entry, index, all) => entry && model_source_key(entry) === effective_source && all.findIndex((other) => same_model(entry, other)) === index);
  }, [selected_model, favorite_models, recent_models, effective_source, catalog]);
  const has_shortlist = shortlist.some((entry) => models.some((model) => same_model(model.model, entry)));
  const full_catalog = catalog || browse_all || Boolean(query.trim()) || !has_shortlist;
  const scroll_positions = useRef({ shortlist: 0, catalog: 0 });
  useEffect(() => {
    if (list_ref.current) list_ref.current.scrollTop = scroll_positions.current[full_catalog ? "catalog" : "shortlist"];
  }, [full_catalog, effective_source]);
  const group_label = (model: ModelSummary) => {
    if (!catalog) return "";
    const brand = resolve_model_brand(model.id, model.name, model.tags);
    return brand ? model_vendors[brand] : translate("model.other_source");
  };
  const model_groups = useMemo(() => {
    const result = filter_models(models, query).filter((model) => catalog || source_key(model) === effective_source);
    if (catalog) {
      const groups = new Map<string, ModelSummary[]>();
      for (const model of result) {
        const label = group_label(model);
        if (!groups.has(label)) groups.set(label, []);
        groups.get(label)!.push(model);
      }
      return [...groups.entries()];
    }
    const items = full_catalog ? [...result].sort((left, right) => (left.source_name ?? "").localeCompare(right.source_name ?? "") || (left.source_id ?? "").localeCompare(right.source_id ?? "") || left.name.localeCompare(right.name)) : shortlist.flatMap((id) => result.filter((model) => same_model(model.model, id)));
    return [["", items] as const];
  }, [models, query, effective_source, full_catalog, shortlist, catalog, translate]);
  const filtered_models = useMemo(() => model_groups.flatMap(([, items]) => items), [model_groups]);
  const duplicate_names = useMemo(() => {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const model of models) {
      if (seen.has(model.name)) duplicates.add(model.name);
      seen.add(model.name);
    }
    return duplicates;
  }, [models]);

  // 菜单每次展开都重新聚焦搜索框，用户进入后可直接输入筛选。
  useEffect(() => { input_ref.current?.focus(); }, []);

  const handle_key_down = (event: KeyboardEvent<HTMLInputElement>) => {
    // 向下键把焦点交给列表首项，后续移动与选中交给原生按钮行为。
    if (event.key === "ArrowDown") {
      const first_item = list_ref.current?.querySelector<HTMLButtonElement>("button");
      if (!first_item) return;
      event.preventDefault();
      first_item.focus();
      return;
    }
    // 回车直接选中首个匹配项，省去从搜索结果再点一次。
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      const target_model = filtered_models[0];
      if (!target_model) return;
      event.preventDefault();
      void on_select(target_model.model);
    }
  };

  if (loading && models.length === 0 && !selected_model) return <div className="dc-container-section flex min-h-20 items-center justify-center gap-2 text-xs text-[var(--muted-foreground)]"><TbLoader2 className="size-4 animate-spin" />{translate("model.loading")}</div>;

  return <>
    <Panel.Header className="space-y-1">
    {!catalog && source_options.length ? <div><Select options={source_options} value={effective_source} on_value_change={(value) => { set_source_filter(value); set_query(""); set_browse_all(false); }} control_size="compact" className="w-full" aria-label={translate("model.source")} placeholder={translate("model.source")} /></div> : null}
    <div>
      <InputGroup>
        <TbSearch className="size-3.5 shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
        <InputGroupInput ref={input_ref} disabled={!catalog && !effective_source} value={query} aria-label={translate("model.search_placeholder")} placeholder={translate("model.search_placeholder")} spellCheck={false} onChange={(event) => set_query(event.target.value)} onKeyDown={handle_key_down} />
      </InputGroup>
    </div>

    </Panel.Header>
    {selected_model && (catalog || effective_source === saved_source) && !models.some((model) => same_model(model.model, selected_model)) ? <p className="dc-container-section break-all text-xs text-[var(--muted-foreground)]">{translate("model.current")}: {selected_model?.id} · {translate("model.unavailable")}</p> : null}
    {!catalog && !effective_source ? <p className="dc-container-section text-center text-xs text-[var(--muted-foreground)]">{translate(source_options.length ? "model.choose_town" : "model.empty")}</p> : filtered_models.length === 0 ? <p className="dc-container-section text-center text-xs text-[var(--muted-foreground)]">{query.trim() ? translate("model.no_match") : !full_catalog && models.length ? translate("model.browse_all") : empty_text || translate("model.empty")}</p> : <Panel.Body scroll ref={list_ref} onScroll={(event) => { scroll_positions.current[full_catalog ? "catalog" : "shortlist"] = event.currentTarget.scrollTop; }} onKeyDown={navigate_models} >
      {model_groups.map(([label, items]) => <div key={label}>
        {label && filtered_models.length > 1 ? <div className="px-3 pt-2 pb-1 text-3xs text-muted-foreground">{label}</div> : null}
        <div className={catalog ? "dc-model-group" : variant === "field" ? "space-y-0.5" : undefined}>
          {items.map(model => {
            const active = !inherited && same_model(model.model, selected_model);
            const starred = favorite_models.some(ref => same_model(ref, model.model));
            return <div key={JSON.stringify(model.model)} className="group/model relative flex min-w-0 items-center">
              <Popover.Preview>
              <Popover.Preview.Trigger delay={catalog ? 650 : 300} closeDelay={120} render={<button type="button" data-model-option="" aria-pressed={active} title={model.name} className={cn(model_menu_item_class_name, "min-w-0 flex-1", catalog && "dc-model-row", on_toggle_favorite && "pr-9", variant === "field" && model_field_item_class_name, active && (variant === "field" ? model_field_selected_class_name : model_menu_selected_class_name))} onClick={() => void on_select(model.model)} />}>
                {!catalog ? <Menu.RadioIndicator selected={active} /> : null}
                <LLMModelIcon model_id={model.id} model_name={model.name} tags={model.tags} size_class={variant === "field" ? "size-4" : "size-3.5"} />
                <span className="min-w-0 flex-1 truncate">{model.name}</span>
                {catalog && duplicate_names.has(model.name) ? <span className="max-w-24 truncate text-3xs text-muted-foreground">{source_labels.current.get(source_key(model))}</span> : null}
              </Popover.Preview.Trigger>
              <ModelPreview model={model} />
              </Popover.Preview>
              {on_toggle_favorite ? <div className={cn("absolute right-1 z-10", !starred && "[@media(hover:hover)]:opacity-0 group-hover/model:opacity-100 group-focus-within/model:opacity-100")}>
                <Favorite compact model={model} favorite_models={favorite_models} on_toggle_favorite={on_toggle_favorite} />
              </div> : null}
            </div>;
          })}
        </div>
      </div>)}
    </Panel.Body>}
    {!catalog && has_shortlist ? <Panel.Footer className="justify-start"><button type="button" disabled={!effective_source} className="dc-menu-item px-3 py-2" onClick={() => { set_browse_all(!full_catalog); set_query(""); input_ref.current?.focus(); }}>{translate(full_catalog ? "model.back_shortlist" : "model.browse_all")}</button></Panel.Footer> : null}
  </>;
}

/** 以带标签的结构化来源键区分 Downtown 与直接客户端，允许原始 ID 包含任意前缀。 */
function model_source_key(model: ModelReference): string {
  return JSON.stringify("downtown" in model ? ["downtown", model.downtown] : ["client", model.client]);
}

/** 按名称与 model_id 做大小写不敏感的子串筛选。 */
function filter_models(models: readonly ModelSummary[], query: string): readonly ModelSummary[] {
  const keyword = query.trim().toLowerCase();
  if (!keyword) return [...models].sort((left, right) => left.name.localeCompare(right.name));
  return [...models].sort((left, right) => left.name.localeCompare(right.name)).filter((model) => `${model.name} ${model.id} ${model.source_name ?? ""} ${model.source_id ?? ""}`.toLowerCase().includes(keyword));
}

/** 模型条目悬停或聚焦时展示的只读详情卡。 */
function ModelPreview({ model }: ModelDetailsProps) {
  return <Popover.Preview.Content>
    <ModelDetails model={model} />
  </Popover.Preview.Content>;
}
/** Shared reasoning options; undefined maps to the model's own default. */
function ReasoningOptionsContent({ efforts, selected_effort, on_select }: ReasoningOptionsProps) {
  const translate = use_translation("chat");
  const active = efforts.find(effort => effort.id === selected_effort)?.id ?? null;
  return <div className="dc-container-section dc-container-scroll">
    <RadioGroup<string | null> type="list" aria-label={translate("model.reasoning")} value={active}
      options={[{ value: null, label: translate("model.follow_default") }, ...efforts.map(effort => ({ value: effort.id, label: effort.name, description: effort.description }))]}
      onValueChange={value => { void on_select(value ?? undefined); }} />
  </div>;
}

/** Render the same localized list in the form and chat model menus. */
export function ReasoningOptions(props: ReasoningOptionsProps) {
  return <ControlMessagesProvider translate={props.translate}><ReasoningOptionsContent {...props} /></ControlMessagesProvider>;
}

/** 聊天菜单与表单共用目录、搜索和选中逻辑。 */
export function ModelOptions(props: ModelOptionsProps) {
  return <ControlMessagesProvider translate={props.translate}><ModelOptionsContent {...props} /></ControlMessagesProvider>;
}
/** 提供模型与可选推理入口，不持有宿主配置。 */
export function ChatModelSelector(props: ChatModelSelectorProps) {
  return <ControlMessagesProvider translate={props.translate}><ChatModelSelectorContent {...props} /></ControlMessagesProvider>;
}
