/**
 * ScrollArea retains Base UI viewport focus, scrolling and thumb drag behavior.
 * SDK styles own orientation geometry and thumb states; refs/events/render remain forwarded.
 */
"use client";

import { ScrollArea as Primitive } from "@base-ui/react/scroll-area";
import { cn } from "../lib/utils";

const scroll_area = Primitive.Root;

function scroll_area_viewport({ className: class_name, ...props }: Primitive.Viewport.Props) {
  return <Primitive.Viewport data-slot="scroll-area-viewport" className={(control_state) => cn("dc-scroll-viewport", typeof class_name === "function" ? class_name(control_state) : class_name)} {...props} />;
}

function scroll_area_content({ className: class_name, ...props }: Primitive.Content.Props) {
  return <Primitive.Content data-slot="scroll-area-content" className={(control_state) => cn("dc-scroll-content", typeof class_name === "function" ? class_name(control_state) : class_name)} {...props} />;
}

function scroll_area_scrollbar({ className: class_name, ...props }: Primitive.Scrollbar.Props) {
  return (
    <Primitive.Scrollbar data-slot="scroll-area-scrollbar" className={(control_state) => cn("dc-scrollbar", typeof class_name === "function" ? class_name(control_state) : class_name)} {...props}>
      <Primitive.Thumb data-slot="scroll-area-thumb" className="dc-scroll-thumb" />
    </Primitive.Scrollbar>
  );
}

export { scroll_area as ScrollArea, scroll_area_content as ScrollAreaContent, scroll_area_scrollbar as ScrollAreaScrollbar, scroll_area_viewport as ScrollAreaViewport };
