/** SidebarLayout：有限高度内固定头尾，主体独立滚动。 */
import { useState } from "react";
import { SidebarLayout, Button } from "@downcity/ui";

export default function sidebar_layout_preview() {
  const [mode, set_mode] = useState<"top" | "left">("left");
  return (
    <div className="space-y-3">
    <Button size="compact" onClick={() => set_mode(value => value === "left" ? "top" : "left")}>Toggle rail</Button>
    <div className="flex h-64 w-72 overflow-hidden rounded-lg border border-border">
      <SidebarLayout mode={mode}
        navigation={<nav aria-label="Sidebar rail" className="space-y-2 p-2 text-xs">A<br />B</nav>}
        header={<div className="shrink-0 px-3 py-2 text-sm font-medium">Workspace</div>}
        footer={<div className="shrink-0 px-3 py-2 text-xs text-muted-foreground">Local workspace</div>}
      >
        <ul className="space-y-1 p-2">
          {Array.from({ length: 16 }, (_, index) => (
            <li key={index} className="px-2 py-2 text-xs">Document {index + 1}</li>
          ))}
        </ul>
      </SidebarLayout>
    </div>
    </div>
  );
}
