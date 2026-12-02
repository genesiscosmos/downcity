/**
 * Downcity Checkbox 基础组件。
 *
 * 关键说明（中文）
 * - 用于多选开关、权限选择和配置项勾选。
 * - 默认保留较清晰的选中态、焦点态与错误态反馈。
 */

import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { CheckIcon, MinusIcon } from "lucide-react";

import { cn } from "../lib/utils";

function Checkbox({ className, ...props }: CheckboxPrimitive.Root.Props) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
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

export { Checkbox };
