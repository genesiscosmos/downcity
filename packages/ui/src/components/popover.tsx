"use client";

/**
 * Downcity Popover 组件组。
 *
 * 关键说明（中文）
 * - 用于承载轻量说明、操作补充和上下文提示。
 * - 外壳零 padding；自定义内容显式标记 dc-container-section，滚动分区再加 dc-container-scroll。
 * - Portal 沿实际挂载节点继承，不继承触发者的局部 Surface；Popup 默认 floating，可用 DOM props 覆盖。
 * - 默认浮层风格与 DropdownMenu 保持一致，降低产品内视觉断裂。
 */

import { Popover as PopoverPrimitive } from "@base-ui/react/popover";

import { cn } from "../lib/utils";
import { use_theme_portal_container } from "./theme-container";

function popover({ ...props }: PopoverPrimitive.Root.Props) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />;
}

function popover_trigger({ ...props }: PopoverPrimitive.Trigger.Props) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

function popover_content({
  className,
  side = "bottom",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  keepMounted = false,
  ...props
}: PopoverPrimitive.Popup.Props &
  Pick<
    PopoverPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset"
  > & {
    /** 关闭时保留内容挂载，用于保留尚未提交的表单状态。 */
    keepMounted?: boolean;
  }) {
  const theme_container = use_theme_portal_container();
  return (
    <PopoverPrimitive.Portal container={theme_container} keepMounted={keepMounted}>
      <PopoverPrimitive.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        className="z-50 outline-none"
      >
        <PopoverPrimitive.Popup
          data-slot="popover-content"
          data-surface="floating"
          className={(state) => cn(
            "dc-container dc-popover dc-floating-motion",
            typeof className === "function" ? className(state) : className,
          )}
          {...props}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}

export { popover as Popover, popover_content as PopoverContent, popover_trigger as PopoverTrigger };
