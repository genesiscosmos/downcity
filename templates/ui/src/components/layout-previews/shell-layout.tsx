/** Controlled application shell: modes preserve the page draft and panel hosts. */
import { useState } from "react";
import { ShellLayout, ShellPanel, SidebarLayout, MainView, MainViewHeader, MainViewBody, BayBarLayout, Button, Input, type ShellLayoutMode } from "@downcity/ui";

export default function shell_layout_preview() {
  const [mode, set_mode] = useState<ShellLayoutMode>("top");
  const [sidebar_open, set_sidebar_open] = useState(true);
  const [baybar_open, set_baybar_open] = useState(true);
  const [sidebar_width, set_sidebar_width] = useState(144);
  const [baybar_width, set_baybar_width] = useState(176);
  const [active_page, set_active_page] = useState("Home");
  const [draft, set_draft] = useState("");
  const navigation = <nav aria-label="Preview navigation" className={`flex gap-1 p-2 ${mode === "left" ? "flex-col" : "items-center"}`}>
    {["Home", "Files"].map(value => <Button key={value} size="compact" aria-pressed={active_page === value} onClick={() => set_active_page(value)}>{value}</Button>)}
  </nav>;
  return <div className="w-full space-y-3">
    <div className="flex flex-wrap gap-1" role="group" aria-label="Shell controls">
      {(["top", "left", "hidden"] as const).map(value => <Button key={value} size="compact" aria-pressed={mode === value} onClick={() => set_mode(value)}>{value}</Button>)}
      <Button size="compact" aria-expanded={sidebar_open} onClick={() => set_sidebar_open(value => !value)}>Sidebar</Button>
      <Button size="compact" aria-expanded={baybar_open} onClick={() => set_baybar_open(value => !value)}>Baybar</Button>
    </div>
    <div className="w-full overflow-x-auto rounded-lg border border-border">
      <div className="h-80 min-w-[560px]">
        <ShellLayout mode={mode} navigation={navigation} navigation_width="4rem"
          sidebar={<ShellPanel side="left" collapsed={!sidebar_open} width={sidebar_width} min_width={120} max_width={200}
            on_width_change={set_sidebar_width} resize_context={mode} label="Preview sidebar" resize_label="Resize preview sidebar">
            <SidebarLayout header={<div className="p-3 text-xs font-medium">Workspace</div>} footer={<div className="p-3 text-xs text-muted-foreground">Local</div>}>
              {Array.from({ length: 12 }, (_, index) => <div key={index} className="px-3 py-2 text-xs">Document {index + 1}</div>)}
            </SidebarLayout>
          </ShellPanel>}
          baybar={<ShellPanel side="right" collapsed={!baybar_open} width={baybar_width} min_width={140} max_width={220}
            on_width_change={set_baybar_width} resize_context={mode} label="Preview baybar" resize_label="Resize preview baybar">
            <BayBarLayout tabs={<span className="min-w-0 flex-1 truncate text-xs">Details</span>} header_end_reserve="0.5rem">
              <div className="p-3 text-xs text-muted-foreground">Select a document to inspect its details.</div>
            </BayBarLayout>
          </ShellPanel>}>
          <MainView><MainViewHeader title={active_page} /><MainViewBody>
            <div className="space-y-3 overflow-y-auto p-3 text-xs text-muted-foreground">
              <p>The draft stays mounted when navigation changes.</p>
              <Input aria-label="Persistent preview draft" placeholder="Write a note…" value={draft} onChange={event => set_draft(event.target.value)} />
              <p>Drag panel edges, or focus an edge and use arrows, Shift + arrows, Home or End.</p>
            </div>
          </MainViewBody></MainView>
        </ShellLayout>
      </div>
    </div>
  </div>;
}
