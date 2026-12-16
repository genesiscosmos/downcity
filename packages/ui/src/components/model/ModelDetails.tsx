/** 选择器和设置目录共用的模型信息；单位、价格、能力与推理档位只读取传入的描述。 */
import { use_surface } from "../surface-provider";
import type { ModelDetailsProps, ModelDetailProps } from "../../types/model-controls";
import { LLMModelIcon } from "./LLMModelIcon";
import { build_model_pricing } from "../../lib/model/model_pricing";
import { format_token_count, format_usd_price } from "../../lib/model/model_format";
import { format_model_reasoning, get_default_model_reasoning } from "../../lib/model/model_reasoning";
import { ControlMessagesProvider, use_control_translation as use_translation } from "../../lib/control-messages";

/** 不依赖浮层的完整模型详情。 */
function ModelDetailsContent({ model, variant }: ModelDetailsProps) {
  const region_surface = use_surface("Detail");
  const translate = use_translation("chat");
  const common_translate = use_translation("common");
  const settings = use_translation("settings");
  const pricing = build_model_pricing([model])[0];
  const reasoning_label = format_model_reasoning(model);
  const default_effort = get_default_model_reasoning(model);
  const catalog = variant === "catalog";
  const facts = <>
    {catalog && <ModelDetail label={settings("model_catalog.model_id")} value={model.id} />}
    <ModelDetail label={catalog ? settings("model_catalog.context_window") : translate("model.context")} value={model.context_window ? format_token_count(model.context_window) : translate("model.not_provided")} />
    <ModelDetail label={catalog ? settings("model_catalog.capabilities") : translate("model.capabilities")} value={model.modalities.join(" / ") || translate("model.not_provided")} />
    <ModelDetail label={catalog ? settings("model_catalog.reasoning") : translate("model.reasoning")} value={reasoning_label || (catalog ? settings("model_catalog.unsupported_reasoning") : translate("model.not_supported"))} />
    {(!catalog || default_effort) && <ModelDetail label={translate("model.default_effort")} value={default_effort?.name || common_translate("state.automatic")} />}
  </>;
  if (catalog) return <>
    <dl className="grid grid-cols-2 gap-2 text-xs [&_dt]:text-3xs">
      {facts}
      <ModelDetail label={settings("pricing.price_unit")} value={settings("pricing.unit_value")} />
    </dl>
    <div data-surface={region_surface} className="dc-surface-canvas rounded-item px-3 py-2.5 text-xs">
      <div className="mb-2 text-muted-foreground">{settings("pricing.price")}</div>
      {pricing ? <dl className="grid grid-cols-2 gap-2">
        <ModelDetail label={settings("pricing.input")} value={`$${format_usd_price(pricing.input_usd_per_1m)}`} />
        <ModelDetail label={settings("pricing.output")} value={`$${format_usd_price(pricing.output_usd_per_1m)}`} />
      </dl> : <div className="text-muted-foreground">{settings("pricing.unavailable")}</div>}
    </div>
  </>;
  return <div className="max-h-[min(60vh,var(--available-height,100vh))] overflow-y-auto overscroll-contain p-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="dc-chat-model-detail flex size-(--ui-media-size-32) shrink-0 items-center justify-center rounded-lg"><LLMModelIcon model_id={model.id} model_name={model.name} tags={model.tags} size_class="size-5" /></span>
          <span className="min-w-0 flex-1"><span className="block truncate text-base font-medium">{model.name}</span><span className="mt-0.5 block truncate font-mono text-3xs text-[var(--muted-foreground)]">{model.id}</span></span>
        </div>
        {model.description ? <p className="mt-3 text-xs leading-5 text-[var(--muted-foreground)]">{model.description}</p> : null}
        <dl className="dc-chat-model-detail mt-3 grid grid-cols-2 gap-x-3 gap-y-2 rounded-item p-2.5 text-2xs">
          {facts}
        </dl>
        <div className="mt-3 flex items-center gap-2 text-2xs">
          <span className="text-[var(--muted-foreground)]">{translate("model.price")}</span>
          <span className="ml-auto tabular-nums text-[var(--foreground)]">{pricing ? translate("model.price_detail", { input: format_usd_price(pricing.input_usd_per_1m), output: format_usd_price(pricing.output_usd_per_1m) }) : translate("model.not_provided")}</span>
        </div>
        {model.tags.length ? <div className="mt-3 flex flex-wrap gap-1">{model.tags.map((tag) => <span key={tag} className="dc-chat-model-tag rounded-chip px-1.5 py-0.5 text-3xs">{tag}</span>)}</div> : null}
        </div>;
}
/** 可放在页面、侧栏或自定义浮层中的模型详情。 */
export function ModelDetails(props: ModelDetailsProps) {
  return <ControlMessagesProvider translate={props.translate}><ModelDetailsContent {...props} /></ControlMessagesProvider>;
}

/** 详情卡中的紧凑键值信息。 */
function ModelDetail({ label, value }: ModelDetailProps) {
  return <div className="min-w-0"><dt className="text-[var(--muted-foreground)]">{label}</dt><dd className="mt-0.5 truncate text-[var(--foreground)]" title={value}>{value}</dd></div>;
}
