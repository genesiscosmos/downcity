"use client";

/**
 * Downcity Tooltip 组件组。
 *
 * 关键说明（中文）
 * - 用于短说明、热键提示和低权重辅助信息。
 * - 默认保持轻量、快速显隐，适合 Console 的高信息密度界面。
 */

import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";

import { cn } from "../lib/utils";
import { use_theme_portal_container } from "./theme-container";

function tooltip_provider({
  delay = 0,
  ...props
}: TooltipPrimitive.Provider.Props) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delay={delay}
      {...props}
    />
  );
}

function tooltip({ ...props }: TooltipPrimitive.Root.Props) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />;
}

function tooltip_trigger({ ...props }: TooltipPrimitive.Trigger.Props) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

function tooltip_content({
  className,
  side = "top",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  children,
  ...props
}: TooltipPrimitive.Popup.Props &
  Pick<
    TooltipPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset"
  >) {
  const theme_container = use_theme_portal_container();
  return (
    <TooltipPrimitive.Portal container={theme_container}>
      <TooltipPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        className="isolate z-50"
      >
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className={(state) => cn(
            "dc-tooltip dc-floating-motion",
            typeof className === "function" ? className(state) : className,
          )}
          {...props}
        >
          {children}
          <TooltipPrimitive.Arrow className="dc-tooltip-arrow" />
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}

export { tooltip as Tooltip, tooltip_trigger as TooltipTrigger, tooltip_content as TooltipContent, tooltip_provider as TooltipProvider };
