"use client";

/** Panel owns layout and scrolling; its host supplies the surface, dimensions, and behavior. */
import { useRender } from "@base-ui/react/use-render";
import { forwardRef, type ComponentPropsWithRef, type ComponentPropsWithoutRef } from "react";
import { cn } from "../lib/utils";

/** The section inset, from dense lists to spacious panels. */
export type PanelDensity = "compact" | "regular" | "comfortable";

/** DOM props shared by the Panel root and its sections. */
export interface PanelPartProps extends ComponentPropsWithoutRef<"div"> {
  /** Replace the default div with an element that receives the section's props and ref. */
  render?: useRender.RenderProp;
}

/** Sizing for the shared layout container. */
export interface PanelProps extends PanelPartProps {
  /** Sets the shared section inset. Defaults to regular. */
  density?: PanelDensity;
}

/** Configure an independently scrolling body. */
export interface PanelBodyProps extends PanelPartProps {
  /** Let this section shrink and scroll when the parent is height-constrained. */
  scroll?: boolean;
}

const panel = forwardRef<HTMLDivElement, PanelProps>(function panel({ density = "regular", className, render, ...props }, ref) {
  return useRender({ render, ref, props: {
    "data-slot": "panel", "data-panel-density": density, className: cn("dc-container", className), ...props,
  } });
});

const panel_header = forwardRef<HTMLDivElement, PanelPartProps>(function panel_header({ render, className, ...props }, ref) {
  return useRender({ render, ref, props: {
    "data-slot": "panel-header", className: cn("dc-container-section dc-panel-header", className), ...props,
  } });
});

const panel_body = forwardRef<HTMLDivElement, PanelBodyProps>(function panel_body({ scroll, render, className, ...props }, ref) {
  return useRender({ render, ref, props: {
    "data-slot": "panel-body", className: cn("dc-container-section dc-panel-body", scroll && "dc-container-scroll", className), ...props,
  } });
});

const panel_footer = forwardRef<HTMLDivElement, PanelPartProps>(function panel_footer({ render, className, ...props }, ref) {
  return useRender({ render, ref, props: {
    "data-slot": "panel-footer", className: cn("dc-container-section dc-panel-footer", className), ...props,
  } });
});

export const Panel = Object.assign(panel, { Header: panel_header, Body: panel_body, Footer: panel_footer });

/** Compose the positioned element itself with Panel and keep the primitive's render state. */
export function panel_popup_render<State>(density: PanelDensity, render?: useRender.RenderProp<State>) {
  return (props: ComponentPropsWithRef<"div">, state: State) => (
    <Panel {...props} density={density} render={typeof render === "function" ? element_props => render(element_props, state) : render} />
  );
}
