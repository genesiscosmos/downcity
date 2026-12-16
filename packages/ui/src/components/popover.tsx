"use client";

/**
 * Downcity Popover 组件组。
 *
 * 关键说明（中文）
 * - 用于承载轻量说明、操作补充和上下文提示。
 * - 外壳使用 Panel；正文通过 Panel.Body 配置布局和滚动。
 * - Portal 沿实际挂载节点继承，不继承触发者的局部 Surface；区域名由应用配置，实例可覆盖。
 * - 默认浮层风格与 Menu 保持一致，降低产品内视觉断裂。
 */

import { use_surface } from "./surface-provider";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import * as React from "react";

import type { PopoverProps, PopoverTriggerProps, PopoverContentProps } from "../types/popover";
import { cn } from "../lib/utils";
import { panel_popup_render } from "./panel";
import { use_theme_portal_container } from "./theme-container";
import { popover_preview } from "./popover-preview";

function popover<payload = unknown>({ ...props }: PopoverProps<payload>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />;
}

/** 支持 render/asChild，向实际触发按钮转发 ref。 */
const PopoverTrigger = React.forwardRef<HTMLButtonElement, PopoverTriggerProps>(function popover_trigger({ asChild, children, nativeButton, ...props }, ref) {
  return asChild && React.isValidElement(children)
    ? <PopoverPrimitive.Trigger ref={ref} data-slot="popover-trigger" render={children} nativeButton={nativeButton ?? true} {...props} />
    : <PopoverPrimitive.Trigger ref={ref} data-slot="popover-trigger" nativeButton={nativeButton} {...props}>{children}</PopoverPrimitive.Trigger>;
});
PopoverTrigger.displayName = "PopoverTrigger";

/** 统一主题 Portal、锚点和碰撞策略；零 padding 的表面保持宿主既有尺寸。 */
const PopoverContent = React.forwardRef<HTMLDivElement, PopoverContentProps>(function popover_content({
  className,
  side = "bottom",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  keepMounted = false,
  anchor,
  collisionAvoidance,
  render,
  ...props
}, ref) {
  const theme_container = use_theme_portal_container();
  return (
    <PopoverPrimitive.Portal container={theme_container} keepMounted={keepMounted}>
      <PopoverPrimitive.Positioner
        anchor={anchor}
        collisionAvoidance={collisionAvoidance}
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        className="z-50 outline-none"
      >
        <PopoverPrimitive.Popup
          ref={ref}
          render={panel_popup_render("compact", render)}
          data-slot="popover-content"
          data-surface={use_surface("Popover")}
          className={(state) => cn(
            "dc-popover dc-floating-motion",
            typeof className === "function" ? className(state) : className,
          )}
          {...props}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
});
PopoverContent.displayName = "PopoverContent";

export const Popover = Object.assign(popover, { Preview: popover_preview });
export { PopoverContent, PopoverTrigger };
export type { PopoverPreviewContentProps } from "./popover-preview";
