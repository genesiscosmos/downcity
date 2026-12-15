/** Controlled clipping and resize: closing preserves content width and disables hidden focus. */
import { useState } from "react";
import { Layout, Button, Input } from "@downcity/ui";

export default function layout_panel_preview() {
  const [open, set_open] = useState(true);
  const [width, set_width] = useState(216);
  const [committed_width, set_committed_width] = useState(width);
  return <div className="w-full space-y-3">
    <Button size="compact" aria-expanded={open} onClick={() => set_open(value => !value)}>{open ? "Collapse" : "Expand"}</Button>
    <div className="flex h-52 overflow-hidden rounded-lg border border-border">
      <Layout.Panel side="left" collapsed={!open} width={width} min_width={120} max_width={260} on_width_change={set_width} on_width_commit={set_committed_width}
        label="Example panel" resize_label="Resize example panel">
        <div className="space-y-3 p-3 text-xs"><p>This content keeps its expanded width while the panel closes.</p><Input aria-label="Panel draft" placeholder="Persistent draft" /></div>
      </Layout.Panel>
      <div className="min-w-0 flex-1 p-3 text-xs text-muted-foreground">Width: {Math.round(width)}px<br />Committed: {Math.round(committed_width)}px</div>
    </div>
  </div>;
}
