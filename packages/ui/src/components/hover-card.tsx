"use client";
/** HoverCard keeps Base UI Tooltip behavior and theme-owned Portal; CSS owns its floating surface. */
import { Tooltip as Primitive } from "@base-ui/react/tooltip";
import { cn } from "../lib/utils";
import { use_theme_portal_container } from "./theme-container";
const hover_card = ({ delay = 180, ...props }: Primitive.Root.Props & {
  /** Delay in milliseconds before the hover content appears. */
  delay?: number;
}) => <Primitive.Provider delay={delay}><Primitive.Root {...props} /></Primitive.Provider>;
const hover_card_trigger = (props: Primitive.Trigger.Props) => (
  <Primitive.Trigger data-slot="hover-card-trigger" {...props} />
);

/** Preserve the Tooltip primitive's focus, hover and controlled-open behavior. */
function hover_card_content({
  className,
  side = "bottom",
  sideOffset = 6,
  align = "center",
  ...props
}: Primitive.Popup.Props & Pick<Primitive.Positioner.Props, "align" | "side" | "sideOffset">) {
  const theme_container = use_theme_portal_container();
  return (
    <Primitive.Portal container={theme_container}>
      <Primitive.Positioner align={align} side={side} sideOffset={sideOffset} className="z-50 outline-none">
        <Primitive.Popup data-slot="hover-card-content" data-surface="floating" className={(state) => cn("dc-hover-card dc-floating-motion", typeof className === "function" ? className(state) : className)} {...props} />
      </Primitive.Positioner>
    </Primitive.Portal>
  );
}
export { hover_card as HoverCard, hover_card_content as HoverCardContent, hover_card_trigger as HoverCardTrigger };
