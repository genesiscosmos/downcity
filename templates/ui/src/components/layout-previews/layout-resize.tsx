/** Standalone controlled separator; the host supplies a positioned, uncropped boundary. */
import { useState } from "react";
import { Layout } from "@downcity/ui";

export default function layout_resize_preview() {
  const [width, set_width] = useState(180);
  return <div className="flex h-44 w-full overflow-hidden rounded-lg border border-border">
    <div className="dc-surface-canvas relative shrink-0 p-3 text-xs" style={{ width }} data-surface="bar">
      {Math.round(width)}px
      <Layout.ResizeHandle side="right" label="Resize example column" width={width} min_width={100} max_width={260} on_width_change={set_width} />
    </div>
    <div className="min-w-0 flex-1 p-3 text-xs text-muted-foreground">Focus the edge. Arrows change width by 8px; Shift uses 32px. Home and End select the limits.</div>
  </div>;
}
