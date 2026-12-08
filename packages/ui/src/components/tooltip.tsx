"use client";

/**
 * Downcity Tooltip 组件组。
 *
 * 关键说明（中文）
 * - 用于短说明、热键提示和低权重辅助信息。
 * - 默认保持轻量、快速显隐，适合 Console 的高信息密度界面。
 */

import type { RefAttributes } from "react";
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

function tooltip<Payload = unknown>({ ...props }: TooltipPrimitive.Root.Props<Payload>) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />;
}

function tooltip_trigger<Payload = unknown>({ ...props }: TooltipPrimitive.Trigger.Props<Payload> & RefAttributes<HTMLElement>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

function tooltip_content({
  className,
  side = "top",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  children,
  positioner_props,
  ...props
}: TooltipPrimitive.Popup.Props & {
  /** 共享 Tooltip 的碰撞与固定定位配置；几何场景如热力图可明确传入。 */
  positioner_props?: Pick<TooltipPrimitive.Positioner.Props, "collisionBoundary" | "collisionPadding" | "positionMethod">;
} &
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
        className="isolate z-50 data-anchor-hidden:hidden"
        {...positioner_props}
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

/** 为一组独立入口创建共享提示实例；不向业务暴露底层原语。 */
function create_tooltip_handle<Payload>() {
  return TooltipPrimitive.createHandle<Payload>();
}

export { create_tooltip_handle, tooltip as Tooltip, tooltip_trigger as TooltipTrigger, tooltip_content as TooltipContent, tooltip_provider as TooltipProvider };
