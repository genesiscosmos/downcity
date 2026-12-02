"use client";

/**
 * Downcity Switch 开关组件。
 *
 * 关键说明（中文）
 * - 用于开关单个布尔配置，不承担业务状态持久化。
 * - 基于 Base UI 保留受控、非受控、表单和键盘访问能力。
 */

import { Switch as SwitchPrimitive } from "@base-ui/react/switch";

import { cn } from "../lib/utils";

function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={(control_state) => cn(
        "dc-choice dc-switch",
        typeof className === "function" ? className(control_state) : className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="dc-switch-thumb"
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
