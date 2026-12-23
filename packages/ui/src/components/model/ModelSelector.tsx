"use client";
import { same_model } from "@downcity/type";
/** 表单模型与可选推理选择器，复用聊天菜单的目录、子菜单与档位列表；宿主持有并保存选择。 */
import { useState } from "react";
import { ChevronDown, LoaderCircle } from "lucide-react";
import { button_variants } from "../button";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { cn } from "../../lib/utils";
import { ControlMessagesProvider, use_control_translation } from "../../lib/control-messages";
import type { ModelSelectorProps } from "../../types/model-controls";
import { LLMModelIcon } from "./LLMModelIcon";
import { ModelOptions, ReasoningOptions, SelectorSubmenu } from "./ChatModelSelector";
import { model_popover_class_name } from "./model-control-styles";

/** 浮层只持有开合状态，当前选择由宿主提供。 */
function ModelSelectorContent({ selected_model, reasoning_effort, models, loading = false, empty_text, trigger_label, on_select_model,
  on_select_reasoning_effort, align = "start", side = "bottom", class_name, trigger_variant = "field", control_size = "compact", favorite_models, recent_models }: ModelSelectorProps) {
  const translate = use_control_translation("chat");
  const common_translate = use_control_translation("common");
  const [open, set_open] = useState(false);
  const current_model = models.find((model) => same_model(model.model, selected_model));
  const label = loading ? common_translate("state.loading") : current_model?.name || selected_model?.id || trigger_label || common_translate("state.not_configured");
  const reasoning_efforts = on_select_reasoning_effort ? current_model?.reasoning?.efforts : undefined;
  const selected_effort = reasoning_efforts?.find((effort) => effort.id === reasoning_effort);
  const accessible_label = selected_effort ? `${label}, ${translate("model.reasoning")}: ${selected_effort.name}` : label;
  const model_options = <ModelOptions variant="field" favorite_models={favorite_models} recent_models={recent_models} selected_model={selected_model} models={models} loading={loading} empty_text={empty_text || translate("model.empty")} on_select={(model_id) => {
    set_open(false);
    return on_select_model(model_id);
  }} />;

  const ghost = trigger_variant === "ghost";
  const trigger_style = ghost ? cn(button_variants({ variant: "ghost", size: control_size === "large" ? "plus" : control_size }),
    control_size === "default" && "h-(--ui-control-height-32)") : "dc-field dc-field-trigger gap-1.5";
  return <Popover open={open} onOpenChange={set_open}>
    <PopoverTrigger render={<button type="button" data-control-size={control_size} data-variant={ghost ? "ghost" : undefined}
      data-popup-open={open || undefined} className={cn(trigger_style, "min-w-0 max-w-[min(100%,16rem)] whitespace-nowrap", class_name)}
      title={accessible_label} aria-label={accessible_label} disabled={loading && !selected_model}>
      {loading ? <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" /> : <LLMModelIcon model_id={selected_model?.id ?? ""} model_name={current_model?.name} tags={current_model?.tags} size_class="size-4" />}
      {/* 档位放不下时整体折到裁剪区，优先保留模型名；完整值仍通过按钮名称提供。 */}
      <span className="flex h-4 min-w-0 flex-1 flex-wrap content-start gap-x-1.5 overflow-hidden leading-4">
        <span className="max-w-full flex-none truncate">{label}</span>
        {selected_effort && !loading ? <span className="flex-none text-2xs text-muted-foreground leading-4">{selected_effort.name}</span> : null}
      </span>
      <ChevronDown data-icon="end" aria-hidden="true" className={ghost ? undefined : "size-3.5 text-muted-foreground"} />
    </button>} />
    <PopoverContent align={align} side={side} className={cn(model_popover_class_name, "flex max-h-[min(80vh,var(--available-height,100vh))] w-80 max-w-[calc(100vw-1rem)] flex-col")}>
      {reasoning_efforts?.length ? <div className="dc-container-section dc-container-scroll">
        <SelectorSubmenu label={translate("model.model")} value={current_model?.name || selected_model?.id || translate("model.select")}>
          {model_options}
        </SelectorSubmenu>
        <SelectorSubmenu label={translate("model.reasoning")} value={selected_effort?.name || common_translate("state.automatic")}>
          <ReasoningOptions efforts={reasoning_efforts} selected_effort={reasoning_effort} on_select={async (effort) => {
            set_open(false);
            await on_select_reasoning_effort?.(effort);
          }} />
        </SelectorSubmenu>
      </div> : model_options}
    </PopoverContent>
  </Popover>;
}
/** 独用表单入口，接收目录、文案和保存回调。 */
export function ModelSelector(props: ModelSelectorProps) {
  return <ControlMessagesProvider translate={props.translate}><ModelSelectorContent {...props} /></ControlMessagesProvider>;
}
