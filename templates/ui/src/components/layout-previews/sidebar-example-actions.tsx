/** Sidebar demos use the public Menu primitives for button and row actions. */
import { useState, type ReactElement, type ReactNode } from "react";
import { Menu } from "@downcity/ui";

export function SidebarExampleActions({ trigger, render_target, children }: {
  /** Demo button for the trailing action slot. */
  trigger: ReactElement;
  /** Places the button inside the demo row. */
  render_target: (menu: ReactNode) => ReactElement;
  /** Sample actions shared by both entry points. */
  children: ReactNode;
}) {
  const [active, set_active] = useState<"button" | "context" | null>(null);
  function set_open(source: "button" | "context", open: boolean) {
    set_active(current => open ? source : current === source ? null : current);
  }
  const more = (
    <Menu open={active === "button"} onOpenChange={open => set_open("button", open)}>
      <Menu.Trigger render={trigger} onClick={event => event.stopPropagation()} />
      <Menu.Content align="end" onClick={event => event.stopPropagation()}>{children}</Menu.Content>
    </Menu>
  );
  return (
    <Menu.Context open={active === "context"} onOpenChange={open => set_open("context", open)}>
      <Menu.Context.Trigger className="group/context-menu">{render_target(more)}</Menu.Context.Trigger>
      <Menu.Context.Content onClick={event => event.stopPropagation()}>{children}</Menu.Context.Content>
    </Menu.Context>
  );
}
