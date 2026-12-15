"use client";
/** 模型设置页的输入与输出价格对比柱状图。 */

import type { ModelPricingChartProps } from "../../types/model-controls";

import { ControlMessagesProvider, use_control_translation as use_translation } from "../../lib/control-messages";

/** 展示每百万 token 的输入与输出美元价格。 */
function ModelPricingChartContent({ data, locale }: ModelPricingChartProps) {
  const translate = use_translation("settings");
  const maximum = Math.max(0, ...data.flatMap((item) => [item.input_usd_per_1m, item.output_usd_per_1m]));
  const minimum = Math.min(...data.flatMap((item) => [item.input_usd_per_1m, item.output_usd_per_1m].filter((value) => value > 0)));
  const logarithmic_scale = maximum > 0 && minimum > 0 && maximum / minimum >= 20;
  // 低价模型常见小于 0.01 美元，使用有效数字避免被格式化为 0。
  const format_price = (value: number) => value.toLocaleString(locale, { maximumSignificantDigits: 3 });
  const scale_value = (value: number) => logarithmic_scale ? Math.log1p(value) / Math.log1p(maximum) : (maximum ? value / maximum : 0);
  // 不缩放文字。两根柱条使用同一宽度，长名称换行，价格保留独立的数字列。
  const series = ["input", "output"] as const;
  return <figure aria-label={translate("pricing.chart_label")} className="m-0 grid min-w-0 gap-y-3 text-3xs tabular-nums">
    <figcaption className="text-muted-foreground">{translate("pricing.unit")}{logarithmic_scale ? ` · ${translate("pricing.log_scale")}` : ""}</figcaption>
    <div className="grid min-w-0 grid-cols-[minmax(0,21%)_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5">
      {data.map(item => <div key={item.model_id} className="col-span-3 grid grid-cols-subgrid items-center gap-y-0.5 py-1.5"
        title={translate("pricing.detail", { name: item.model_name, input: format_price(item.input_usd_per_1m), output: format_price(item.output_usd_per_1m) })}>
        <span className="row-span-2 text-right leading-tight text-foreground [overflow-wrap:anywhere]">{item.model_name}</span>
        {series.map((key, position) => {
          const amount = key === "input" ? item.input_usd_per_1m : item.output_usd_per_1m;
          return <div key={key} className="col-span-2 grid grid-cols-subgrid items-center">
            <svg aria-hidden="true" width="100%" height="8">
              <rect width={`${scale_value(amount) * 100}%`} height="8" rx="2" fill={`var(--chart-${position + 1})`} />
            </svg>
            <span className="text-right leading-tight text-muted-foreground"><span className="sr-only">{translate(`pricing.${key}`)} </span>${format_price(amount)}</span>
          </div>;
        })}
      </div>)}
    </div>
    <div aria-hidden="true" className="flex flex-wrap gap-4 text-muted-foreground">
      {series.map((key, index) => <span key={key} className="inline-flex items-center gap-1">
        <span className="size-2 rounded-xs" style={{ backgroundColor: `var(--chart-${index + 1})` }} />{translate(`pricing.${key}`)}
      </span>)}
    </div>
  </figure>;
}

/** 按宿主 locale 与文案展示价格，无全局语言依赖。 */
export function ModelPricingChart(props: ModelPricingChartProps) {
  return <ControlMessagesProvider translate={props.translate}><ModelPricingChartContent {...props} /></ControlMessagesProvider>;
}
