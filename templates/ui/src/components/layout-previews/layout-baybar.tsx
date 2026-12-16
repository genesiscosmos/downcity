/** Application-owned tab selection inside the shared auxiliary-panel structure. */
import { useState } from "react";
import { Layout, Button } from "@downcity/ui";

export default function layout_baybar_preview() {
  const [tab, set_tab] = useState("Details");
  const [count, set_count] = useState(0);
  return <div data-surface="bar" className="dc-surface-canvas h-60 w-72 overflow-hidden rounded-lg border border-border">
    <Layout.BayBar header_end_reserve="0.5rem" tabs={<div className="flex min-w-0 flex-1 gap-1" role="group" aria-label="Inspector sections">
      {["Details", "Activity"].map(value => <Button size="compact" key={value} aria-pressed={tab === value} onClick={() => set_tab(value)}>{value}</Button>)}
    </div>} actions={<Button size="compact" onClick={() => set_count(value => value + 1)}>Refresh</Button>}>
      <div className="p-3 text-xs text-muted-foreground">{tab}<p className="mt-3">Refreshed {count} times.</p></div>
    </Layout.BayBar>
  </div>;
}
