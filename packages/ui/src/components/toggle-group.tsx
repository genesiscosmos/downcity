"use client";

/**
 * ToggleGroup joins Toggle buttons and delegates exclusive selection and focus to Base UI.
 * The group owns the outer border and supplies size defaults; each item paints its own state.
 */
import { ToggleGroup as ToggleGroupPrimitive } from "@base-ui/react/toggle-group";
import { createContext, forwardRef, useContext, useMemo, type ComponentProps } from "react";

import { cn } from "../lib/utils";
import type { DowncityToggleGroupProps } from "../types/components";
import { Toggle } from "./toggle";

const toggle_group_context = createContext<Pick<DowncityToggleGroupProps, "size" | "variant">>({});

const ToggleGroup = forwardRef<HTMLDivElement, Omit<DowncityToggleGroupProps, "ref">>(function toggle_group({
  className,
  variant,
  size,
  spacing = 0,
  orientation = "horizontal",
  style,
  children,
  ...props
}, ref) {
  const context = useMemo(() => ({ variant, size }), [variant, size]);
  const gap = Math.max(0, spacing);

  return (
    <ToggleGroupPrimitive
      {...props}
      ref={ref}
      data-slot="toggle-group"
      data-variant={variant}
      data-size={size}
      data-spacing={gap}
      orientation={orientation}
      data-orientation={orientation}
      style={gap > 0 ? (state) => ({ ...(typeof style === "function" ? style(state) : style), gap }) : style}
      className={(state) => cn("group/toggle-group dc-toggle-group", typeof className === "function" ? className(state) : className)}
      multiple={false}
    >
      <toggle_group_context.Provider value={context}>{children}</toggle_group_context.Provider>
    </ToggleGroupPrimitive>
  );
});

/** Reuse standalone Toggle state painting and native button behavior inside the group. */
function toggle_group_item({ className, size, variant, ...props }: ComponentProps<typeof Toggle>) {
  const context = useContext(toggle_group_context);
  return (
    <Toggle
      {...props}
      data-slot="toggle-group-item"
      size={context.size ?? size}
      variant={context.variant ?? variant}
      className={(state) => cn("dc-toggle-group-item", typeof className === "function" ? className(state) : className)}
    />
  );
}

export { ToggleGroup, toggle_group_item as ToggleGroupItem };
