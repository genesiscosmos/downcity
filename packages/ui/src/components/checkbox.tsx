/**
 * Downcity Checkbox 基础组件。
 *
 * 关键说明（中文）
 * - 用于多选开关、权限选择和配置项勾选。
 * - 默认保留较清晰的选中态、焦点态与错误态反馈。
 */

import type { ComponentPropsWithRef } from "react";
import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { CheckIcon, MinusIcon } from "lucide-react";

import { cn } from "../lib/utils";

function Checkbox({ className, ...props }: CheckboxPrimitive.Root.Props) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      data-control-size="compact"
      className={(control_state) => cn(
        "peer dc-choice dc-checkbox",
        typeof className === "function" ? className(control_state) : className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="dc-choice-indicator"
      >
        <CheckIcon data-slot="checkbox-check" />
        <MinusIcon data-slot="checkbox-mixed" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

/** 原生表单适配，保留 input ref/change 与浏览器勾选行为，外观与 Base UI Checkbox 同源。 */
function NativeCheckbox({ className, ...props }: Omit<ComponentPropsWithRef<"input">, "type">) {
  return <input {...props} type="checkbox" data-control-size="compact" className={cn("dc-choice dc-checkbox", className)} />;
}

/** 原生单选通过 name 分组；与 RadioGroupItem 共用 choice 皮肤。 */
function NativeRadio({ className, ...props }: Omit<ComponentPropsWithRef<"input">, "type">) {
  return <input {...props} type="radio" data-control-size="compact" className={cn("dc-choice dc-radio", className)} />;
}

export { Checkbox, NativeCheckbox, NativeRadio };
