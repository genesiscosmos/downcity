/** Header actions remain fixed while the explicitly scrollable page body moves. */
import { useState } from "react";
import { MainView, MainViewHeader, MainViewBody, Button } from "@downcity/ui";

export default function main_view_preview() {
  const [saved, set_saved] = useState(false);
  return <div className="h-64 w-full overflow-hidden rounded-lg border border-border">
    <MainView><MainViewHeader title="Documents" right_actions={<Button size="compact" onClick={() => set_saved(value => !value)}>{saved ? "Saved" : "Save"}</Button>} />
      <MainViewBody><div className="overflow-y-auto px-4 text-xs">{Array.from({ length: 16 }, (_, index) => <p key={index} className="py-3">Document {index + 1}</p>)}</div></MainViewBody>
    </MainView>
  </div>;
}
