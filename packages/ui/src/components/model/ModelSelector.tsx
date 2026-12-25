"use client";
import { same_model } from "@downcity/type";
/** 表单模型与可选推理选择器，复用聊天菜单的目录、子菜单与档位列表；宿主持有并保存选择。 */
import { ChevronDown, LoaderCircle } from "lucide-react";
import { button_variants } from "../button";
import { cn } from "../../lib/utils";
import { ControlMessagesProvider, use_control_translation } from "../../lib/control-messages";
import type { ModelSelectorProps } from "../../types/model-controls";
import { LLMModelIcon } from "./LLMModelIcon";
import { ModelPicker } from "./ChatModelSelector";

/** 表单保留字段和设置行两种触发样式。 */
function ModelSelectorContent(props: ModelSelectorProps) {
  const { selected_model, disabled, trigger_hint, default_option, reasoning_effort, models, loading = false,
    on_select_reasoning_effort, trigger_label, class_name, trigger_variant = "field", control_size = "compact" } = props;
  const translate = use_control_translation("chat");
  const common_translate = use_control_translation("common");
  const current_model = models.find((model) => same_model(model.model, selected_model));
  const label = loading ? common_translate("state.loading") : current_model?.name || selected_model?.id || trigger_label || common_translate("state.not_configured");
  const reasoning_efforts = on_select_reasoning_effort ? current_model?.reasoning?.efforts : undefined;
  const selected_effort = reasoning_efforts?.find((effort) => effort.id === reasoning_effort);
  const accessible_label = [label, trigger_hint, selected_effort && `${translate("model.reasoning")}: ${selected_effort.name}`].filter(Boolean).join(", ");

  const ghost = trigger_variant === "ghost";
  const trigger_style = ghost ? cn(button_variants({ variant: "ghost", size: control_size === "large" ? "plus" : control_size }),
    control_size === "default" && "h-(--ui-control-height-32)") : "dc-field dc-field-trigger gap-1.5";
  return <ModelPicker {...props} render_trigger={open => <button type="button" data-control-size={control_size} data-variant={ghost ? "ghost" : undefined}
      data-popup-open={open || undefined} className={cn(trigger_style, "min-w-0 max-w-[min(100%,16rem)] whitespace-nowrap", class_name)}
      title={accessible_label} aria-label={accessible_label} disabled={disabled || (loading && !selected_model && !default_option)}>
      {loading ? <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" /> : <LLMModelIcon model_id={selected_model?.id ?? ""} model_name={current_model?.name} tags={current_model?.tags} size_class="size-4" />}
      {/* 档位放不下时整体折到裁剪区，优先保留模型名；完整值仍通过按钮名称提供。 */}
      <span className="flex h-4 min-w-0 flex-1 flex-wrap content-start gap-x-1.5 overflow-hidden leading-4">
        <span className="max-w-full flex-none truncate">{label}</span>
        {trigger_hint && !loading ? <span className="flex-none text-2xs text-muted-foreground leading-4">{trigger_hint}</span> : null}
        {selected_effort && !loading ? <span className="flex-none text-2xs text-muted-foreground leading-4">{selected_effort.name}</span> : null}
      </span>
      <ChevronDown data-icon="end" aria-hidden="true" className={ghost ? undefined : "size-3.5 text-muted-foreground"} />
    </button>} />
}
/** 独用表单入口，接收目录、文案和保存回调。 */
export function ModelSelector(props: ModelSelectorProps) {
  return <ControlMessagesProvider translate={props.translate}><ModelSelectorContent {...props} /></ControlMessagesProvider>;
}
