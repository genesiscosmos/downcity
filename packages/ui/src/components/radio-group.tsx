"use client";
/** Base UI 单选组保留原生分组与表单语义，SDK choice 皮肤负责全部视觉状态。 */
import { Radio } from "@base-ui/react/radio";
import { RadioGroup as Primitive } from "@base-ui/react/radio-group";
import { cn } from "../lib/utils";
const RadioGroup = Primitive;
function RadioGroupItem<Value>({ className, ...props }: Radio.Root.Props<Value>) {
  return (
    <Radio.Root data-slot="radio-group-item" className={(control_state) => cn("dc-choice dc-radio", typeof className === "function" ? className(control_state) : className)} {...props}>
      <Radio.Indicator className="dc-radio-indicator" />
    </Radio.Root>
  );
}
export { RadioGroup, RadioGroupItem };
